# Ротация секрета релея

Релеем (`tokenharbor-proxy`) ходят запросы к Token Harbor, NVIDIA и панели. Секрет
входит в путь: `https://th.postroenie.online/api/proxy/<секрет>/...`.

## Как устроено

- Прокси принимает **два** секрета: `PROXY_SECRET` (новый) и `PROXY_SECRET_PREVIOUS`
  (старый). Пока оба заданы, старые установки продолжают работать.
- Панель отдаёт актуальный адрес и секрет приложению при каждой синхронизации
  (`/api/app` → `proxy`), если в таблице `config` заполнены `proxy_base` и
  `proxy_secret` (секрет хранится зашифрованным, AES-256-GCM).
- Приложение с версии **1.8.0** само переключается на новый секрет. Версии ниже
  остаются на старом и работают, пока задан `PROXY_SECRET_PREVIOUS`.

## Порядок

1. Сгенерировать новый секрет (32 hex-символа).
2. В Vercel проекта `tokenharbor-proxy`:
   - `PROXY_SECRET_PREVIOUS` = старый секрет;
   - `PROXY_SECRET` = новый секрет.
3. Задеплоить прокси. Проверить: `/api/proxy/<старый>/health` и
   `/api/proxy/<новый>/health` отвечают 200, случайный секрет — 404.
4. В боте: `/setproxy https://th.postroenie.online/api/proxy | <новый секрет>`.
5. Дождаться, пока все аккаунты в «🔄 Версии» покажут 1.8.0 или новее.
6. Удалить `PROXY_SECRET_PREVIOUS` из Vercel и задеплоить прокси ещё раз.

Шаг 6 не обязателен для работы, но именно он завершает ротацию: старый секрет
перестаёт приниматься.

## Переезд на Cloudflare Workers (2026-12)
- Домен: https://tokenhub-relay.tgws-worker.workers.dev (worker tokenhub-relay, модульный формат).
- Код: tokenharbor-proxy/cloudflare/worker.mjs + wrangler.toml; секрет PROXY_SECRET задан через wrangler secret put (не в репозитории).
- В панели config: proxy_base -> CF, proxy_secret -> новый; приложения подхватывают сами (ротация).
- Вебхук бота поддержки переустановлен на CF; главный бот не менялся (вебхук на панели).
- Vercel-релей остаётся запасным; снять PROXY_SECRET_PREVIOUS можно после того, как все клиенты синхронизируются.
