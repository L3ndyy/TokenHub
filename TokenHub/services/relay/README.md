# Релей TokenHub

Публичный прокси перед Token Harbor и NVIDIA для OpenCode. Прячется за `relay.postroenie.online`
и `th.postroenie.online`: клиент ходит на релей, а тот передаёт запрос в `tokenharbor.ai` или
`integrate.api.nvidia.com`. Сам релей не хранит API-ключи — OpenCode отправляет ключ в
`Authorization` на каждый запрос, релей передаёт его дальше. Заголовки с реальным IP клиента и
геолокацией наверх не уходят.

Общее ядро — `shared/relay.mjs`: маршрутизация, проверка секрета, фильтрация заголовков,
форвардинг и формат ошибок. Два деплоя используют его с разными опциями:

| | Vercel (`api/proxy.mjs`) | Cloudflare Worker (`cloudflare/worker.mjs`) |
| --- | --- | --- |
| Сервис в `/status` | `tokenhub-relay` | `tokenhub-relay-cf` |
| Домен | `th.postroenie.online` | `relay.postroenie.online` |
| Путь запроса | `/api/proxy/<SECRET>/...` (rewrite → `?__p=`) | `/<SECRET>/...` и старый `/api/proxy/<SECRET>/...` |
| Тело запроса | буферизуется (`arrayBuffer`) | потоковое |
| Таймаут | 290 с (лимит функции 300 с) | 290 с (`AbortSignal.timeout`) |
| Сжатие ответа | `accept-encoding: identity`, чтобы SSE шёл сразу | как отдал upstream |
| Debug ошибок 502 | выкл. по умолчанию; `RELAY_DEBUG_ERRORS=1` только локально | выкл. |
| Публичные пути панели | закрыты (404) | закрыты (404) |
| `/status` | без секрета | без секрета |
| `/health` | только с секретом | только с секретом |
| Cron-задачи | Vercel Cron | Cloudflare Cron Triggers (`scheduled`) |

## Переменные окружения

| Переменная | Назначение | По умолчанию |
| --- | --- | --- |
| `PROXY_SECRET` | секрет в пути; без него релей возвращает 503 (fail closed) | — |
| `PROXY_SECRET_PREVIOUS` | старые секреты для ротации (`запятая/пробел/точка с запятой`) | — |
| `UPSTREAM_ORIGIN` | Token Harbor | `https://tokenharbor.ai` |
| `NVIDIA_ORIGIN` | NVIDIA API | `https://integrate.api.nvidia.com` |
| `PANEL_ORIGIN` | панель для `/app`, `/panel/...` и cron | `https://tokenhub-panel.vercel.app` |
| `CRON_SECRET` | только Cloudflare Worker: Bearer для `/api/cron/*` | — |

## Vercel: `th.postroenie.online`

Vercel сопоставляет функцию с точным путём, поэтому вложенный путь приходит через rewrite в
`vercel.json` (`/api/proxy/(.*)` → `/api/proxy?__p=$1`). Остальные rewrite-пути (`/app`, `/_next`,
`/status`, `/api/telegram/webapp`) тоже идут через `api/proxy.mjs`. Прямой вызов
`/api/proxy/<SECRET>/...` работает для ручных тестов.

Деплой и секреты:

```powershell
vercel deploy --prod --yes --project tokenharbor-proxy
vercel env add PROXY_SECRET production --value "<секрет>" --project tokenharbor-proxy --yes --sensitive
vercel env add UPSTREAM_ORIGIN production --value "https://tokenharbor.ai" --project tokenharbor-proxy --yes
```

`*.vercel.app` закрыт Deployment Protection (302 на SSO), поэтому в OpenCode используется только
свой домен `th.postroenie.online`.

## Cloudflare Worker: `relay.postroenie.online`

Модульный формат (`main = "worker.mjs"`), конфиг — `cloudflare/wrangler.toml`: домен
`relay.postroenie.online`, `workers_dev = true`, `global_fetch_strictly_public`, переменные
`UPSTREAM_ORIGIN`, `NVIDIA_ORIGIN`, `PANEL_ORIGIN` и cron-триггеры `0 7 * * *` (health) и
`0 9 * * *` (напоминания). Cron вызывает `/api/cron/health` или `/api/cron/reminders` панели с
`Authorization: Bearer $CRON_SECRET`; при отсутствии переменных или ошибке ответа пишется
структурный лог, обработчик не падает.

