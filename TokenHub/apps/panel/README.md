# TokenHub Panel

Сайт, личный кабинет (`/app`), админка (`/admin`), API и Telegram-боты TokenHub.
Next.js 15 (App Router), React 19, Cloudflare Workers через OpenNext, PostgreSQL через
Hyperdrive.

## Запуск и деплой

```powershell
npm install
npm run dev                        # локальная разработка
npm run build                      # next build
npm run preview                    # сборка и предпросмотр OpenNext на Cloudflare
npm run deploy                     # деплой Worker tokenhub-panel
```

`npm run deploy` запускает `scripts/deploy-cloudflare.mjs`: на время сборки `.env.local`
скрывается, чтобы локальные секреты не попали в бандл. Прод-адрес —
`https://panel.postroenie.online`.

## Структура

- `app/page.jsx` — лендинг; `app/app/` — личный кабинет и Telegram Mini App;
  `app/admin/` — админка, аналитика и журнал.
- `app/legal/` — оферта и политика конфиденциальности; `app/pay/` — результат оплаты.
- `app/api/app/` — API для настольного приложения; `app/api/telegram/` — вебхуки ботов.
- `app/api/platega/callback/` — callback оплаты; `app/api/cron/` — задачи по расписанию.
- `lib/` — авторизация, БД, тарифы, платежи, уведомления, секреты, TOTP.
- `db/*.sql` — миграции (применяются вручную).
- `app/globals.css` — токены темы (тёмная и светлая); `app/app/app.css` — токены Mini App.

Секреты и доступы хранятся в Worker Secrets и `.env.local` (не коммитится). Подробности
деплоя и проверки — в [`../../docs/panel-on-cloudflare.md`](../../docs/panel-on-cloudflare.md).
