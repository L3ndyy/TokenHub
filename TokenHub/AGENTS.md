# TokenHub — AGENTS.md

Инструкция для ИИ-агентов и разработчиков. Читай её перед изменениями в репозитории.

## Что это

TokenHub — доступ к моделям OpenCode через один ключ: настольное приложение для Windows
подключает OpenCode к локальному прокси, который держит пул API-ключей и переключает их при
лимитах и сбоях. Сайт, личный кабинет, админка и Telegram-боты работают на Cloudflare
Workers, релей — отдельный сервис для запросов к Token Harbor.

## Структура

```
TokenHub/
├── AGENTS.md              этот файл
├── ARCHITECTURE.md        компоненты и потоки данных
├── DESIGN.md              дизайн-система приложения, сайта и админки
├── README.md              описание продукта для пользователей
├── LICENSE
├── apps/
│   ├── desktop/           настольное приложение: Tauri 2 + Rust + React + TypeScript
│   │   ├── src/           экраны и компоненты (views/, components/, lib/)
│   │   └── src-tauri/     Rust: proxy/, settings/, panel/, opencode/, skills/, memory/, export/, updates/
│   └── panel/             сайт, /app, /admin, API и Telegram-боты: Next.js 15 + OpenNext (Cloudflare)
│       ├── app/           страницы и route.js (включая api/telegram, api/platega, api/cron)
│       ├── lib/           auth, db, payments, plans, notify, platega, secrets, totp
│       └── db/            SQL-миграции (применяются вручную)
├── services/
│   └── relay/             релей: api/proxy.mjs (Vercel) и cloudflare/worker.mjs (Worker)
├── legacy/                старый WPF-проект: установщик, TokenHub.PoolService, TokenHub.Tests, publish-singlefile
└── docs/                  заметки, оферта, приватность, дизайн-ревью
```

В корне репозитория остаются только `.github/workflows/release.yml` (GitHub запускает
workflows только из корня) и `.gitignore` (allowlist: в папке есть посторонние проекты).
Старые пути из истории (`tokenhub-react/`, `panel/`, `tokenharbor-proxy/`, `installer/`,
`docs/`, `README.md`, `LICENSE`) перенесены в `TokenHub/`.

## Команды

### Настольное приложение (`TokenHub/apps/desktop`)

```powershell
cd TokenHub\apps\desktop
npm install
npm run dev                      # Vite dev-сервер
npm run build                    # tsc + vite build
cargo test --manifest-path src-tauri\Cargo.toml
npm run tauri build              # NSIS + MSI установщики
```

### Панель и сайт (`TokenHub/apps/panel`)

```powershell
cd TokenHub\apps\panel
npm install
npm run build
npm run deploy                   # деплой Worker tokenhub-panel через scripts/deploy-cloudflare.mjs
```

`npm run deploy` сам временно убирает `.env.local`: иначе OpenNext вшивает локальные секреты
в бандл. Прод-адреса: `https://panel.postroenie.online` и
`https://tokenhub-panel.tgws-worker.workers.dev`. Деплой требует авторизации Cloudflare.

### Релей (`TokenHub/services/relay`)

```powershell
cd TokenHub\services\relay
vercel deploy --prod --yes --project tokenharbor-proxy
wrangler deploy --config cloudflare\wrangler.toml
```

Прод-релей: `https://relay.postroenie.online` (статус: `/status`).

### Старый установщик (`TokenHub/legacy/installer`)

```powershell
powershell -ExecutionPolicy Bypass -File TokenHub\legacy\installer\build-installer.ps1
```

Не трогай `legacy/`, если задача не про старый WPF-билд.

## Важные правила

- Пиши пользователю и документацию по-русски.
- Делай минимальные полные изменения: не рефактори соседний код и не удаляй чужое.
- Никогда не выводи и не коммить секреты из `.env.local`, `settings.json`, логов и ключи
  API (только маски вида `thub_R…86Dq`).
- Не предлагай обходы блокировок и ограничений провайдеров.
- Лимит одного платежа Platega — 10 000 ₽.
- Прод-данные пользователя: `%APPDATA%\TokenHub\settings.json`, `stats.json`, `usage.json`,
  `logs\tokenhub.log`. Локальный прокси: `http://127.0.0.1:8477` (если занят — 8478),
  `GET /status` отдаёт состояние пула без секретов.
- Приложение меняет `~/.config/opencode/opencode.json` и добавляет провайдера Token Hub.
- Каждый push в `main`, затрагивающий `TokenHub/apps/desktop/**`, запускает Release workflow:
  он поднимает patch-версию, прогоняет Rust-тесты, собирает установщики и публикует GitHub
  Release. Небанальное изменение версии вручную не нужно.
- Дизайн и токены — в `DESIGN.md`. Новые экраны и компоненты делай в той же системе
  (графитовые панели, утопленные поля, один акцент, тёмная и светлая темы).
- Поддержка: `@T0kenHubsup_bot`, бот: `@T0kenHub_bot`.
- После изменений проверяй: для desktop — `npm run build` и `cargo test --manifest-path
  src-tauri\Cargo.toml`; для panel — `npm run build`; после правок дизайна — живой просмотр
  на десктопе и мобильной ширине.

## Карта документации

- `ARCHITECTURE.md` — как устроены компоненты и потоки запросов.
- `DESIGN.md` — материалы, цвета, типографика, движение, правила для desktop и веба.
- `docs/panel-on-cloudflare.md` — деплой и проверка панели на Cloudflare.
- `docs/improvements.md`, `docs/next-improvements.md` — списки доработок.
- `docs/offer.md`, `docs/privacy.md` — юридические тексты.
- `docs/proxy-rotation.md` — заметки по ротации ключей.
