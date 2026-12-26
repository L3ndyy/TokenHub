# Как участвовать

Спасибо за интерес к TokenHub!

## Перед изменениями

1. Прочитайте [`TokenHub/AGENTS.md`](../TokenHub/AGENTS.md) — правила репозитория, команды
   сборки и деплоя.
2. Для правок интерфейса сверяйтесь с [`TokenHub/DESIGN.md`](../TokenHub/DESIGN.md).
3. Обсудите крупную идею в issue или в поддержке до начала работы.

## Правила

- Изменения должны быть минимальными и полными: не рефакторите соседний код и не удаляйте
  чужое без необходимости.
- Никогда не коммитьте секреты: `.env*`, `settings.json`, ключи API, токены ботов.
- Пишите код и документацию по-русски, если меняете русскоязычные тексты.
- Для desktop после изменений запускайте `npm run build`, `npm run lint`, `npm test` и
  `cargo test --manifest-path src-tauri\Cargo.toml`; новые правки Rust — через `cargo fmt`
  и `cargo clippy --all-targets -- -D warnings`.
- Для panel — `npm test` и `npm run build`; для relay — `npm test`.

## Pull request

Опишите, что изменилось и как это проверить. Заполните чек-лист в шаблоне PR.
CI запустится автоматически на pull request.
