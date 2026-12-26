# История изменений TokenHub

## Unreleased

### Настольное приложение

- ESLint для TypeScript/React (`apps/desktop/.eslintrc.cjs`), 0 предупреждений; удалены
  неиспользуемые зависимости `zustand` и `@tanstack/react-query`.
- Vitest и тесты для `plural`, `checks` и нового модульного кэша ответов (`lib/cache.ts`,
  TTL, дедупликация запросов, LRU и лимит на поисковые запросы памяти).
- В настройках появилось поле «Пауза ключа при лимите» (`CooldownMinutes`).
- Экран «Скиллы»: исправлен заголовок «Список скиллов».
- `ErrorBoundary` вокруг ленивых экранов: ошибка отрисовки больше не оставляет пустое окно.
- Доступность: `role="alert"` у toast-ошибок, ловушка фокуса и возврат фокуса в
  `ConfirmDialog` и «Что нового», корректный `prefers-reduced-motion` для анимаций
  главного экрана (включая отключение фонового видео).
- Горячие клавиши: `F5` обновляет данные разделов, `Ctrl+1…8` переключает разделы.
- В профиле у оценки экономии явно указано «ориентировочно».
- Rust: `cargo fmt` по всему крейту, `cargo clippy --all-targets -- -D warnings` без
  предупреждений (мелкие упрощения в `memory`, `opencode`, `panel`, `proxy`, `settings`,
  `skills`, `updates`).

### Релей (`services/relay`)

- Общее ядро `shared/relay.mjs`: маршрутизация, проверка и ротация `PROXY_SECRET`,
  фильтрация hop-by-hop и «сливающих» заголовков, форвардинг с буферизованным или
  потоковым телом, таймаутом и debug-ошибками.
- `api/proxy.mjs` (Vercel) и `cloudflare/worker.mjs` (Cloudflare Workers) переведены на
  общее ядро; Cloudflare Cron Triggers (`scheduled`) продолжают вызывать задачи панели.
- `/status` теперь отдаёт версию релея (`version`).
- Тесты `node --test` (`npm test`) без внешних зависимостей.
- README описывает оба варианта деплоя, домены, переменные окружения, ротацию секрета и
  проверку.

### Панель (`apps/panel`)

- Vitest и тесты для `plans`, `platega`, `totp`, `auth`, `messages`, `payments`
  (23 теста).
- Скрипт миграций `npm run migrate` (`scripts/migrate.mjs`): применяет SQL из `db/` по
  порядку в транзакциях и ведёт журнал в `schema_migrations`; поддерживает `--dry-run`.
- `apps/panel/lib/migrate.js` с чистой функцией `pendingMigrations`.

### CI

- Новый workflow `.github/workflows/ci.yml`: desktop (lint, тесты, сборка, npm audit,
  `cargo fmt --check`, clippy, `cargo test`, `cargo audit`), panel (тесты и сборка),
  relay (тесты).
