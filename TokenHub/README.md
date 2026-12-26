<p align="center">
  <img src="apps/desktop/logo/tokenhub-icon-256.png" alt="TokenHub" width="112">
</p>

<h1 align="center">TokenHub</h1>

<p align="center">
  <b>Доступ к моделям OpenCode через один ключ</b><br>
  Настольное приложение для Windows, которое берёт на себя подключение и настройку OpenCode.
</p>

<p align="center">
  <a href="https://github.com/L3ndyy/TokenHub/releases/latest">
    <img src="https://img.shields.io/github/v/release/L3ndyy/TokenHub?style=flat-square&label=release" alt="Последний релиз">
  </a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078D4?style=flat-square" alt="Windows 10/11 x64">
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/L3ndyy/TokenHub?style=flat-square" alt="Лицензия MIT">
  </a>
</p>

<p align="center">
  <a href="https://panel.postroenie.online">Сайт</a> ·
  <a href="https://t.me/T0kenHub_bot">Telegram-бот</a> ·
  <a href="https://t.me/T0kenHubsup_bot">Поддержка</a>
</p>

---

## О приложении

**TokenHub** — настольное приложение для Windows 10/11, которое подключает
[OpenCode](https://opencode.ai/desktop) к моделям через один ключ доступа. Оно
следит за доступностью подключения, само настраивает OpenCode и помогает
работать с ассистентом в одном окне — без ручной правки конфигов.

## Возможности

- **Один ключ доступа** — получите ключ в Telegram-боте после оплаты и вставьте его в TokenHub.
- **Автоматическая настройка OpenCode** — приложение находит OpenCode, сохраняет резервную копию конфигурации и подключает его к моделям.
- **Резервные ключи** — можно добавить несколько ключей: при лимите или сбое TokenHub сам переключится на следующий, не прерывая диалог.
- **Статистика** — расход токенов и динамика использования в разделе «Профиль».
- **Скиллы** — готовые наборы инструкций для OpenCode: поиск, избранное, установка в один клик и свои папки или архивы.
- **Память ассистента** — локальные заметки о проекте, чтобы ассистент не читал одно и то же заново.
- **Автообновление** — приложение само сообщает о новой версии и устанавливает её.

## Установка

1. Скачайте установщик `TokenHub_<версия>_x64-setup.exe` (или `.msi`) на странице
   [Releases](https://github.com/L3ndyy/TokenHub/releases/latest).
2. Запустите установщик и следуйте шагам мастера.
3. Если Windows SmartScreen покажет предупреждение, нажмите
   **«Подробнее» → «Выполнить в любом случае»** — установщик не подписан сертификатом.
4. Запустите TokenHub.

**Требования:** Windows 10/11 x64 и установленный [OpenCode](https://opencode.ai/desktop).

Обновляться можно поверх старой версии: ключи, настройки и память сохранятся.

## Первый запуск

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

## Полезные ссылки

| Раздел | Ссылка |
| --- | --- |
| Сайт и личный кабинет | [panel.postroenie.online](https://panel.postroenie.online) |
| Telegram-бот | [@T0kenHub_bot](https://t.me/T0kenHub_bot) |
| Поддержка | [@T0kenHubsup_bot](https://t.me/T0kenHubsup_bot) |
| Состояние сервиса | [relay.postroenie.online/status](https://relay.postroenie.online/status) |
| Политика конфиденциальности | [panel.postroenie.online/legal/privacy](https://panel.postroenie.online/legal/privacy) |
| Пользовательское соглашение | [panel.postroenie.online/legal/offer](https://panel.postroenie.online/legal/offer) |

## Структура проекта

Вся кодовая база TokenHub собрана в папке `TokenHub/` в корне репозитория.

| Папка | Что внутри |
| --- | --- |
| `apps/desktop/` | Настольное приложение для Windows: Tauri 2 + Rust + React + TypeScript |
| `apps/panel/` | Сайт, личный кабинет, админка и Telegram-бот: Next.js на Cloudflare Workers |
| `services/relay/` | Релей для запросов OpenCode к Token Harbor: Vercel / Cloudflare Worker |
| `legacy/` | Старые WPF-компоненты (`TokenHub.PoolService`, `TokenHub.Tests`), установщик и старый однофайловый билд |
| `docs/` | Заметки по развитию, дизайну, оферте и приватности |

Документация для разработки и ИИ-агентов:

- [`AGENTS.md`](AGENTS.md) — правила работы с репозиторием, команды сборки и деплоя, ограничения.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — как связаны приложение, локальный прокси, релей и панель.
- [`DESIGN.md`](DESIGN.md) — дизайн-система приложения, сайта и админки.

Служебные файлы остаются в корне репозитория: `.github/workflows/release.yml` (GitHub запускает workflows только оттуда, пути внутри указывают на `TokenHub/apps/desktop`) и `.gitignore` (allowlist для этой папки с несколькими проектами).

## Лицензия

MIT — см. [LICENSE](LICENSE).
