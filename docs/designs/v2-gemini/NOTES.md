# Gemini во флоте через `agy` — заметки к дизайну

Рабочие заметки для продолжения дизайна. Не страница дизайна. Нейтрально, только факты и решения.
Цель: сессии флота могут работать на подписке Google Antigravity (модель Gemini 4 Neon и др.) по той же схеме управления аккаунтами, что уже есть для Claude и ChatGPT.

Связанная память: `agy-design.md`, `codex-cli.md`, `account-scope-design.md`, `account-pressure-design.md`, `v2-accounts-design.md`.

---

## 1. Рамка (почему это вообще делаем)

- С 30 ноября 2026 условия Antigravity разрешают вызывать официальный неизменённый `agy` из других оболочек (как субагента, `agy -p`, через ACP). Наказание за нарушение условий теперь — только доступ к Antigravity (с обжалованием), не аккаунт Google.
- Готовый Python-SDK Google (`google-antigravity`, 0.1.24, alpha) не подходит: только Python, вход лишь по API-ключу/Vertex, подписки нет.
- Подходит `agy acp` — официальный сервер ACP v1 по stdio, вход по подписке. Это и есть «прослойка как SDK».

## 2. Решение (одной строкой)

**Модули управления аккаунтами не дублируются.** Переиспользуются как есть: `accounts`, `keys`, `proxy`, `strategy`, «давление аккаунта». Новое — только:
1. **Вид ключа флота `gemini`** — по образцу `chatgpt` (служба `keys` хранит refresh, отдаёт токен доступа + `until`).
2. **Второй движок сессии** — тонкий переводчик ACP ↔ лента в том же шве ядра `Sdk` (`host/src/core/kernel.ts`: `query()`, `functions`, `cli`, `bin`), куда сейчас подключён Claude Agent SDK.

Работа большая (меняет договор и границу движка сессий). Устав говорит «сессиями управляет Claude Agent SDK» — второй движок это задевает, **нужно слово пользователя** (развилка ниже).

## 3. Факты опытов (agy 1.5.20→1.5.21, Windows + WSL, 2 дек. 2026)

Все опыты — на своём аккаунте пользователя, на его машине. Скрипты опытов (прошлая сессия): `…/scratchpad/acp/` (вариант 2a63) и `…/scratchpad/acp2/` (вариант af14). Там же `agy.strings` (строки бинаря).

### 3.1 `agy acp` — поверхность протокола
- `initialize` → `agentCapabilities` (loadSession, promptCapabilities, sessionCapabilities: resume/close/load/list/additionalDirectories), `authMethods`: `oauth-personal` (Log in with Google), `oauth-business`, `gemini-api-key`, `agent-platform`.
- `session/new {cwd, mcpServers}` → `sessionId`, `models.availableModels` (20 моделей: Gemini 4 Neon/Carbon/Hydrogen ×уровни, Orchestrator, **Claude Opus 5.5 и Sonnet 5.5**), `modes` (default/accept-edits/auto/plan), `configOptions` (model, thought_level, mode).
- `session/prompt {sessionId, prompt:[{type:"text",text}]}` → ответ с `stopReason` (end_turn/cancelled) и `usage` (inputTokens, outputTokens, cachedReadTokens, thoughtTokens, totalTokens).
- Уведомления (`session/update`): `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update` (status in_progress/completed/failed, rawInput, rawOutput, content[], kind edit/execute/other), `usage_update {used, size}` (окно 1 048 576), `session_info_update {title}`, `available_commands_update`, `config_option_update`, `current_mode_update`.
- `session/cancel` — ход завершился за ~9 мс, `stopReason: cancelled`, сессия жива.
- `session/load` — повторяет историю теми же событиями (`user_message_chunk` + те же tool_call, но сразу completed), затем принимает новый ход. `session/resume` — без повтора. `session/list` — есть.
- Выход по закрытию stdin — код 0.

### 3.2 Инструменты и сервер MCP (сервер флота)
- Сервер MCP по **HTTP с заголовками** в `session/new {mcpServers:[{type:"http", name, url, headers:[{name,value}]}]}` — работает: заголовки (`Authorization: Bearer …`, `x-sb-as: …`) доходят до сервера на всех вызовах (initialize, tools/list, tools/call). Инструмент виден как `mcp_<сервер>_<имя>`.
- **Инструкции сервера MCP доходят до модели** (в опыте модель назвала секрет из instructions).
- `--process-per-session` не обязателен для HTTP MCP в этой версии (работал и без него), но документация его рекомендует; `agentCapabilities.mcpCapabilities.http:true` появляется только с ним.

### 3.3 Добавка к системному промпту
- Работает **только** `session/new {_meta:{antigravity:{systemPrompt:{append:"…"}}}}`. Варианты `_meta.systemPrompt.append` и `_meta.systemPrompt` (строка) — молча игнорируются (модель отвечает NONE).
- Признак поддержки: в `initialize` ответ несёт `agentCapabilities._meta.antigravity.systemPrompt.append: true`.

### 3.4 Модель / режим / рассуждения на лету
- `session/set_config_option {sessionId, configId:"model"|"thought_level"|"mode", value}` — работает, меняет на лету, отражается в `configOptions`. Также есть `session/set_model {modelId}` и `session/set_mode {modeId}` (возвращают ok {}).
- `model` в configOptions — семейство (`gemini-4-hydrogen`); `set_model` берёт полный id с уровнем (`gemini-4-hydrogen-low`). Модель применяется к следующему ходу.

### 3.5 Подхват живого процесса (аналог attach при подмене Host)
- Повторный `initialize` на **живом** процессе `agy acp` (без `session/new`, без `load`) — ok; `session/prompt` на прежнем `sessionId` помнит контекст (слово «mango»). То есть новый Host может переинициализироваться на процессе, оставшемся от прежнего.
- `initialize` **посреди идущего хода** — ok, ход доходит до конца (`stopReason: end_turn`), ответ приходит с тем же id запроса (id 900).
- Второе сообщение посреди хода (`session/prompt` пока идёт первый) — оба завершились end_turn; порядок сохранён (сначала весь первый, потом второй).

### 3.6 Права и вопрос человеку
- Режим `default`: на действие (`run_command`) приходит клиентский запрос `session/request_permission {sessionId, toolCall:{…}, options:[{optionId,name,kind}]}`. `kind`: `allow_once`, `reject_once` (в документации — больше вариантов).
- Ответ клиента: `{outcome:{outcome:"selected", optionId}}`. На reject — `tool_call_update status:failed, rawOutput:"permission…"`. На allow — инструмент выполняется.
- Вопрос модели человеку (`ask_question`) идёт **инструментом внутри хода** (tool_call `ask_question {questions:[{is_multi_select, options, question}]}`), **не** отдельным клиентским запросом. Это отличается от Claude (`AskUserQuestion`/elicitation). Для ленты/зрителей это надо разбирать из tool_call.

