<p align="center">
  <img src="TokenHub/apps/desktop/logo/tokenhub-icon-256.png" alt="TokenHub" width="112">
</p>

<h1 align="center">TokenHub</h1>

<p align="center">
  <b>Доступ к моделям ИИ в OpenCode через один ключ</b><br>
  Настольное приложение для Windows, которое настраивает OpenCode, держит пул ключей
  с автопереключением и показывает статистику использования.
</p>

<p align="center">
  <a href="https://github.com/L3ndyy/TokenHub/releases/latest">
    <img src="https://img.shields.io/github/v/release/L3ndyy/TokenHub?style=flat-square&label=release" alt="Последний релиз">
  </a>
  <a href="https://github.com/L3ndyy/TokenHub/actions/workflows/ci.yml">
    <img src="https://github.com/L3ndyy/TokenHub/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI">
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/L3ndyy/TokenHub?style=flat-square" alt="Лицензия MIT">
  </a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078D4?style=flat-square" alt="Windows 10/11 x64">
  <img src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Tauri 2">
  <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 18">
  <img src="https://img.shields.io/badge/Rust-stable-B7410E?style=flat-square&logo=rust&logoColor=white" alt="Rust">
</p>

<p align="center">
  <a href="https://panel.postroenie.online">Сайт</a> ·
  <a href="https://t.me/T0kenHub_bot">Telegram-бот</a> ·
  <a href="https://t.me/T0kenHubsup_bot">Поддержка</a> ·
  <a href="https://relay.postroenie.online/status">Статус сервиса</a>
</p>

---

![Главный экран TokenHub](TokenHub/docs/screenshots/home.png)

## О проекте