```powershell
cd services\relay
wrangler secret put PROXY_SECRET --config cloudflare\wrangler.toml
wrangler secret put PROXY_SECRET_PREVIOUS --config cloudflare\wrangler.toml
wrangler secret put CRON_SECRET --config cloudflare\wrangler.toml
wrangler deploy --config cloudflare\wrangler.toml
```

### Ротация секрета

1. Записать новый секрет в `PROXY_SECRET`, старый — в `PROXY_SECRET_PREVIOUS` (можно несколько
   значений через запятую, пробел или `;`).
2. Задеплоить Worker (Vercel пересоберётся сам после обновления env).
3. Обновить `baseURL` в OpenCode (`~/.config/opencode/opencode.json`) или в TokenHub.
4. Убрать старый секрет из `PROXY_SECRET_PREVIOUS` и задеплоить снова.

## Подключение OpenCode

```json
"tokenharbor": {
  "npm": "@ai-sdk/openai-compatible",
  "name": "Token Harbor",
  "options": {
    "baseURL": "https://relay.postroenie.online/<PROXY_SECRET>/v1",
    "apiKey": "<ваш ключ Token Harbor>"
  },
  "models": {
    "deepseek-v4.1-flash:free": { "name": "DeepSeek V4.1 Flash (free)" },
    "deepseek-v4-flash:free": { "name": "DeepSeek V4 Flash (free)" },
    "deepseek-v4.1-flash": { "name": "DeepSeek V4.1 Flash (paid)" }
  }
}
```

Префикс `/nvidia` после секрета направляет запрос в NVIDIA (`/<SECRET>/nvidia/v1/...`).
Маршруты `/panel`, `/app`, `/_next`, `/api/telegram/webapp` через релей закрыты (404). Без
секрета работают только `/status`; остальные запросы без настроенного `PROXY_SECRET`
получают 503.

Для Vercel полный адрес: `https://th.postroenie.online/api/proxy/<PROXY_SECRET>/v1`.

## Проверка

```powershell
# состояние релея (версия и время)
curl.exe "https://relay.postroenie.online/status"
# {"ok":true,"service":"tokenhub-relay-cf","version":"1.0.0","time":"..."}

# здоровье и адреса upstream
curl.exe "https://relay.postroenie.online/<PROXY_SECRET>/health"

# без ключа Token Harbor должен ответить 401
curl.exe -i "https://relay.postroenie.online/<PROXY_SECRET>/v1/models"

# потоковый ответ
curl.exe -N -X POST "https://relay.postroenie.online/<PROXY_SECRET>/v1/chat/completions" `
  -H "Authorization: Bearer <ключ>" `
  -H "Content-Type: application/json" `
  -d '{\"model\":\"deepseek-v4.1-flash:free\",\"messages\":[{\"role\":\"user\",\"content\":\"Say OK\"}],\"stream\":true}'
```

Панель через релей больше не проксируется: `/panel`, `/app`, `/_next` и `/api/telegram/webapp`
возвращают 404. Открывайте панель по её собственному домену.

## Тесты

```powershell
cd services\relay
npm test
```

`node --test` без зависимостей: `test/relay.test.mjs` проверяет роутинг, секреты и ротацию,
фильтрацию заголовков, буферизованное и потоковое тело, ошибки 502, rewrite Vercel и
legacy-префикс Worker.

## Ограничения

- Vercel Hobby: функций на аккаунт хватает; ответ длиннее 300 с обрежется таймаутом функции.
- Размер тела запроса ограничен платформой (Vercel — 4,5 МБ, Cloudflare — 100 МБ на платном плане).
- Роутинг и выравнивание форматов стрима не выполняются: релей передаёт тело ответа как есть.
- Заголовки `content-encoding`, `content-length`, `transfer-encoding` ответа удаляются: `fetch`
  в Node/Workers сам распаковывает gzip, и клиент не должен распаковывать повторно.
- Без `PROXY_SECRET` релей закрыт (503). Секрет обязателен в проде.
- Редиректы апстрима не выполняются (`redirect: "manual"`), чтобы `Authorization`/`Cookie` не
  уходили на чужой адрес. Каждый запрос пишется в структурный лог без секретов и заголовков.