### 3.7 Прокси и аккаунты (главное для «своей ротации»)
Схема — та же, что у Claude/ChatGPT (auth-прокси машины).
- `agy acp --cloud_code_endpoint http://127.0.0.1:<порт>` (есть и env `CLOUD_CODE_URL`) — **весь трафик** `agy` к Google идёт на этот адрес, обычный HTTP/1.1, с `Authorization: Bearer …`. Запросы: `loadCodeAssist`, `retrieveUserQuotaSummary`, `fetchAvailableModels`, `listExperiments`, `fetchAdminControls`, `fetchUserInfo`, `streamGenerateContent` (SSE).
- **Прокси — единственный хозяин того, что видит Google.** Прокси ставит `Authorization` сам из своей памяти (а не пропускает присланный `agy`):
  - негодный заголовок от прокси → Google 401, несмотря на годный у `agy`;
  - годный от прокси → 200.
- **Потребительский аккаунт определяется только токеном.** Поле `project` в теле `streamGenerateContent` прокси переписывал на пустое и на чужое (`projects/000000000000`) — Google всё равно 200 и верный ответ. **Тело при ротации переписывать не надо** (в отличие от enterprise-пути). → Ротация = подмена одного заголовка `Authorization`.
- **Лимиты видны прокси бесплатно.** `agy` сам шлёт `retrieveUserQuotaSummary` на старте; плюс `agy -p /usage --output-format json` (из PowerShell; Git Bash портит `/usage` в путь). Форма: группы «Gemini Models» и «Claude and GPT models», в каждой окна `weekly` и `5h` с `remaining_fraction` и `reset_time`. `/credits` — остаток кредитов. → «Давление аккаунта» считается из этого как есть.
- **Самообновление `agy` выключается** `AGY_CLI_DISABLE_AUTO_UPDATE=1` (аналог `DISABLE_UPDATES=1` у Claude Code) — версию можно закрепить.

### 3.8 Вход-заглушка для процесса `agy` (проверено в WSL)
- Без записи входа `agy` отказывает `Authentication required` ещё до первого запроса — запись нужна.
- Форма записи (имена полей сняты с Windows-записи `gemini:antigravity`, значения не читались): `{token:{access_token, token_type, refresh_token, expiry, expires_in}, auth_method:"consumer", id_token_email, writer_id}`.
- Где лежит запись:
  - **Linux/WSL без D-Bus** — файл `~/.gemini/antigravity-cli/antigravity-oauth-token` той же формы (лог: `Using file-based token storage because WSL environment detected`).
  - **Windows** — хранилище учётных данных ОС, запись `gemini:antigravity`. Способа хранить вход в файле на Windows не нашлось (есть `fileTokenStorage`/`cliFileTokenStorage`, но переключателя под Windows не видно; бинарь: `Using file-based token storage because a keyring timeout was recorded` / `because the caller requested it` — условия не воспроизведены).
- **Заглушка работает**, если: форма верна, `auth_method:"consumer"`, и **без `refresh_token`** (срок `expiry` в будущем). Тогда `agy acp` в WSL с пустым HOME + прокси с настоящим токеном: 20 моделей, ход «pong», 8 запросов через прокси, все 200.
  - С `refresh_token` в заглушке — ломается: справочный `peopleInfo` идёт мимо прокси, получает 401, `agy` пытается обновить токен напрямую у `oauth2.googleapis.com` (мимо прокси) → `invalid_grant` → общий транспорт больше ничего не шлёт. Без `refresh_token` обновлять нечего: падает только `peopleInfo`, на работу не влияет.
- **Keeper на Windows** ставит службу от имени пользователя, который её ставил (`keeper/service_windows.go`: `ServiceStartName: u.Username`). → у Host то же хранилище входа ОС, что у человека. Писать заглушку на Windows поверх входа человека нельзя (правило устава про вход Claude). На Linux Host даёт процессу `agy` свой HOME и окружение без D-Bus → файл-заглушка в папке Host, человека не задевает.

### 3.9 Частота обновления токена
- Токен доступа живёт **60 минут** (`expires_in: 3599`; запись обновлена 23:31:57 → годна до 00:31:56). Для сравнения: Claude — годовой токен (обновлять не надо), ChatGPT — 10 дней.
- `refresh_token` по документации Google не истекает сам, но гаснет при: отзыве доступа/смене пароля; 6 мес простоя; **>100 refresh_token на один аккаунт+OAuth-клиент** (каждый новый вход в `agy` этим аккаунтом выпускает новый; 101-й молча гасит старейший).
- Обмен — только пока аккаунт в работе: ≤24 обмена/сутки на аккаунт, при 5 аккаунтах <120 запросов/сутки к Google. `until` ставить за несколько минут до срока (запас на длинный ход).

## 4. Привязки к Claude-движку, которые у `agy` отличаются (для переводчика)
- Вопрос человеку: у Claude — отдельный механизм (elicitation/`AskUserQuestion`); у `agy` — tool_call `ask_question` внутри хода. Переводчику надо приводить к одному виду для ленты/зрителей.
- Хуки/плагины/`settings`/файловые чекпойнты/`rewind`+`fork`/функции чтения разговора с диска (`getSessionMessages`, `importSessionToStore` и т.п.) — у `agy` прямых аналогов нет или они другие. **Полная опись поверхности Claude-SDK — раздел 9 ниже.**
- Сведение истории на странице сейчас по `uuid`; у `agy` id другие — надо решить, как лента сводит `session/load` (повтор истории) с живыми событиями.

## 5. Развилки пользователю (решить до страницы дизайна)
1. **Устав «сессиями управляет Claude Agent SDK».** Второй движок (`agy acp`) это задевает. Рекомендация: разрешить `agy acp` вторым документированным интерфейсом движка сессий. Иначе — только `agy -p` субагентом из сессии Claude, без аккаунтов флота.
2. **Вход через прокси vs вход на машине.** Рекомендация: прокси со своей ротацией (решение пользователя от 15 нояб. «всё через auth-прокси»; доказано технически). Токен при этом оказывается в нашем софте — буква условий Antigravity это ограничивает; цена нарушения — доступ аккаунта к Antigravity (не аккаунт Google).
3. **Несколько аккаунтов Gemini с выбором по лимитам** (как у Claude). Рекомендация: потом; сейчас аккаунт = ключ флота, сессия выбирает явно.

## 6. Не доказано (нужен второй аккаунт Antigravity или слово пользователя)
- Что годен токен именно **другого** аккаунта (механически = «любой годный токен работает» — доказано; отдельный аккаунт нужен, чтобы подтвердить сквозь всю цепочку и отработать перенос входа как у ChatGPT).
- Обмен refresh-токена Google службой `keys` (нужен OAuth-клиент `agy`; это единственное место, где вход аккаунта живёт вне `agy`). Опыт не ставился — ждёт слова.
- Форма отказа по лимиту (429) и форма отказа при протухшем refresh на пути `keys`.
- Windows-машина флота **без** входа `agy` (на компьютере пользователя запись занята его входом).

## 7. Следующие шаги
1. Получить слово пользователя по развилкам 1–2.
2. Пересобрать опись поверхности Claude-SDK (что обязан воспроизвести переводчик) — Explore по `host/src`.
3. Написать страницу дизайна `docs/designs/v2-gemini/index.html` по скилу `design` (блоки «Гейт», «Порядок реализации», договор, эталоны; движок + вид ключа `gemini`). Первый шаг порядка — опыт переноса входа на втором аккаунте.
4. Большая работа → слепой архитектор (скил `design`) после предварительного показа пользователю.

