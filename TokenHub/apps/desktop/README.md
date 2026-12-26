# TokenHub Desktop

Настольное приложение TokenHub для Windows 10/11 x64: Tauri 2, Rust, React 18, TypeScript.

## Запуск и сборка

```powershell
npm install
npm run dev                        # Vite dev-сервер
npm run build                      # tsc + vite build
cargo test --manifest-path src-tauri\Cargo.toml
npm run tauri build                # установщики NSIS и MSI
```

## Структура

- `src/views/` — экраны приложения (`home`, `keys`, `launch`, `memory`, `network`, `profile`,
  `settings`, `skills`).
- `src/components/`, `src/lib/` — общие компоненты, API, хуки, проверки.
- `src-tauri/src/proxy/` — локальный прокси и пул ключей (`mod.rs`, `pool.rs`, `probes.rs`,
  `stats.rs`).
- `src-tauri/src/settings/` — настройки и зашифрованные ключи (DPAPI).
- `src-tauri/src/panel/` — клиент панели; `opencode/` — настройка OpenCode.
- `src-tauri/src/skills/`, `memory/`, `export/`, `updates/` — скиллы, память, отчёт для
  поддержки, обновления.
- `logo/` — иконки и логотип; `scripts/` — вспомогательные PowerShell-скрипты.

## Данные и адреса

- Настройки и статистика: `%APPDATA%\TokenHub\` (`settings.json`, `stats.json`,
  `usage.json`, `logs\tokenhub.log`).
- Локальный прокси: `http://127.0.0.1:8477` (`GET /status` — состояние пула; порт может
  быть 8478, если 8477 занят).
- Релиз автоматически собирается при push в `main`, затрагивающем эту папку (см.
  `.github/workflows/release.yml`).

Дизайн-система — в [`../../DESIGN.md`](../../DESIGN.md), общая карта проекта — в
[`../../ARCHITECTURE.md`](../../ARCHITECTURE.md).
