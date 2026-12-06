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
- Worker принимает оба вида пути: `/api/proxy/<секрет>/...` (старый формат Vercel) и `/<секрет>/...` — поэтому уже настроенные приложения работают без переустановки.
- Проверено из РФ (check-host, 4 узла): `/status` и `/app` нового релея отвечают 200.
- Вебхук бота поддержки переустановлен на CF; главный бот не менялся (вебхук на панели).
- Vercel-релей остаётся запасным; снять PROXY_SECRET_PREVIOUS можно после того, как все клиенты синхронизируются.

## Vercel заблокировал аккаунт (2026-12-06)

- Причина: превышение Fair Use по `fastOriginTransfer` (трафик моделей до переезда на CF).
  Аккаунт `hopes-projects-6923de10` получил `softBlock` до **2027-01-05 00:37 МСК**;
  все проекты отдают `402 DEPLOYMENT_DISABLED` — панель, старый релей, `postroenie.online`.
- Это **не** проблема VPN и не проблема клиента: ответ 402 приходит с edge Vercel.
- Пока панель недоступна: приложение работает на сохранённых ключах, но синхронизация,
  новые активации и оба бота не работают.
- Варианты: Vercel Pro (снимает блок сразу), переезд панели на Cloudflare Workers
  (OpenNext + Hyperdrive), либо ждать разблокировки.

## Панель переехала на Cloudflare (2026-12-06)

- Панель живёт на `https://tokenhub-panel.tgws-worker.workers.dev` (worker `tokenhub-panel`,
  OpenNext + Hyperdrive). Релей проксирует на неё `/panel/*` — приложениям обновляться не нужно.
- Vercel больше не участвует: панель, бот, мини-апп и cron работают на Cloudflare.
- Runbook: [panel-on-cloudflare.md](panel-on-cloudflare.md).