## 8. Следы опытов (прибрать при продолжении)
- WSL: временная копия `agy` в `/tmp/agyprobe` (+ `strace` поставлен). Удалить `rm -rf /tmp/agyprobe`.
- В истории `agy` пользователя — ~десяток коротких разговоров («pong», «One Word Pong Request» и т.п.).
- Поставлен `yt-dlp` (для субтитров видео в начале сессии).

---

## 8а. Продолжение 2 дек. (вторая сессия): страница, прототип, новые факты

**Состояние:** страница дизайна написана и опубликована — https://claude.ai/artifact/6BPz2EBbmw5wFdN5Ps1Qmz; источник — `docs/designs/v2-gemini/index.html` в рабочем дереве `.claude/worktrees/v2-gemini` (ветка `design/v2-gemini`, не закоммичено). Прототип экрана — в том же дереве (`web/`, `protocol/src/contracts/`), сервер `npx vite --port 4893 --strictPort` в `web/`, адрес `/?mock#/fleet/gemini`. Слепой архитектор запущен после показа пользователю.

**Решения дизайна (сверх раздела 2):**
- Развилка 3 из раздела 5 снята словом пользователя «аккаунт-менеджмент как и для Claude»: несколько аккаунтов Antigravity выбираются той же лестницей. Понятие «вид аккаунта» (`claude`, `gemini`): у вида каналы, у канала окна. Каналы Antigravity — именами Google: `gemini` и `3p`; окна — `gemini-weekly`, `gemini-5h`, `3p-weekly`, `3p-5h`. В документе сессии — собирательное имя `gemini`, как `claude`.
- Движок сессии называет вид ключа (gemini → agy). Смена движка у живой сессии — отказ `other_engine`.
- Прокси узнаёт сессию по префиксу пути (`/agy/<сессия>/…`), тот же порт.
- История: движок читает разговор `session/load` при запуске и держит перевод в памяти; номер записи = разговор + место (у инструмента — `toolCallId`).
- Подмена Host посреди хода: `initialize` сразу, `session/load` — только после конца хода.
- Лимиты: Host сам шлёт `retrieveUserQuotaSummary` токеном аккаунта (обход раз в 10 минут и после 429).
- Хуки и кусочки движок agy не несёт (строка `engine.skip`); развилка 4 на странице.
- Вкладка «Gemini» без формы токена: вход переносит `tools/fleet/key-gemini.ts`.

**Новые факты (agy 1.5.21, Windows; скрипты — scratchpad сессии, папка `agy/`: `prefix.mjs`, `replay.mjs`, `attach.mjs`, `tools.mjs`):**
- Префикс пути в `--cloud_code_endpoint` agy держит: 8 запросов из 8 пришли на `/s/probe-session/v1internal:…`, все 200. Заголовки agy: `accept-encoding, authorization, content-length, content-type, host, user-agent` — сессию не называет ни один.
- Повтор `session/load` в новом процессе совпал с живым разговором: 5 записей = 5 (user, tool_call, «done», user, «pong»), `toolCallId` тот же. Вживую `user_message_chunk` не приходит (ввод знает клиент); в повторе `tool_call` приходит одним событием уже `completed`; `agent_thought_chunk` в повторе есть. `messageId` у кусков нет.
- `session/load` на живом свободном процессе — ответ и 5 событий повтора на том же соединении.
- **`session/load` посреди хода снимает ход**: `tool_call … failed`, `stopReason: cancelled` в ту же 0,1 с. Повторный `initialize` посреди хода ход не задевает (раздел 3.5).
- `echo …` в режиме `default` выполнился без запроса прав (запрос прав приходит не на всё).
- Режимы: `default`, `accept-edits`, `auto` («Approve edits and safe commands; ask before irreversible actions»), `plan` — режима «разрешено всё» нет.
- Команды клиенту: `/goal, /compact, /schedule, /browser, /plan, /grill-me, /teamwork, /learn, /boost, /adversary, /agy-customizations, /antigravity-guide, /run-workflow, /swarm` — `/clear` нет.
- Квота (`retrieveUserQuotaSummary`): `groups[]` — «Gemini Models» (`gemini-weekly`, `gemini-5h`) и «Claude and GPT models» (`3p-weekly`, `3p-5h`); у корзины `window`, `remainingFraction`, `resetTime`.
- `fetchAvailableModels` (309 КБ): `models{id → displayName, maxTokens, maxOutputTokens, quotaInfo, modelProvider, …}` — 34 модели, из них агенту — 20 (`agentModelSorts[0].groups[0].modelIds`); `groupedModels` — 5 семейств с уровнями рассуждений. `loadCodeAssist`: `paidTier.id: g1-ultra-tier`.
- Первый `streamGenerateContent` после старта — служебный (заголовок разговора, `gemini-3.5-flash-lite`, без инструментов): имена инструментов agy не сняты.
- У `tool_call`: `kind` (`execute`…), `title`, `name`, `args`, `rawInput`, `rawOutput`, `content`, `status`.

**Следы:** ещё 4 разговора в истории agy пользователя («Execute Shell Command Fleet Probe» и «pong»); поставлен `jsdom` в scratchpad (проверка страницы).

---

## 8б. Поворот 2 дек.: глубокая юнификация (версия 2 страницы)

Слова пользователя после первого показа: «более глубокая юнификация — правила и замена в прокси; история в ClickHouse; протокол записи истории в ClickHouse универсальный с восстановлением — заменить текущий подход; перевод сессии через переоткрытие истории в другом клиенте и харнесе; единый визуальный язык»; «возможно других сессий контролить это через MCP»; «ещё юнификация, чтобы переиспользовать код модулей без дубликации, но не настаиваю».

**Что изменилось против разделов 2, 5 и 8а:** переводчик больше не говорит формой Claude SDK — оба движка отдают ядру нейтральные **записи разговора** (`in`, `out`, `tool`, `end`, `mark`; номер = разговор + место, ставит ядро). История — в ClickHouse (путь журнала машины), читается одним `talk.read`. Движок не держит перевод разговора в памяти и не читает `session/load` ради истории; правило «номер = место в повторе» снято. Отказ `other_engine` снят: перевод = «открыть разговор» другим харнесом, история вложением. Вкладка «Gemini» слита во вкладку «Аккаунты» (строка — окно). Память Claude Code — отдельной таблицей через `sessionStore` SDK.