**TokenHub** — настольное приложение для Windows 10/11, которое подключает
[OpenCode](https://opencode.ai/desktop) к моделям через один ключ доступа. Оно
следит за доступностью подключения, само настраивает OpenCode, переключает ключи
при лимитах и сбоях и помогает работать с ассистентом в одном окне — без ручной
правки конфигов.

В репозитории также живут сайт с личным кабинетом и админкой, Telegram-боты и
релей, который принимает запросы OpenCode и передаёт их провайдеру.

## Возможности

- **Один ключ доступа** — получите ключ в Telegram-боте после оплаты и вставьте его в TokenHub.
- **Автоматическая настройка OpenCode** — приложение находит OpenCode, сохраняет резервную копию конфигурации и подключает его к моделям.
- **Пул ключей с автопереключением** — при лимите или сбое TokenHub сам переключается на следующий ключ, не прерывая диалог.
- **Честная проверка ключей и лимитов** — минимальный запрос к модели показывает, работает ключ, исчерпан лимит или ключ недействителен.
- **Статистика и экономия** — расход токенов, динамика за неделю и ориентировочная экономия в профиле.
- **Скиллы** — готовые наборы инструкций для OpenCode: поиск, избранное, установка в один клик и свои папки или архивы.
- **Память ассистента** — локальные заметки о проекте, чтобы ассистент не читал одно и то же заново.
- **Автообновление** — приложение само сообщает о новой версии и устанавливает её.
- **Тёмная и светлая темы** — графитовая дизайн-система, один акцент и компактный режим.

## Скриншоты

| Резервные ключи | Профиль |
| :---: | :---: |
| ![Резервные ключи](TokenHub/docs/screenshots/keys.png) | ![Профиль](TokenHub/docs/screenshots/profile.png) |
| **Скиллы** | **Настройки** |
| ![Скиллы](TokenHub/docs/screenshots/skills.png) | ![Настройки](TokenHub/docs/screenshots/settings.png) |
| **Память ассистента** | **Главный экран** |
| ![Память ассистента](TokenHub/docs/screenshots/memory.png) | ![Главный экран](TokenHub/docs/screenshots/home.png) |

## Как это работает

```mermaid
flowchart LR
    OC["OpenCode"] -->|"запросы к моделям"| P["TokenHub Desktop<br/>локальный прокси и пул ключей"]
    P -->|"выбранный ключ"| R["Релей<br/>Vercel / Cloudflare Worker"]
    R --> TH["Token Harbor"]
    P -.->|"активация, лимиты, обновления"| PANEL["Панель<br/>Next.js на Cloudflare"]
    BOT["Telegram-бот"] <--> PANEL
    PANEL --> DB[("PostgreSQL")]
```

- **Desktop** (`apps/desktop`) — Tauri 2 + Rust + React: локальный прокси, пул ключей,
  настройка OpenCode, скиллы, память, автообновление.
- **Panel** (`apps/panel`) — Next.js 15 на Cloudflare Workers: сайт, личный кабинет,
  админка, оплата и Telegram-боты.
- **Relay** (`services/relay`) — общее ядро для Vercel Functions и Cloudflare Workers:
  проверка секрета, фильтрация заголовков и форвардинг запросов.

## Установка

1. Скачайте установщик `TokenHub_<версия>_x64-setup.exe` (или `.msi`) на странице
   [Releases](https://github.com/L3ndyy/TokenHub/releases/latest).
2. Запустите установщик и следуйте шагам мастера.
3. Если Windows SmartScreen покажет предупреждение, нажмите
   **«Подробнее» → «Выполнить в любом случае»** — установщик не подписан сертификатом.
4. Запустите TokenHub.

**Требования:** Windows 10/11 x64 и установленный [OpenCode](https://opencode.ai/desktop).

Обновляться можно поверх старой версии: ключи, настройки и память сохранятся.

### Первый запуск

1. Получите **ключ доступа** в [Telegram-боте](https://t.me/T0kenHub_bot) — после оплаты он придёт в чат.
2. Вставьте ключ на экране активации TokenHub.
3. Пройдите короткий мастер: приложение проверит OpenCode, подготовит подключение и запишет настройки.
4. Нажмите **«Подключиться»** на главной — и открывайте OpenCode.

Перенастроить OpenCode можно кнопкой **«Применить настройки»** в разделе
**«Запуск OpenCode»**, а подсказку по работе приложения открыть кнопкой
**«Как работает»** в «Настройках».

## Тарифы

| Срок | Стоимость | В месяц | Выгода |
| --- | ---: | ---: | ---: |
| 30 дней | 500 ₽ | 500 ₽/мес | — |
| 60 дней | 950 ₽ | 475 ₽/мес | −5% |
| 120 дней | 1800 ₽ | 450 ₽/мес | −10% |
| 240 дней | 3400 ₽ | 425 ₽/мес | −15% |

Оплата и продление — в [Telegram-боте](https://t.me/T0kenHub_bot) или
[веб-кабинете](https://panel.postroenie.online/app). Максимальная сумма одного
платежа — 10 000 ₽. Актуальные условия — в боте и
[пользовательском соглашении](https://panel.postroenie.online/legal/offer).

## Технологии

| Часть | Стек |
| --- | --- |
| Настольное приложение | Tauri 2, Rust, React 18, TypeScript, Vite, Tailwind CSS, Framer Motion |
| Сайт и личный кабинет | Next.js 15, React 19, Cloudflare Workers (OpenNext), PostgreSQL |
| Релей | Node.js / Web Fetch API, Vercel Functions, Cloudflare Workers |
| Боты и платежи | Telegram Bot API, Platega |
| Проверки | ESLint, Vitest, Node test runner, rustfmt, clippy, cargo test, cargo audit, GitHub Actions |

## Структура репозитория

Вся кодовая база TokenHub собрана в папке `TokenHub/` в корне репозитория.

| Папка | Что внутри |
| --- | --- |
| `TokenHub/apps/desktop/` | Настольное приложение для Windows: Tauri 2 + Rust + React + TypeScript |
| `TokenHub/apps/panel/` | Сайт, личный кабинет, админка и Telegram-боты: Next.js на Cloudflare Workers |
| `TokenHub/services/relay/` | Релей для запросов OpenCode к Token Harbor: Vercel / Cloudflare Worker |
| `TokenHub/legacy/` | Старые WPF-компоненты, установщик и старый однофайловый билд |
| `TokenHub/docs/` | Заметки по развитию, дизайну, оферте, приватности и скриншоты |

Документация:

- [`TokenHub/README.md`](TokenHub/README.md) — подробное описание продукта и тарифов.
- [`TokenHub/AGENTS.md`](TokenHub/AGENTS.md) — правила работы с репозиторием, команды сборки и деплоя.
- [`TokenHub/ARCHITECTURE.md`](TokenHub/ARCHITECTURE.md) — как связаны приложение, локальный прокси, релей и панель.
- [`TokenHub/DESIGN.md`](TokenHub/DESIGN.md) — дизайн-система приложения, сайта и админки.
- [`TokenHub/CHANGELOG.md`](TokenHub/CHANGELOG.md) — история изменений.

## Разработка

### Настольное приложение

```powershell
cd TokenHub\apps\desktop
npm install
npm run dev                        # Vite dev-сервер
npm run build                      # tsc + vite build
npm run lint                       # ESLint, 0 предупреждений
npm test                           # Vitest
cargo test --manifest-path src-tauri\Cargo.toml
npm run tauri build                # установщики NSIS и MSI
```

### Панель

```powershell
cd TokenHub\apps\panel
npm install
npm test                           # Vitest
npm run build
npm run migrate                    # применить SQL-миграции из db/
npm run deploy                     # деплой Worker tokenhub-panel
```

### Релей

```powershell
cd TokenHub\services\relay
npm test                           # node --test
vercel deploy --prod --yes --project tokenharbor-proxy
wrangler deploy --config cloudflare\wrangler.toml
```

Те же проверки выполняет CI (`.github/workflows/ci.yml`) на каждый pull request и push
в `main`. Push в `main`, затрагивающий `TokenHub/apps/desktop/**`, запускает
`.github/workflows/release.yml`: он поднимает patch-версию, прогоняет Rust-тесты,
собирает установщики и публикует GitHub Release.

## Полезные ссылки

| Раздел | Ссылка |
| --- | --- |
| Сайт и личный кабинет | [panel.postroenie.online](https://panel.postroenie.online) |
| Telegram-бот | [@T0kenHub_bot](https://t.me/T0kenHub_bot) |
| Поддержка | [@T0kenHubsup_bot](https://t.me/T0kenHubsup_bot) |
| Состояние сервиса | [relay.postroenie.online/status](https://relay.postroenie.online/status) |
| Политика конфиденциальности | [panel.postroenie.online/legal/privacy](https://panel.postroenie.online/legal/privacy) |
| Пользовательское соглашение | [panel.postroenie.online/legal/offer](https://panel.postroenie.online/legal/offer) |

## Лицензия

MIT — см. [LICENSE](LICENSE).
