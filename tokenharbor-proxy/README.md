# Token Harbor proxy для OpenCode

Маленький бесплатный прокси на Vercel, который пропускает запросы OpenCode к
`tokenharbor.ai` через сервер во Франкфурте. Нужен потому, что Token Harbor
блокирует российские IP (`403 region_blocked`), а обычный зарубежный IP
принимает (проверено: Канада/Нидерланды получают `401`, то есть только
требуют API-ключ).

Прокси меняет **только** `baseURL` провайдера `tokenharbor`. Остальные
провайдеры (`tokenlavka`, `refuseless`) и весь остальной трафик идут напрямую,
VPN не нужен.

## Схема

```
OpenCode
  └─ https://th.postroenie.online/api/proxy/<PROXY_SECRET>/v1/chat/completions
       └─ Vercel Function (fra1, Frankfurt)
            └─ https://tokenharbor.ai/v1/chat/completions
```

API-ключ нигде не хранится: OpenCode присылает его в `Authorization`, прокси
передаёт заголовок дальше.

## Почему нужен свой домен

Сайты на `*.vercel.app` провайдер в России обрывает по TLS (сброс соединения),
поэтому прокси работает **только** через собственный домен — сейчас это
`th.postroenie.online`:

1. В проекте на Vercel добавь домен (Settings → Domains → Add).
2. У регистратора создай запись:

   | Тип | Имя | Значение |
   | --- | --- | --- |
   | CNAME | `th` | `<vercel-dns-...>.vercel-dns-017.com.` |

3. Дождись статуса `Valid Configuration` в Vercel.

Без своего домена OpenCode будет получать `302` (Vercel Deployment Protection)
или обрыв TLS — это не ошибка прокси.

### Зачем `vercel.json`

Vercel отдаёт файл функции только по его точному пути, поэтому вложенные пути
(`/api/proxy/<SECRET>/v1/...`) не доходят до функции. В `vercel.json` стоит
rewrite, который заворачивает хвост в параметр `__p`:

```json
{ "rewrites": [ { "source": "/api/proxy/(.*)", "destination": "/api/proxy?__p=$1" } ] }
```

`api/proxy.mjs` сам понимает оба вида: и rewrite (`?__p=...`), и прямой путь
`/api/proxy/<...>`. Остальные query-параметры сохраняются, `__p` вырезается.

## Деплой

Из этой папки:

```powershell
vercel deploy --prod --yes --project tokenharbor-proxy
```

Первый деплой создаст проект. Затем добавь секрет (придумай длинную строку,
например 24–32 случайных символа):

```powershell
vercel env add PROXY_SECRET production --value "<СЕКРЕТ>" --project tokenharbor-proxy --yes --sensitive
```

И передеплой, чтобы функция увидела переменную:

```powershell
vercel deploy --prod --yes --project tokenharbor-proxy
```

Опционально можно поменять upstream:

```powershell
vercel env add UPSTREAM_ORIGIN production --value "https://tokenharbor.ai" --project tokenharbor-proxy --yes
```

По умолчанию в коде уже стоит `https://tokenharbor.ai`.

## Настройка OpenCode

В `~/.config/opencode/opencode.json` у провайдера `tokenharbor` замени
`options.baseURL`:

```json
"tokenharbor": {
  "npm": "@ai-sdk/openai-compatible",
  "name": "Token Harbor",
  "options": {
    "baseURL": "https://th.postroenie.online/api/proxy/<PROXY_SECRET>/v1",
    "apiKey": "<твой ключ Token Harbor>"
  },
  "models": {
    "deepseek-v4.1-flash:free": { "name": "DeepSeek V4.1 Flash (free)" },
    "deepseek-v4-flash:free": { "name": "DeepSeek V4 Flash (free)" },
    "deepseek-v4.1-flash": { "name": "DeepSeek V4.1 Flash (paid)" }
  }
}
```

Больше ничего менять не нужно. Провайдеры `tokenlavka` и `refuseless` остаются
как есть и ходят напрямую. OpenCode читает конфиг при запуске, поэтому после
правки приложение нужно перезапустить (в TokenHub — кнопка «Перезапустить»).
После этого выбираешь `tokenharbor/deepseek-v4.1-flash:free` и работаешь без
VPN.

## Проверка

Здоровье прокси:

```powershell
curl.exe "https://th.postroenie.online/api/proxy/<PROXY_SECRET>/health"
# {"ok":true,"upstream":"https://tokenharbor.ai"}
```

Без ключа Token Harbor должен вернуть `401`, а не `403 region_blocked`:

```powershell
curl.exe -i "https://th.postroenie.online/api/proxy/<PROXY_SECRET>/v1/models"
```

С ключом:

```powershell
curl.exe -i "https://th.postroenie.online/api/proxy/<PROXY_SECRET>/v1/models" `
  -H "Authorization: Bearer <КЛЮЧ>"
```

Стриминг:

```powershell
curl.exe -N -X POST "https://th.postroenie.online/api/proxy/<PROXY_SECRET>/v1/chat/completions" `
  -H "Authorization: Bearer <КЛЮЧ>" `
  -H "Content-Type: application/json" `
  -d '{\"model\":\"deepseek-v4.1-flash:free\",\"messages\":[{\"role\":\"user\",\"content\":\"Say OK\"}],\"stream\":true}'
```

## Как переиспользовать

Прокси универсальный: он просто перенаправляет путь на `UPSTREAM_ORIGIN`.
Если другой провайдер начнёт блокировать Россию, сделай второй Vercel-проект
(или второй секретный путь) с другим `UPSTREAM_ORIGIN` и поменяй `baseURL`
только у этого провайдера.

## Ограничения

- Vercel Hobby: бесплатно, без карты. Лимиты — 1 млн вызовов функций и 100 ГБ
  трафика в месяц; для текстовых запросов это очень много.
- Максимальная длительность функции — 300 секунд, стриминг поддерживается.
- Прокси не логирует заголовки и тело запросов. В логах Vercel видны только
  путь (включая `PROXY_SECRET`) и статус.
- Секрет в пути нужен только от чужих запросов. Без ключа Token Harbor прокси
  всё равно бесполезен, но секрет не даёт гонять через него чужой трафик.

## Если что-то не работает

| Симптом | Причина / решение |
| --- | --- |
| `403 region_blocked` | Прокси задеплоен не в `fra1` или `UPSTREAM_ORIGIN` указывает не туда. Проверь `vercel.json` и `vercel env ls`. |
| `401 Unauthorized` | Прокси работает, но OpenCode не передал ключ. Проверь `apiKey` у провайдера. |
| `404 Not found` | Не совпал `PROXY_SECRET` в URL или путь не начинается с `/api/proxy`. |
| `302` на `vercel.com/sso-api` | Запрос идёт на `*.vercel.app`. Нужен свой домен (`th.postroenie.online`). |
| Обрыв соединения / TLS-сброс | То же: только свой домен, `*.vercel.app` в России режется провайдером. |
| Ответ приходит целиком, без стриминга | Проверь, что запрос идёт на `/v1/chat/completions` с `"stream": true`, и что в ответе `content-type: text/event-stream`. |
| `FUNCTION_INVOCATION_TIMEOUT` | Запрос дольше 300 секунд. Для обычных ответов не должно случаться. |

## Важно

Token Harbor в тексте ошибки прямо пишет, что не обслуживает регионы под
санкциями/эмбарго. Прокси обходит это ограничение по стране; это может
нарушать условия использования сервиса. Решение техническое, ответственность
за использование — на тебе. Если нужен вариант без обхода, у тебя уже есть
`tokenlavka`, который из России открывается напрямую.