**Новые факты:**
- Claude Agent SDK 0.3.332, `sessionStore` (alpha; `sdk.d.ts:7427-7552`, опции `:1955-1992`): `append` после локальной записи пачками ~100 мс (`'eager'` — по кадру), ключ идемпотентности `uuid`, 3 попытки, потом `mirror_error`; `load` зовётся до запуска процесса и превращается во временный jsonl; строки — внутренний формат CLI, «pass-through blobs»; субагенты — ключи `subpath`; о сжатии не сказано. Опыт (`store.mjs`, Haiku): ход с хранилищем → файл разговора удалён (180 КБ) → `resume` с тем же хранилищем: `load → 28`, ответ «барсук-41», номер разговора прежний. Типы строк одного хода: session-owner, queue-operation, user, attachment ×12, file-history-snapshot, atis-latch, last-prompt, ai-title, assistant, cost-state.
- agy: история вложением (`reopen.mjs`) — `session/new` + `prompt: [{type:"resource", resource:{uri, mimeType:"text/markdown", text}}, {type:"text"}]`: назвал кодовое слово, версию node и папку; следующий ход помнит; в своём повторе вложение — `user_message_chunk` «Content of fleet://…».
- Нынешнее хранение (опись агента): `session.history` каждый раз читает весь jsonl через SDK (`host/src/modules/chat/chat.ts:402-413`, `host/src/core/history.ts`); `ends` — до 200 итогов хода у модуля чата; `seq` и буфер 2000 событий — только память; точки (`host/src/modules/points/`) — блоки по 1 МиБ в R2 + реестр SQLite объекта записей + fts5; `sb2_calls` — из точек через очередь `sb2-analytics`; журнал: `journal/<часть>-<дата>.jsonl` → модуль `host-machine` (курсор `{файл → байт}`, опрос 5 с, пачка 4 МиБ) → `log.write` → `sb2_log`. Договор `points.*` — 10 запросов. Архив прода: 38 сессий, 469 точек, 2270 блоков, 1 131 515 202 байт.
- Правила прокси (опись агента): `ProxyRule` в `protocol/src/contracts/machine.ts:45-60`; движок (`compile/apply/edit`) от формы тела не зависит, её знает `editRequest` (`rules.ts:180-206`); правятся system, текст сообщений по ролям и `tool_result`; не правятся рассуждения, входы вызовов, картинки; ответ не правится; срабатывания выбрасываются (`proxy.ts:207`); правила применяются до подмены модели и до перевода в Responses.
- Лента страницы: граница — `fold(msgs): View` (`web/src/chat/fold.ts`), но знание Claude SDK течёт дальше (`chat/tools.ts`, `Feed.tsx`, `talk.ts`); карточки — `TOOL_KINDS` по именам инструментов Claude Code с телами command, diff, read, output, todos, agent, ask, plan, plain.

**Слово пользователя после версии 2 (2 дек.):** «перенос внутри 1 системы клауде клауде или гемини гемини должен хранить нейтив формат и попадать в кеш пользователя аккаунта если еще горячий». Следствия: память харнеса в родном формате — у обоих харнесов; открытие тем же харнесом всегда идёт родной памятью, вложение истории — только другому харнесу; привязка к аккаунту едет с разговором, пока кэш тёплый.

