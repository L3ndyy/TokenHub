# Панель на Cloudflare Workers

Панель (Next.js 15) собрана через OpenNext и работает воркером `tokenhub-panel`:
`https://tokenhub-panel.tgws-worker.workers.dev`. Релей проксирует на неё `/panel/*`
и публичные `/app`, `/_next/*`, `/api/telegram/webapp`.

## Что нужно один раз

- Hyperdrive-конфиг `tokenhub-panel-db` (id в `apps/panel/wrangler.jsonc`), подключён к
  Supabase через pooler-хост.
- Секреты воркера (`wrangler secret put` / `wrangler secret bulk`):
  `ADMIN_PASSWORD`, `SESSION_SECRET`, `APP_PEPPER`, `POOL_ENCRYPTION_KEY`,
  `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_ID`, `TELEGRAM_WEBHOOK_SECRET`, `CRON_SECRET`,
  `SUPPORT_BOT_TOKEN`, `SUPPORT_WEBHOOK_SECRET`, `PANEL_PUBLIC_URL`, `WEBAPP_URL`.
- Cron Triggers на релее `tokenhub-relay` (`0 7 * * *` — проверка ключей,
  `0 9 * * *` — напоминания) + секрет `CRON_SECRET` на самом релее.

## Деплой

```powershell
cd TokenHub\apps\panel
npm run deploy
```

Скрипт `scripts/deploy-cloudflare.mjs` на время сборки убирает `.env.local`:
OpenNext вшивает содержимое `.env*` в бандл, а в проде переменные должны приходить
из Worker Secrets. Без этого шага старое значение секрета «воскресает» при каждом
деплое и попадает в код воркера.

## Как проверить после деплоя

- `POST /api/app` с заголовком `x-tokenhub-key` и мусорным ключом → `401 unknown_key`
  (значит, БД доступна).
- `/admin` отдаёт форму входа; вход паролем → `303` на `/admin` и cookie сессии.
- `GET /api/cron/health` с `Authorization: Bearer <CRON_SECRET>` → `200`.
- Через релей: `/<секрет>/panel/api/app` отвечает так же, как прямой адрес панели.

## Ограничения бесплатного плана

- Workers Free: 100 000 запросов/день, 10 мс CPU на запрос, до 3 МиБ бандла.
- Hyperdrive Free: 100 000 запросов к БД в день.
- Замеры панели: 8–90 мс CPU на запрос при ответе за 15–500 мс, бандл ~1 МБ gzip.
  Если Cloudflare начнёт отдавать `1102` (превышен CPU), нужен Workers Paid $5/мес —
  он же снимает лимит на размер и даёт 10 млн запросов в месяц.

## Откат

`PANEL_ORIGIN` в `services/relay/cloudflare/wrangler.toml` указывает на панель.
Если панель на CF недоступна, там же можно вернуть прежний адрес и задеплоить релей.
