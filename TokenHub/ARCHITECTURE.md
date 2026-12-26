# TokenHub — ARCHITECTURE.md

Как связаны части TokenHub и где что лежит после переноса в `TokenHub/`.

## Компоненты

```
┌────────────────────────── Windows ──────────────────────────┐
│  OpenCode Desktop                                           │
│      │  OpenAI-совместимый запрос на 127.0.0.1:8477          │
│      ▼                                                      │
│  TokenHub Desktop (Tauri 2: React UI + Rust)                │
│    • пул ключей, проверки, failover, статистика             │
│    • настройка ~/.config/opencode/opencode.json             │
│    • скиллы, память, отчёты, автообновление                 │
└──────┬───────────────────────────────┬──────────────────────┘
       │ ключ доступа (panel API)      │ запросы к моделям
       ▼                               ▼
┌─────────────────────┐      ┌──────────────────────────────┐
│  Panel + Bot        │      │  Relay                       │
│  Next.js / OpenNext │      │  Vercel Function + CF Worker │
│  Cloudflare Worker  │      │  relay.postroenie.online     │
│  panel.postroenie…  │      │      │                       │
│    • /app /admin    │      │      ▼                       │
│    • PostgreSQL     │      │  tokenharbor.ai  /  NVIDIA   │
│    • Telegram-боты  │      └──────────────────────────────┘
│    • Platega        │
└─────────────────────┘
```

## Настольное приложение — `TokenHub/apps/desktop`

Стек: Tauri 2, Rust, React 18, TypeScript, Vite, Tailwind, Zustand, React Query, Radix UI,
Framer Motion, `lucide-react`.

- `src/views/` — экраны: `home`, `keys`, `launch`, `memory`, `network`, `profile`, `settings`,
  `skills`.
- `src-tauri/src/proxy/mod.rs` — локальный HTTP-прокси для OpenCode: маршрутизация
  провайдеров (`tokenharbor`, `nvidia`), перебор ключей пула, обработка ошибок.
- `src-tauri/src/proxy/pool.rs` — пул ключей: классификация 429/402, `mark_key` /
  `mark_key_at`, `blocked_models`, выбор следующего ключа, стратегии (`ordered`).
- `src-tauri/src/proxy/probes.rs` — проверки ключей, разбор `Retry-After`,
  `x-ratelimit-reset` и `reset_at`.
- `src-tauri/src/settings/` — модель `AppSettings` / `ApiKeyEntry` и хранение настроек;
  ключи и секреты шифруются через Windows DPAPI (`dpapi.rs`).
- `src-tauri/src/opencode/` — поиск OpenCode, резервная копия и обновление
  `opencode.json`.
- `src-tauri/src/panel/` — клиент панели (проверка ключа доступа, профиль, relay).
- `src-tauri/src/skills/`, `memory/`, `export/`, `updates/`, `logs.rs` — скиллы, MCP-память,
  отчёт для поддержки, автообновление, логи.

Локальные данные пользователя: `%APPDATA%\TokenHub\` (`settings.json`, `stats.json`,
`usage.json`, `logs\tokenhub.log`). Секреты в них не выводятся в чат и не коммитятся.

## Релей — `TokenHub/services/relay`

Два варианта одного прокси:

- `api/proxy.mjs` — Vercel Function, прод-домен `th.postroenie.online`.
- `cloudflare/worker.mjs` + `cloudflare/wrangler.toml` — Cloudflare Worker
  `tokenhub-relay` с доменом `relay.postroenie.online` и cron-триггерами для проверки
  ключей и напоминаний.

Релей меняет только `baseURL` провайдера Token Harbor и проксирует запросы к
`tokenharbor.ai`; ключ API приходит в `Authorization` и нигде не хранится. Также
проксирует панель по пути `/<PROXY_SECRET>/panel/*` и публичные `/app`, `/_next/*`,
`/api/telegram/webapp`.

## Панель, сайт и боты — `TokenHub/apps/panel`

Стек: Next.js 15 App Router, React 19, OpenNext Cloudflare, `pg` (PostgreSQL через
Hyperdrive), `lucide-react`.

- `app/page.jsx` — лендинг; `app/app/` — личный кабинет (в т.ч. Telegram Mini App);
  `app/admin/` — админка (выдача ключей, аккаунты, аналитика, журнал).
- `app/api/app/route.js` — API для настольного приложения по ключу доступа.
- `app/api/telegram/` — вебхуки бота и бота поддержки; `app/api/telegram/webapp` —
  авторизация Mini App.
- `app/api/platega/callback/route.js` и `app/pay/` — оплата через Platega (лимит одного
  платежа 10 000 ₽).
- `app/api/cron/` — health и напоминания по расписанию.
- `lib/` — авторизация и сессии (`auth.js`), БД (`db.js`), тарифы (`plans.js`), платежи
  (`payments.js`, `platega.js`), уведомления (`notify.js`), секреты (`secrets.js`), TOTP.
- `db/*.sql` — миграции; применяются к базе вручную.
- `scripts/deploy-cloudflare.mjs` — сборка и деплой Worker `tokenhub-panel`; на время
  сборки скрывает `.env.local`, чтобы локальные значения не попали в бандл.

## Поток запроса к модели

1. OpenCode отправляет запрос на локальный прокси TokenHub (`127.0.0.1:8477`).
2. Прокси выбирает включённый ключ из пула под нужного провайдера и модель.
3. Запрос уходит на релей (`<ProxyBase>/<ProxySecret>/v1/...`) или напрямую провайдеру.
4. При `429`/`402` прокси помечает ключ исчерпанным до срока из `Retry-After` /
   `x-ratelimit-reset` / `reset_at` (если их нет — запасной кулдаун), пишет уведомление и
   переключается на следующий ключ, если включён `autoFailover`.
5. Когда все ключи недоступны, ответ содержит ближайшее время восстановления с понятным
   ожиданием (`мин.` / `ч.` / `дн.`).

## Сборка и релизы

- `.github/workflows/release.yml` (в корне репозитория) слушает изменения в
  `TokenHub/apps/desktop/**`: поднимает patch-версию в `package.json`,
  `package-lock.json`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, запускает
  `cargo test --release`, собирает NSIS/MSI через `npm run tauri build`, коммитит
  `Release vX.Y.Z [skip ci]`, ставит тег и создаёт GitHub Release.
- Панель деплоится вручную: `cd TokenHub\apps\panel; npm run deploy`.
- Релей деплоится вручную через Vercel или Wrangler (см. `AGENTS.md`).

## Соответствие старых и новых путей

| Было | Стало |
| --- | --- |
| `tokenhub-react/` | `TokenHub/apps/desktop/` |
| `tokenhub-react/DESIGN.md` | `TokenHub/DESIGN.md` |
| `panel/` | `TokenHub/apps/panel/` |
| `tokenharbor-proxy/` | `TokenHub/services/relay/` |
| `installer/` | `TokenHub/legacy/installer/` |
| `TokenHub.PoolService/` | `TokenHub/legacy/TokenHub.PoolService/` |
| `TokenHub.Tests/` | `TokenHub/legacy/TokenHub.Tests/` |
| `publish-singlefile/` | `TokenHub/legacy/publish-singlefile/` |
| `docs/` | `TokenHub/docs/` |
| `README.md`, `LICENSE` | `TokenHub/README.md`, `TokenHub/LICENSE` |