**Факты под это слово (скрипты `native.mjs`, `store.mjs` в scratchpad):**
- agy хранит разговор файлами в `<gemini-dir>/antigravity-cli/`: `conversations/<sid>.db` (SQLite, 524 КБ у разговора в один ход; у больших — до 62 МБ), `brain/<sid>/.system_generated/logs/transcript*.jsonl`, `annotations/<sid>.pbtxt`. Флаг `--gemini-dir <папка>` переносит всё хранилище (вход на Windows остаётся в хранилище ОС). Опыт: разговор создан при папке A, его файлы (527 832 байта) скопированы в пустую папку B → `session/load` отвечает, повтор 2 записи, ход «какое слово?» → «барсук-41»; контроль — пустая папка C: `Session not found`.
- Claude, кэш после возобновления: обычное возобновление с диска — читает из кэша 22 010 токенов, пишет 25; возобновление из `sessionStore` при удалённом файле — читает 22 176 из 22 178, пишет 0. То есть родное возобновление даёт тот же префикс и попадает в кэш (та же машина, та же папка, тот же аккаунт). Первый прогон показал промах разговорной части (читает 17 423, пишет 4 753) — сразу после первой записи кэша; на повторе не воспроизвёлся.
- Кэш на другой машине не замерен: в системном промпте харнеса есть папка и ОС — префикс совпадёт только при тех же папке и ОС.
- `agy acp --help`: есть `--dangerously-skip-permissions` («Auto-approve all tool permission requests»), `--gemini-dir`, `--app-data-dir`, `--add-dir`, `--process-per-session`, `--sandbox`, `--login`.
- У agy есть свои хуки (встроенная справка `builtin/skills/agy-customizations/docs/hooks.md`): `hooks.json` в корне настроек; события `SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, `Stop`; обработчик — команда оболочки, JSON на stdin и stdout; `PreToolUse` отвечает `decision: allow|deny|ask|force_ask` с `reason` (и `overwrite` аргументов); `SessionStart` и `PreInvocation` умеют `injectSteps`. Рядом справки `plugins.md`, `skills.md`, `rules.md`, `mcp_servers.md` — у agy свои плагины, скилы и правила.

**«Делай» дано 2 дек. («сразу даю делай»). Опыты шага 1, снятые 2 дек. (скрипты `acp.mjs`, `hooks.mjs`, `refuse.mjs`, `perm.mjs` в scratchpad сессии):**
- Хуки agy: глобальный `hooks.json` лежит в `<gemini-dir>/config/hooks.json`; обработчик — команда (`cmd /c` на Windows), JSON на stdin (в нём `conversationId`, `cwd`, `modelName`, `lastUserInput`, у инструмента `toolCall {id, name, args}`). `PreInvocation` → `injectSteps: [{systemMessage: {systemMessage}}]` — модель добавку видит («выдра-9»). `PreToolUse` → `{decision: "deny", reason}` — `tool_call_update failed`, `rawOutput: "tool call denied by pre-tool hook: <причина>"`, модель цитирует причину. `Stop` → `{decision: "continue", reason}`: поле `continuationActive` приходило `false` и на возвращённых ходах — без своего счёта хук возвращал ход 10 раз (`executionNum` 0…10). Имена инструментов agy: `run_command` (args `CommandLine`), `write_file` (`Path`, `Content`, `Overwrite`), `read_file` (`Path`), `edit_file`, `ask_question`; `kind` ACP: execute, edit, read, other.
- Отказы прокси на `streamGenerateContent`: 401 — 2 вызова за 0,4 с; 403 — 1 вызов за 0,2 с; 429 — 9 вызовов за 145 с (паузы 4, 6, 12, 23, 25, 24, 27, 24 с). Везде `stopReason: end_turn`, отказ — текстом `agent_message_chunk` «⚠ <STATUS> (code N): <message>»; следующий ход после отказов проходит.
- Разрешения (чистый `--gemini-dir`, режим default): `write_file`, `read_file`, `edit_file` в рабочей папке — без вопроса; `run_command` — `session/request_permission` с `toolCall.toolCallId` и опциями `allow_once:Allow`, `reject_once:Deny` (и для записи за пределы папки командой). С пользовательской папкой данных вопросов не было вовсе — его настройки разрешают.
- `ask_question`: `tool_call ask_question {questions: [{question, options, is_multi_select}]}`, затем текст вопроса и `end_turn`; клиентского запроса нет — ответ человека идёт следующим `session/prompt`.

**Сьют фич движка и план тестов:** `docs/designs/v2-gemini/test-plan/` в рабочем дереве (`suite-engine.md`: 21 обязательная фича и 14 по объявлению; `plan.md`; `flows/` — 19 флоу, 113 сценариев). Рабочая память deliver — `scratchpad/deliver/v2-gemini/plan.md`.

**Прототип:** `web/src/screens/fleet/ClaudePools.tsx` — один компонент строки-окна (`metersOf` в `web/src/lib/accounts.ts`), вкладка `accounts`; мок: смена ключа на другой харнес кладёт в ленту строку «Сессия переведена…». Снимки — `accounts-1280-{light,dark}.png`, `accounts-390-light.png`.

---

## 9. Опись поверхности Claude-SDK (что обязан воспроизвести переводчик)

Собрано Explore-агентом по коду (тесты и `host/stand/` не входят). Промпт задачи — раздел 10. Сокращения: `core/…`=`host/src/core/…`, `mod/…`=`host/src/modules/…`, `web/…`=`web/src/…`, `proto/…`=`protocol/src/…`, `svc/…`=`services/src/modules/…`.

### 9.0 Где шов
- `host/src/main.ts:39-43` собирает `Sdk`: `query=sdk.query`, `functions`=все функции экспорта пакета, `cli=claudeCli(bin)`, `bin=claudePath()`.
- `claudePath()` — бинарь `@anthropic-ai/claude-agent-sdk-<platform>-<arch>[-musl]/claude[.exe]` (`core/claude.ts:16-26`). Версия из package.json пакета (`core/claude.ts:11-13`), пишется в `rec.sdk` и `machine.hello`; смена версии → перезапуск после хода (`core/session.ts:215,273`).
- `Session.call` (`core/session.ts:168-186`): `SESSION_FNS`→`functions[name](id,…,{dir})`; `getSessionMessages`→`wholeConversation` с обрезкой по `rec.upto`; остальное→`q[name](...)`.

### 9.1 Методы query() и функции SDK
Прямые `run.q` в ядре (`core/session.ts`): `for await (m of q)` :241 поток; `initializationResult()` :255 ворота (60 с); `interrupt()` :154/:376/:411; `close()` :382/:389; `setMcpServers(servers)` :281 (после attach); `renameSession(title,id)` :171.

Таблица `SDK`/`session.call` (у сессии-инструмента только `TOOL_METHODS`: interrupt, compact, reload, mcpStatus, mcpReconnect, mcpToggle, contextUsage, status — `proto/contracts/session.ts:168`; остальное зовёт страница):
- interrupt=`interrupt` (Composer «прервать»); contextUsage=`getContextUsage` (Inspector: percentage,totalTokens,maxTokens,categories[]); commands=`supportedCommands`; agents=`supportedAgents` (name,description); mcpStatus=`mcpServerStatus` (ядро вырезает `config.headers`/`env` — там пропуск; `sessions.ts:301-309`); mcpToggle=`toggleMcpServer`; mcpReconnect=`reconnectMcpServer`; mcpAuthenticate=`mcpAuthenticate`→{authUrl}; tasks=`backgroundTasks`; taskStop=`stopTask`; taskOutput=`getTaskOutput` (output,total_bytes,truncated; опрос 2 с); sideQuestion=`askSideQuestion`→{response}; status=`getStatus` (sections[].rows[].{label,value}); hooks=`getHooksListing` (hooks[].{event,matcher,displayText}); renameSession; getSessionInfo; permissionRules=`listPermissionRules` (rules[].{behavior,rule,source}).
- reload (особый, `sessions.ts:286-292`): `reloadPlugins`, затем `reconnectMcpServer` для каждого `plugin:*` connected. Зовут Inspector, Profiles, `mod/profiles/profiles.ts:83` (после git pull кусочков).
- compact (особый): во ввод уходит строка `"/compact"` (`sessions.ts:296-299`).

Прочие `s.sdk(…)`/`sdk(view,…)`: `applyFlagSettings({effortLevel,fastMode,outputStyle,alwaysThinkingEnabled})` (`sessions.ts:144`, FLAGS — `core/flags.ts:4`); `setPermissionMode(MODES[mode])` :145; `renameSession(title)` :149; `getSessionMessages({includeSystemMessages:true})` :230 (rewind) и `chat.ts:404` (history) и `points.ts:95`; `rewindFiles(upto,{dryRun})` :238/:243 →{canRewind,error,filesChanged,insertions,deletions}; `getSessionInfo` `chat.ts:267`/`points.ts:96`; `cancelAsyncMessage(uuid)` `chat.ts:394` (false=ход уже взял); `setModel(procModel(pair))` `accounts.ts:397`; `reloadPlugins` `docs.ts:256`; `interrupt` `points.ts:203`.

`k.sdk.functions` (разговор на диске): `listSessions({dir})` (`sessions.ts:273`: sessionId,summary,customTitle,firstPrompt,lastModified,fileSize); `getSessionInfo`/`getSessionMessages({dir})` (`history.ts:22-24` hasConversation→resume|spawn); `importSessionToStore(id,store,{dir,includeSubagents:false})`+`getSessionMessages({sessionStore})` (`history.ts:27-37`, compact_boundary подшит к предыдущему); `renameSession(id,title,{dir})` (`session.ts:177`); в `SESSION_FNS` но не зовутся: `tagSession,forkSession,deleteSession,listSubagents,getSubagentMessages`.

`cli` (`kernel.ts:600`): разовый `claude -p --output-format json --no-session-persistence --session-id … [--model --system-prompt --tools "" --strict-mcp-config --setting-sources ""]` — проба окон (`accounts.ts:454`), проверка ключа (`proxy.ts:273`).

### 9.2 Опции query()
`Kernel.parts()` (`kernel.ts:218-285`): у ключей env/mcpServers/settings/прочих опций один хозяин (второй=конфликт); append/hooks(по событию)/plugins складываются; defaults уступают. Модулю запрещены `CORE_OPTIONS` (:75). Всегда: `permissionMode` (деф. bypassPermissions), `allowDangerouslySkipPermissions:true`, `cwd`, `env`=чистый process.env+env модулей+`DISABLE_UPDATES=1`,`CLAUDE_CODE_HARBOR_KITE=0`,`CLAUDE_CODE_DISABLE_CRON=1`,`CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`; `systemPrompt:{type:"preset",preset:"claude_code",append}`; `pathToClaudeCodeExecutable`; `canUseTool`,`onElicitation` (единственному хозяину). Чистка `ownEnv` (:318-324): снять все `CLAUDE_*`/`ANTHROPIC_*` кроме `CLAUDE_CODE_GIT_BASH_PATH`; `CLAUDE_CONFIG_DIR=<data>/claude`.
Опции запуска (`session.ts:195-201`): spawn `{sessionId,title}`; fork `{resume:<исходный>,forkSession:true,sessionId}`; resume `{resume:id,resumeSessionAt:upto}`; attach `{resume:id}`; всегда +`spawnClaudeCodeProcess`.

Вклады модулей (`compose()`):
- host(ядро) `kernel.ts:288-300`: `enableFileCheckpointing:true`,`includePartialMessages:true`,`permissionMode` (all→bypass, ask→default, plan, edits→acceptEdits, auto), `effort`; settings fastMode/outputStyle/alwaysThinkingEnabled; mcp `fleet:{type:"http",url:"<base>/mcp",headers:{Authorization:"Bearer <пропуск>","x-sb-as":callsign}}`; append `fleetPrompt`.
- host-chat: `promptSuggestions:true`; хозяин `canUseTool`/`onElicitation` (`mod/chat/ask.ts:152-171`).
- host-accounts `accounts.ts:707-715`: `model=procModel(pair)` (суффикс `[1m]` если окно>200k, `pair.ts:29-31`); env `CLAUDE_CODE_OAUTH_TOKEN="fleet"`(заглушка)+env ключа+`CLAUDE_CODE_AUTO_COMPACT_WINDOW`; defaults.settings=settings ключа.
- host-proxy `proxy.ts:286`: env `ANTHROPIC_BASE_URL=http://127.0.0.1:<port>`.
- host-machine `machine.ts:167`: env `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1`.
- host-profiles `profiles.ts:143-191,246-259`: plugins=папки кусочков `{type:"local",path}`; `additionalDirectories`+env `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`; settings autoMemoryDirectory|autoMemoryEnabled:false; append индексы памяти; defaults из settings.json кусочков.
- host-docs (у сессии с проектом) `docs.ts:190-278`: append DOCS_BRIEF+закреплённые секции; plugins `{type:"local",path:"<data>/docs-skills/<project>"}` (генерит plugin.json+skills/<doc>/SKILL.md).
- work: только хуки. files/points/shell: compose нет.

