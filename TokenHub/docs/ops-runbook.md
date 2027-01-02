# TokenHub — операционный runbook

Внутренний документ для администратора. Секреты, токены и содержимое `.env.local`
сюда не записываются.

## Что где живёт

- Панель (сайт, мини-апп, бот, API, админка): Cloudflare Worker `tokenhub-panel`,
  домен `https://panel.postroenie.online`, исходники в `TokenHub/apps/panel`.
- Релей (OpenAI-совместимый прокси для desktop): Cloudflare Worker
  `relay.postroenie.online`, исходники в `TokenHub/services/relay`.
- Desktop-приложение: `TokenHub/apps/desktop`, релизы публикуются workflow
  `.github/workflows/release.yml` при пуше в `main` с изменениями в `apps/desktop`.
- База данных: PostgreSQL (Hyperdrive на Cloudflare). Миграции — `TokenHub/apps/panel/db/`.
- Документы для клиентов: `TokenHub/docs/offer.md`, `TokenHub/docs/privacy.md`
  (веб-версии — `/legal/offer`, `/legal/privacy`).

## Деплой панели

```powershell
cd TokenHub/apps/panel
npm test
npm run build
npm run deploy
```

`npm run deploy` временно убирает `.env.local` (секреты не попадают в бандл),
собирает OpenNext, загружает Worker и применяет cron-триггер из `wrangler.jsonc`.
Точка входа Worker — `cloudflare/entry.js` (обёртка над `.open-next/worker.js`
с обработчиком `scheduled`).

После деплоя проверить:

- `https://panel.postroenie.online/` — 200, один `<h1>`;
- `https://panel.postroenie.online/app` — 200;
- `https://panel.postroenie.online/legal/offer`, `/legal/privacy` — 200;
- `https://panel.postroenie.online/api/health` — `{"ok":true}`;
- `https://panel.postroenie.online/api/cron/daily` без секрета — 401.

## Миграции БД

```powershell
cd TokenHub/apps/panel
npm run migrate -- --dry-run
npm run migrate
```

Миграции идемпотентны и применяются по одной, отметка — в `schema_migrations`.
Перед деплоем, который использует новые колонки/таблицы, сначала применить миграцию.
Если в `.env.local` в начале файла есть BOM, `process.loadEnvFile` не загрузит
переменные: запускать миграцию с явно заданным `DATABASE_URL` в окружении.

## Секреты Worker

Список имён (без значений): `npx wrangler secret list` в `apps/panel`.
Обязательные: `DATABASE_URL`/Hyperdrive, `APP_PEPPER`, `SESSION_SECRET`,
`ADMIN_PASSWORD`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_ID`, `CRON_SECRET`,
`SUPPORT_BOT_TOKEN`, `SUPPORT_WEBHOOK_SECRET`, `PANEL_PUBLIC_URL`,
`POOL_ENCRYPTION_KEY`. Для приёма оплаты: `PLATEGA_MERCHANT_ID`, `PLATEGA_SECRET`
(без них покупка показывает «Оплата пока недоступна»).

Обновить секрет: `npx wrangler secret put <NAME>`. После изменения `APP_PEPPER`
или `SESSION_SECRET` пользователи разлогиниваются; менять их без необходимости нельзя.

## Cron и фоновая обработка

Единый ежедневный cron `0 7 * * *` (UTC) вызывает `/api/cron/daily`
(`tokenhub-panel` → Cloudflare Cron Trigger → `cloudflare/entry.js`):

1. `retryUndeliveredPayments` — повторная отправка ключа/продления, если сообщение
   в Telegram не доставлено (до 3 суток, алерт админу после 3 попыток);
2. `reconcilePendingPlatega` — сверка зависших `pending`-заказов через Platega API
   (на случай потерянного вебхука), сумма/валюта проверяются fail-closed;
3. `health` — ежедневная служебная уборка (старые rate-limit/TOTP/логины,
   отмена зависших заказов) и **недельная** сводка админу по понедельникам
   (выручка, офлайн-клиенты, истекающие ключи; повтор в тот же день блокируется);
4. `reminders` — напоминания клиентам до/в день/после окончания доступа.

Каждый шаг изолирован: ошибка одного не останавливает остальные и приходит
админу сообщением в бот. Ручной запуск (с секретом):

```powershell
curl.exe -H "Authorization: Bearer $env:CRON_SECRET" https://panel.postroenie.online/api/cron/daily
```

## Мониторинг и здоровье

- `GET /api/health` — проверка панели и связи с БД (200/503), подходит для
  внешнего uptime-монитора (UptimeRobot/Better Stack и т.п.), интервал 1–5 минут.
- Недельная сводка админу в Telegram (по понедельникам) — из cron `health`.
- Cron-триггеры есть только у Worker панели (`tokenhub-panel`); у релея их быть
  не должно, иначе одни и те же сообщения приходят дважды.
- Ошибки cron и недоставленные заказы — отдельные алерты админу.
- Логи Worker: Cloudflare Dashboard → Workers → `tokenhub-panel` → Logs
  (`observability` включён в `wrangler.jsonc`). Секреты в логи не пишутся.

## Бэкапы

- Включить автоматические бэкапы и PITR у провайдера PostgreSQL (минимум
  ежедневный снапшот, хранение 7–30 дней); раз в месяц проверять восстановление
  на отдельную базу.
- Админский экспорт `/api/admin/export` содержит расшифрованные ключи клиентов —
  хранить только в защищённом месте, не отправлять в мессенджеры и не коммитить.
- Перед массовыми операциями (сброс ключей, миграции) делать свежий экспорт.

## Подпись Windows-установщика

Workflow `release.yml` подписывает `.exe` и `.msi` через `signtool`, если в
GitHub Secrets заданы:

- `WINDOWS_CERT_PFX_BASE64` — base64 от PFX-файла сертификата code signing;
- `WINDOWS_CERT_PASSWORD` — пароль PFX.

Если секретов нет, шаг подписи пропускается и релиз собирается как раньше.
После добавления секретов следующий релиз выйдет подписанным; проверить подпись:
`Get-AuthenticodeSignature <installer>.exe` → `Status: Valid`.

## Инциденты

- **Утёк токен бота/секрет** — перевыпустить в BotFather / `wrangler secret put`,
  задеплоить; при утечке `CRON_SECRET` — заменить секрет.
- **Массовые 502/503** — проверить `/api/health`, статус Cloudflare и Hyperdrive,
  логи Worker; при проблеме БД — восстановление из PITR.
- **Потерянный вебхук Platega** — дождаться cron-сверки или запустить
  `/api/cron/daily` вручную; неподтверждённые заказы не выдавать без проверки суммы.
- **Откат** — `git revert <commit>`, `npm run deploy`; миграции обратно не
  откатывать, новые колонки оставлять (они обратно совместимы).
