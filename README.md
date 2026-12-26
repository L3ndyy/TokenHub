<p align="center">
  <img src="TokenHub/apps/desktop/logo/tokenhub-icon-256.png" alt="TokenHub" width="112">
</p>

<h1 align="center">TokenHub</h1>

<p align="center">
  <b>Доступ к моделям ИИ в OpenCode через один ключ</b><br>
  Настольное приложение для Windows, которое настраивает OpenCode и держит
  подключение к моделям в одном месте.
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
</p>

<p align="center">
  <a href="https://panel.postroenie.online">Сайт</a> ·
  <a href="https://t.me/T0kenHub_bot">Telegram-бот</a> ·
  <a href="https://t.me/T0kenHubsup_bot">Поддержка</a> ·
  <a href="https://relay.postroenie.online/status">Статус сервиса</a>
</p>

---

## О проекте

**TokenHub** подключает [OpenCode](https://opencode.ai/desktop) к моделям ИИ через один
ключ доступа. Приложение само настраивает OpenCode, следит за доступностью подключения,
переключает ключи при лимитах и сбоях и показывает статистику использования — без ручной
правки конфигурации.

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