MCP: единственный от Host — `fleet` type http. Встроенных `createSdkMcpServer`/type"sdk" и stdio от Host нет; прочие — из `.mcp.json` кусочков.

Хуки (JS-функции в процессе Host, SDK зовёт колбэками):
- SessionStart x6 (docs `docs.ts:272`): индексы после /clear и сжатия (на старте процесса НЕ зовётся) →`{hookSpecificOutput:{hookEventName:"SessionStart",additionalContext}}`|`{}`.
- UserPromptSubmit x6+1 (docs :274): индекс в первый ход, сверка →additionalContext.
- PostToolBatch x1 (docs :276): сверка посреди хода →additionalContext.
- PreToolUse matcher `Write|Edit|MultiEdit` (profiles :158-163): читает tool_input.file_path, запрет записи в память кусочка моделям не из WRITERS →`{hookSpecificOutput:{…,permissionDecision:"deny",permissionDecisionReason}}`.
- PostToolUse `Write|Edit|MultiEdit` и `Read` (profiles :165-179): git-сведение клона, журнал →`{}`.
- PreToolUse matcher `mcp__fleet__ticket_set` (work :125-157): читает tool_input.{ticket,verdict}; при done — проверка через shell.run, не прошла→тикету back →deny|`{}`.
- Stop (work :161-191): читает background_tasks,session_crons,stop_hook_active,last_assistant_message; 1-й раз возвращает ход, 2-й подряд→тикету «стоп» →`{decision:"block",reason}`|`{}`.
PreCompact, SubagentStop, Notification не используются.

`canUseTool` (`ask.ts:105-160`): opts toolUseID,signal,title,description,suggestions,blockedPath,decisionReason. AskUserQuestion→`{behavior:"allow",updatedInput:{…,answers}}`. ExitPlanMode=вид вопроса «план». «Разрешать всегда»→updatedPermissions=suggestions (план: `[{type:"setMode",mode:"acceptEdits",destination:"session"}]`). Отказ→message «The user doesn't want to proceed with this tool use.»+« Reason: …».
`onElicitation` (`ask.ts:161-171`): mode(url|form),serverName,message,url,requestedSchema →`{action,content}` (деф. decline, отмена cancel).

Ввод: `{type:"user",message:{role,content},parent_tool_use_id:null,priority:"now"|"next"|"later",uuid}` (`session.ts:148`). Команды через ввод: `/clear` (`sessions.ts:253`,`work.ts:106`), `/compact` (`sessions.ts:298`,`accounts.ts:353,535`).

### 9.3 Сообщения SDK, которые читает Host
`Session.message` (`session.ts:287-321`): `system/init.session_id` (смена разговора→rec.sessionId,сброс upto,событие conversation_reset); `conversation_reset.new_conversation_id`; assistant|user без isReplay→снять upto; assistant без parent_tool_use_id без isReplay→answered; `result` (непустой result=ответ; конец хода разблокирует halt/stop/restart); `system/session_state_changed.state` idle|running|requires_action→idle|busy|waiting (нужен `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS`).
Модули on.event: ядро (`sessions.ts:342`) m.permissionMode→документ; chat (`chat.ts:464-523`) result.result текст родителю, uuid main-сообщений, END_FIELDS из result (type,subtype,uuid,is_error,duration_ms,duration_api_ms,num_turns,total_cost_usd,usage,modelUsage,session_id), log, conversation_reset, user_message_uuids|user.uuid, добавляет at; chat.track (`chat.ts:312-343`) system/status compacting, task_started/notification/updated, background_tasks_changed, tool_use в main assistant→«чем занят»; accounts (`accounts.ts:728-741,367-391`) main assistant model (не `<synthetic>`)→сверка→model_drift, usage (input,cache_read,cache_creation,ephemeral_1h/5m)→размер/срок кэша/сжатие, stream_event message_delta usage→итог вызова, compact_boundary post_tokens; machine (`machine.ts:190-201`) api_retry счётчик, system/init (claude_code_version,model,cwd,permissionMode); machine/troubles (`troubles.ts:21-73`) →журнал warn/error→лента log: result(subtype,is_error,terminal_reason,errors[0],startup_failure_reason), system/status(compact_result/error), rate_limit_event.rate_limit_info(status=rejected,rateLimitType,resetsAt), auth_status.error, system/init(mcp_servers status=failed,plugin_errors), system/plugin_install, session_writes_lost, permission_denied, hook_response(outcome,exit_code,stderr,hook_name), files_persisted.failed, mirror_error, notification(priority), informational(level), api_retry; work (`work.ts:197`) user_message_uuids|user.uuid.
Лимиты Claude НЕ из сообщений — из заголовков ответа на прокси (9.5).

### 9.4 Что рисует страница (fold `web/chat/fold.ts:408-470`)
- assistant (:119): message.model,message.id (группировка по message.id, не uuid); content: text,thinking,redacted_thinking,tool_use,server_tool_use,mcp_tool_use(id,name,input); parent_tool_use_id→карточка субагента; stop_reason==="refusal"+isApiErrorMessage+stop_details.category; error→API_ERRORS (`web/chat/words.ts:3`).
- user (:246, text :207): tool_result(tool_use_id,content текст+картинки base64,is_error); image,document; isCompactSummary (после «Summary:»); isSynthetic/isMeta пропуск; теги транскрипта command-name/message/args, local-command-stdout/stderr, task-notification(task-id,status,summary), «[Request interrupted by user», system-reminder, «Caveat:»; origin.kind==="peer"; от Host peer,files,from,_local,_state.
- result (:261): total_cost_usd накопительный (разница), is_error→нет строки, usage(input,cache_read,cache_creation),num_turns,duration_ms.
- stream_event (:136): message_start.message.id, content_block_delta text_delta/thinking_delta, по parent_tool_use_id.
- rate_limit_event: status==="allowed_warning",rateLimitType,resetsAt.
- system (:324): init(model),session_state_changed,thinking_tokens,status,compact_boundary(pre/post_tokens),api_retry,model_refusal_fallback/no_fallback,model_fallback,memory_recall,informational,notification,files_persisted,local_command_output,task_started/progress/updated/notification,background_tasks_changed.
- прочее: tool_progress.elapsed_time_seconds, tool_use_summary.preceding_tool_use_ids, prompt_suggestion.suggestion.
- события Host: conversation_reset,message.status,ask.answered,owner,account,log. Время: timestamp(транскрипт)|at(живое).
Инструменты: таблица `proto/tools.ts:21-60` (Bash,PowerShell,Edit,MultiEdit,Write,NotebookEdit,Read,Grep,Glob,WebFetch,WebSearch,TodoWrite,Agent,Task,Skill,AskUserQuestion,ExitPlanMode,EnterPlanMode,Monitor,TaskStop,KillShell,TaskOutput,BashOutput,Task*,ScheduleWakeup,Cron*,PushNotification,Enter/ExitWorktree,ToolSearch,+mcp__fleet__file_send/site_publish/ticket_set). Тела карточек `web/session/Feed.tsx:114-146` (command,description,file_path,old/new_string,edits,content,replace_all,cell_id,todos,prompt,subagent_type,plan,questions). Маркеры в результатах: отказ «The user doesn't want to proceed…»/«Reason:», фон run_in_background+«Command running in background», ответ «User has answered your questions:». AskUserQuestion/ExitPlanMode всегда видны (`focus.ts:9`). Карточка «ждёт разрешения»=совпадение `s.ask.id` с id блока tool_use → **toolUseID в canUseTool обязан равняться id блока tool_use**.
Свод истории+живого: history=getSessionMessages+сохранённые Host `ends` (за записью с uuid `after`); живое=session.events(seq), watch отдаёт пропущенное+running+queued; `mergeEvents` (`talk.ts:21-35`) склейка строго по uuid (message.status ключ uuid:status); `bindLocal` даёт своему сообщению uuid из ответа message — тот же, что chat передал в ввод (`chat.ts:174`). **Если uuid истории и живого разные — ломается:** задвоение при перечитывании; `ends` за `after` пропадут из истории; «Откатить сюда» пошлёт uuid живого→rewind not_found; message.status/cancelAsyncMessage/user_message_uuids перестанут работать.

### 9.5 Прокси и аккаунты
- Вход процесса: env `ANTHROPIC_BASE_URL=http://127.0.0.1:<port>` (порт постоянный, `proxy.ts:286,304`); токен-заглушка `CLAUDE_CODE_OAUTH_TOKEN="fleet"`.
- Узнаёт сессию: заголовок `x-claude-code-session-id` (=id разговора; `route()` ищет по info.sessionId); чужой→403; Meta ещё из `metadata.user_id` в теле (`muse/request.ts:220`).
- Выбор аккаунта+секрет: `AccountsApi.route(sessionId,skip,asked)` (`accounts.ts:538`); claude=`claudeRoute` (лестница choose/steer `limits.ts:154-188`, привязка, тёплый кэш). `headersOf` (`proxy.ts:62-72`): x-api-key/authorization от claude выброшены; аккаунту Claude→`authorization: Bearer <токен>`, ключу провайдера→x-api-key+`Bearer <ключ>`. `answer()` (`accounts.ts:561-615`): pass|next|wait — 401 выбывает, 429 закрытое окно→след, 429 retry-after<=60с→пауза+повтор, прочий 429→полон. Сигнал маршрута обрывает вызов («все сюда», выключение канала).
- Виды ключа = поле `protocol`: `["claude","anthropic","openai","meta","chatgpt"]` (`proto/contracts/services.ts:188`). muse=имя переводчика Meta, не вид; deepseek только в моках. Вид определяет: **диалект** (openai/meta/chatgpt→перевод Messages→Responses `messages()`; meta нужен museVersion+заголовки; chatgpt — заголовок `session_id=prompt_cache_key`; anthropic/claude насквозь); **адрес** base (деф api.anthropic.com; chatgpt chatgpt.com/backend-api/codex); **каталог** (`keys.ts:363-387`: claude /v1/models OAuth первого аккаунта +`anthropic-beta:oauth-2025-04-20`; chatgpt models.json из репо; прочие base/v1/models; protocol модели>вид ключа); лимиты/каналы fable/other/«все сюда»/стратегия — только claude; срок кэша (claude из ответа ephemeral 1h/5m, остальные поле cache ключа `pair.ts:57`); сверка модели с документом — только claude; count_tokens сторонних — оценка прокси.
- Лимиты Claude: `read()` (`limits.ts:43-51`) заголовки `anthropic-ratelimit-unified-{5h,7d,7d_oi}-utilization`/`-reset`; окна five_hour,seven_day,seven_day_overage_included; отказ `closed()` (-representative-claim,-{k}-status=rejected,-reset).
- Лимиты в службу: `keys.limits {name,limits:[{name,used(0..1),resets?,at}]}` (`accounts.ts:519`, `services.ts:243`); служба пишет историю (`keys.ts:325`); назад в KeyRow.limits; машина→`Account{name,ok,why,limits,due,pace,full}` в account.list (`machine.ts:11-34`); стратегия через claudeAccounts (`keys.ts:130`).
- `keys.value` с until (`keys.ts:346-360`): chatgpt хранит {access,refresh}; <суток до конца→обмен refresh у входа OpenAI→{value:access,until:exp−24ч}; Host держит `untils`, перечитывает после срока (`accounts.ts:290-300`); bad_token→«мёртв» до кадра «ключи изменились».

### 9.6 Держатели процессов
- `Hold` (`holders.ts:45-131`) = SpawnedProcess для SDK: stdin(Writable, кадры `i`<=1МиБ, конец `c`), stdout(PassThrough из `o`), exitCode/signalCode, событие exit, exited(из `x`:{code,signal,stderr,os_stop?}). `kill()`→false (SDK убить не может; убивает ядро через destroy()→кадр `k`). detach()=снять соединение, процесс живёт.
- Протокол TCP 127.0.0.1, кадры [тип1][длина4BE][данные]: `a`ключ,`i`,`c`,`k`→`h{pid,buffered}`,`o`,`x`,`e` (заморожен). Запуск `keeper hold --id <callsign> --owner host --cwd <папка> -- <command> <args>` +env+SB_HOME/SWITCHBOARD_HOME; файл `procs/<id>.json {id,owner,pid,port,key}`+та же строка в stdout.
- Attach при подмене Host: держатель копит stdout; новый Host видит файлы (`kernel.ts:341`)→`launch("attach")`=новый query() resume:id, spawnClaudeCodeProcess→holders.attach(callsign); отдаёт накопленное+живое, SDK шлёт работающему claude новый initialize, setMcpServers выравнивает; процесс без сессии→killOrphan; на выходе Host держатели detach раньше закрытия ввода.
- Держатель к claude НЕ привязан (в keeper/*.go нет упоминаний claude/anthropic, команда любая). **Но attach держится на свойстве Claude Code: CLI в stream-json по stdio должен принять второй initialize посреди жизни процесса, а ответы старым запросам молча пропускаться.** (Для agy: 3.5 показал, что повторный initialize на живом процессе и посреди хода — ok.)

### 9.7 Привязки без прямого аналога у agy (сверить при дизайне переводчика)
Хуки Claude Code (SessionStart,UserPromptSubmit,PostToolBatch,PreToolUse permissionDecision,PostToolUse,Stop decision:block) · плагины-папки формата Claude Code (.claude-plugin/plugin.json,skills/*/SKILL.md,agents,.claude/rules,CLAUDE.md,.mcp.json,hooks,output-styles,settings.json)+reloadPlugins+`plugin:`-серверы · settings (fastMode,outputStyle,alwaysThinkingEnabled,effortLevel,autoMemoryDirectory/Enabled)+applyFlagSettings · режимы прав (bypass,default,plan,acceptEdits,auto)+setPermissionMode+canUseTool suggestions/updatedPermissions/setMode+ExitPlanMode · системный промпт пресет `claude_code`+append · откат/копия (resumeSessionAt,forkSession,resume,title,/clear,conversation_reset) · файловые чекпойнты (enableFileCheckpointing+rewindFiles dryRun) · чтение разговора с диска (getSessionMessages/Info,listSessions,renameSession,importSessionToStore+SessionStore, подшивка compact_boundary) · прямая работа с файлами транскрипта (`CLAUDE_CONFIG_DIR/projects/<cwd>/<sid>.jsonl`, точки, setAside — `points.ts`) · сжатие (/compact,status compacting,compact_boundary,isCompactSummary,CLAUDE_CODE_AUTO_COMPACT_WINDOW,суффикс [1m]) · очередь ввода (priority now/next/later,uuid,cancelAsyncMessage,user_message_uuids) · session_state_changed(CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS) · фоновые задачи/субагенты (backgroundTasks,stopTask,getTaskOutput,task_*,background_tasks_changed) · метаданные процесса (askSideQuestion,getContextUsage,getStatus,getHooksListing,listPermissionRules,supportedCommands,supportedAgents,mcpAuthenticate,toggleMcpServer,setMcpServers) · elicitation (формы MCP) · promptSuggestions+prompt_suggestion · setModel на ходу · повторный initialize живого процесса при attach · прокси-вход (x-claude-code-session-id,CLAUDE_CODE_OAUTH_TOKEN,ANTHROPIC_BASE_URL,тело Anthropic Messages,metadata.user_id,anthropic-ratelimit-unified-*) · разовые `claude -p` для проб/проверки ключа · env-флаги (DISABLE_UPDATES,CLAUDE_CODE_HARBOR_KITE,CLAUDE_CODE_DISABLE_CRON,CLAUDE_CODE_STARTUP_FAILURE_RESULTS,CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD,CLAUDE_CONFIG_DIR) · таблица бед по типам сообщений (`troubles.ts`) · страница: имена инструментов Claude Code, поля ввода, маркеры транскрипта (`proto/tools.ts`,`fold.ts:57`,`web/chat/tools.ts`,`Feed.tsx:99`).

**Соответствия agy↔Claude, найденные опытами (3.1–3.6):** ход/отмена=session/prompt+session/cancel; инструменты=tool_call/tool_call_update; MCP http с заголовками+инструкции=работают; системный промпт=`_meta.antigravity.systemPrompt.append`; модель/рассуждения/режим на лету=session/set_config_option|set_model|set_mode; attach=повторный initialize; права=session/request_permission (allow_once/reject_once); вопрос человеку=tool_call `ask_question` ВНУТРИ хода (не отдельный запрос — отличие от Claude); окно/usage=usage_update{used,size}+usage в ответе; история=session/load (повтор событий). Нет прямого аналога (искать/решать): файловые чекпойнты/rewind, forkSession, хуки, плагины-папки, очередь priority, cancelAsyncMessage, промпт-suggestions.

---

## 10. Промпты задач этой сессии (чтобы пересобрать при продолжении)

### 10.1 Explore-агент «опись поверхности Claude-SDK» (результат — раздел 9)
Модель opus, уровень very thorough. Промпт:

> Репозиторий Switchboard, от корня репо (монорепо; Host — `host/`, страница — `web/`, протокол — `protocol/`). Нужна точная опись того, насколько код привязан к Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`), — я проектирую второй движок сессий (другой агент за тем же швом `Sdk` в `host/src/core/kernel.ts`: `query()`, `functions`, `cli`, `bin`) и должен знать всю поверхность, которую движок обязан воспроизвести. Только чтение, ничего не менять. Тесты (`*.test.ts`, `host/test/`) не считать, только продуктовый код. Уровень very thorough.
> Шесть списков, у каждой строки файл:строка и фраза «зачем»: (1) методы query() которые зовёт код (все `s.sdk("имя")`, `sdk(view,"имя")`, `run.q.<метод>`, таблица `SDK[...]`, `SESSION_FNS`, `k.sdk.functions.<имя>`; кто зовёт и какой запрос флота обслуживает); (2) опции query() от ядра и модулей (env/mcpServers особенно `createSdkMcpServer`/type"sdk"/settings/append/plugins/hooks какое событие что делает что возвращает/canUseTool/onElicitation/model/effort); (3) сообщения SDK которые читает Host (`Session.message` и `on.event` каждого модуля — type/subtype, поля, что делает); (4) сообщения SDK которые рисует страница (`web/src/` особенно chat/fold/лента — типы, блоки content, имена инструментов Claude Code; как сводит историю с живым по uuid и что если uuid разные); (5) прокси и аккаунты (как процесс попадает на прокси, как узнаёт сессию, где выбор аккаунта и подстановка токена, виды ключей `protocol` все значения и что определяют, лимиты Claude из заголовков, keys.value с until); (6) держатели процессов (holders.ts+keeper/hold.go — что отдаёт ядру, привязан ли к claude). В конце — раздел «привязки без прямого аналога у чужого агента».

### 10.2 web-fetch — документация Antigravity (факты в разделах 1, 3.8)
Страницы: `https://antigravity.google/docs/cli/headless/`, `/docs/cli/acp/`, `/docs/sdk/overview/`, `/docs/overview/`, `https://pypi.org/project/google-antigravity/`, `/docs/plans/`. Вопросы: языки SDK и статус; как SDK запускает агента и аутентифицируется (подписка vs API-ключ/Vertex); поверхность SDK; NDJSON-события headless `--output-format stream-json` и форма входа `--input-format stream-json`; методы ACP, `--login`, `--process-per-session`; где хранится вход на Linux (keyring vs файл); показываются ли лимиты через CLI/SDK/ACP.

### 10.3 Опыты agy (скрипты удалены при уборке — раздел 8; воссоздать при нужде)
Клиент ACP (stdio JSON-RPC): `initialize`→`session/new {cwd,mcpServers}`→`session/prompt {sessionId,prompt:[{type:"text",text}]}`; читать `session/update` и ответы. Прокси: `agy acp --cloud_code_endpoint http://127.0.0.1:<порт> --disable-telemetry`, локальный HTTP перенаправляет на `daily-cloudcode-pa.googleapis.com`, подменяя `Authorization` (и при проверке — `project` в теле). Заглушка входа в WSL: пустой HOME, env без D-Bus, файл `~/.gemini/antigravity-cli/antigravity-oauth-token` формы `{token:{access_token,token_type,expiry,expires_in},auth_method:"consumer",id_token_email}` БЕЗ refresh_token. Лимиты: `agy -p /usage --output-format json` (из PowerShell). Выключить самообновление: `AGY_CLI_DISABLE_AUTO_UPDATE=1`.
