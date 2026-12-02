# request-keys-gemini

## Флоу
Стимул: запросы службе ключей о ключе вида `gemini`: `keys.set`, `keys.value`, `keys.limits`, `keys.models`
Вход: `services/src/modules/keys/keys.ts:236` (`keys.set`), `services/src/modules/keys/keys.ts:346` (`keys.value`), `services/src/modules/keys/keys.ts:325` (`keys.limits`), `services/src/modules/keys/keys.ts:363` (`keys.models`)
Суть: служба ключей хранит вход аккаунта Antigravity, меняет его у Google на токен доступа со сроком, хранит окна и отдаёт каталог.

Четыре запроса — одна страница: владелец один, состояние одно (запись ключа); в карте покрытия каждый вход назван отдельно.

## Сценарии

### запись входа с обменом · HAPPY
- Условия: ключа нет; Google принимает refresh-токен
- Шаги: 1. `keys.set {name, protocol: "gemini", value: ‹refresh-токен›}`
- Ожидаем: один обмен у Google; ключ в `keys.list` с видом gemini и каналами `gemini` и `3p` «по счёту»; значения в ответе нет; машинам — кадр `changed` — источник: чьё: код — так записывается вход ChatGPT (`services/src/modules/keys/keys.ts:246`)
- Подделки: сервер входа Google — граница; в коробке — двойник Antigravity меняет вход без аккаунтов Google
- Код: `services/src/modules/keys/keys.ts:246`, `services/src/modules/keys/keys.ts:67`
- Тест: ставит шаг «тесты» · тест служб · эталон 22; вживую — обмен у Google на единственном аккаунте Antigravity (шов)

### токен до срока · HAPPY
- Условия: ключ записан, до конца токена больше 5 минут
- Шаги: 1. `keys.value` дважды
- Ожидаем: тот же токен и `until` = срок − 5 минут; обменов 0 — источник: факт: токен живёт 60 минут (опыт 2 дек.)
- Подделки: сервер входа Google; часы
- Код: `services/src/modules/keys/keys.ts:346`
- Тест: ставит шаг «тесты» · тест служб · эталон 22

### токен после срока · HAPPY
- Условия: до конца токена меньше 5 минут
- Шаги: 1. `keys.value`
- Ожидаем: один обмен; новый токен и новый `until`; запись ключа обновлена — источник: чьё: код (`services/src/modules/keys/keys.ts:353`)
- Подделки: сервер входа Google; часы
- Код: `services/src/modules/keys/keys.ts:353`
- Тест: ставит шаг «тесты» · тест служб · эталон 22

### окна аккаунта любого вида · HAPPY
- Условия: ключ gemini записан
- Шаги: 1. `keys.limits {name, limits: [gemini-5h…]}` от машины 2. `keys.list`
- Ожидаем: окна в строке ключа; строка истории `account.limits` на каждое изменившееся число — источник: чьё: код — так устроены окна Claude (`services/src/modules/keys/keys.ts:331`)
- Подделки: нет
- Код: `services/src/modules/keys/keys.ts:325`, `services/src/modules/keys/keys.ts:338`
- Тест: ставит шаг «тесты» · тест служб

### каталог Antigravity · HAPPY
- Условия: один годный аккаунт Antigravity
- Шаги: 1. `keys.models {name: "gemini"}`
- Ожидаем: модели агента с именем, семейством и окном; запрос к Google — токеном этого аккаунта — источник: чьё: код — каталог Claude берётся токеном аккаунта (`services/src/modules/keys/keys.ts:380`); НЕ ДОКАЗАНО: каталог из служб — снимает шаг 1 дизайна на единственном аккаунте; см. «Нерешённое» плана
- Подделки: Antigravity — граница
- Код: `services/src/modules/keys/keys.ts:363`
- Тест: ставит шаг «тесты» · тест служб; вживую — каталог единственного аккаунта (шов)

### Google не принял вход · NEGATIVE
- Ветка: `services/src/modules/keys/keys.ts:85` — обмен ответил отказом
- Условия: Google отвечает `invalid_grant` — при записи и при `keys.value`
- Шаги: 1. `keys.set` 2. `keys.value` у записанного ключа
- Ожидаем: отказ `bad_token` со словами Google; при записи ключ не записан; при чтении записи прежние — источник: чьё: код — отказ ChatGPT (`services/src/modules/keys/keys.ts:67`)
- Подделки: сервер входа Google
- Код: `services/src/modules/keys/keys.ts:67`
- Тест: ставит шаг «тесты» · тест служб · эталон 22

### сервер входа не ответил · NEGATIVE
- Ветка: `services/src/modules/keys/keys.ts:78` — 5xx или 429 (сеть — `services/src/modules/keys/keys.ts:74`)
- Условия: Google отвечает 503
- Шаги: 1. `keys.value` после срока
- Ожидаем: отказ `upstream` словами; записи прежние — источник: чьё: код
- Подделки: сервер входа Google
- Код: `services/src/modules/keys/keys.ts:67`
- Тест: ставит шаг «тесты» · тест служб

### имя gemini занято · NEGATIVE
- Ветка: `services/src/modules/keys/keys.ts:238` — зарезервированное имя
- Условия: `keys.set {name: "gemini", …}`
- Шаги: 1. запрос
- Ожидаем: отказ словами; ключ не записан — источник: чьё: код — имя `claude` зарезервировано так же
- Подделки: нет
- Код: `services/src/modules/keys/keys.ts:238`
- Тест: ставит шаг «тесты» · тест служб

### каталог без аккаунтов · NEGATIVE
- Ветка: `services/src/modules/keys/keys.ts:374` — годного аккаунта вида нет
- Условия: ключей gemini нет
- Шаги: 1. `keys.models {name: "gemini"}`
- Ожидаем: отказ `no_account` словами — источник: чьё: код
- Подделки: нет
- Код: `services/src/modules/keys/keys.ts:374`
- Тест: ставит шаг «тесты» · тест служб

### режим канала и «все сюда» у аккаунта Antigravity · HAPPY · расширение
- Условия: ключ gemini записан, оба канала «по счёту»
- Шаги: 1. `keys.set {name, protocol: "gemini", channels: {"3p": {mode: "off"}}}` без значения 2. `keys.set {name, protocol: "gemini", channels: {gemini: {pull: true}}}`
- Ожидаем: обменов у Google 0; в `keys.list` канал `3p` выключен, канал `gemini` — прежний режим и час нажатия; строки истории `account.use` — «выключен» и «все сюда» с тем, кто нажал; машинам — кадр `changed` на каждую запись — источник: решение дизайна («Вид ключа gemini»: «Режимы каналов те же: выключен, по счёту, первым; «все сюда» — тоже», пример `channels: {"3p": {mode: "off"}}`); чьё: код — так у аккаунта Claude (`services/src/modules/keys/keys.ts:251`)
- Подделки: сервер входа Google
- Код: `services/src/modules/keys/keys.ts:251`, `services/src/modules/keys/keys.ts:267`, `services/src/modules/keys/keys.ts:279`
- Тест: ставит шаг «тесты» · тест служб; у Claude то же держит `services/src/modules/wave.test.ts` · ««все сюда»: у канала записан час нажатия, режим прежний; строка истории «все сюда»; машинам ушло «ключи изменились»»

### окно открылось раньше часа · HAPPY · расширение
- Условия: окно `gemini-5h` аккаунта записано закрытым с часом сброса через три часа
- Шаги: 1. машина сообщает `keys.limits` с этим окном, потрачено 0,1 2. машина сообщает обычную смену числа другого окна
- Ожидаем: на шаг 1 машинам — кадр `changed`; на шаг 2 кадра нет — источник: чьё: код — «закрытое окно открылось раньше своего часа — машины перечитывают аккаунты» (`services/src/modules/keys/keys.ts:335`)
- Подделки: нет
- Код: `services/src/modules/keys/keys.ts:335`
- Тест: ставит шаг «тесты» · тест служб; у Claude то же держит `services/src/modules/wave.test.ts` · «закрытое окно открылось раньше своего часа — машинам уходит «ключи изменились»; …»

### старое сообщение окон свежего не затирает · HAPPY · расширение
- Условия: окно `gemini-weekly` записано по сообщению одной машины со временем t2
- Шаги: 1. другая машина сообщает то же окно со временем t1 раньше t2
- Ожидаем: в `keys.list` — числа от t2; строки истории `account.limits` нет — источник: чьё: код — «по окну остаётся последнее по времени» (`services/src/modules/keys/keys.ts:332`)
- Подделки: нет
- Код: `services/src/modules/keys/keys.ts:332`, `services/src/modules/keys/keys.ts:338`
- Тест: ставит шаг «тесты» · тест служб; у Claude то же держит `services/src/modules/wave.test.ts` · «машина сообщила окна аккаунта — список ключей отдаёт их; более старое сообщение свежего не затирает; …»

### вход отклонён · NEGATIVE · расширение
- Ветка: `services/src/entrance.ts:78` — ввод не по схеме; `services/src/entrance.ts:35` — `keys.set` не от админа; `services/src/entrance.ts:36` — `keys.value` и `keys.limits` не от машины; `services/src/modules/keys/keys.ts:242` — первая запись без значения; `services/src/modules/keys/keys.ts:349` — `keys.value` неизвестного ключа; `services/src/modules/keys/keys.ts:328` — `keys.limits` неизвестного аккаунта
- Условия: по запросу на каждую ветку
- Шаги: 1. запросы
- Ожидаем: отказ словом (`bad_input`, `forbidden`, `not_found`) с причиной; записи ключей и окон прежние; кадра `changed` нет — источник: устав — «система ловит»: отказывает словом; чьё: код
- Подделки: нет
- Код: `services/src/entrance.ts:34`, `services/src/modules/keys/keys.ts:242`, `services/src/modules/keys/keys.ts:349`, `services/src/modules/keys/keys.ts:328`
- Тест: ставит шаг «тесты» · тест служб

### каталог: токен первого аккаунта не принят · NEGATIVE · расширение
- Ветка: `services/src/modules/keys/keys.ts:384` — провайдер ответил на каталог 401 или 403
- Условия: два годных аккаунта Antigravity; токен первого Antigravity не принимает
- Шаги: 1. `keys.models {name: "gemini"}`
- Ожидаем: каталог спрошен токеном второго и отдан — источник: устав — «отказ … по негодному токену аккаунта — тот же вызов уходит на следующий аккаунт»; решение дизайна («Токен, окна, каталог»: «Каталог — у Antigravity токеном первого годного аккаунта»); чьё: код — так у каталога Claude (`services/src/modules/keys/keys.ts:383`)
- Подделки: Antigravity — граница; в коробке — двойник Antigravity (второго аккаунта нет — вживую не ставится)
- Код: `services/src/modules/keys/keys.ts:379`, `services/src/modules/keys/keys.ts:384`
- Тест: ставит шаг «тесты» · тест служб

### каталог не ответил · NEGATIVE · расширение
- Ветка: `services/src/modules/keys/keys.ts:386` — отказ провайдера не по токену или сеть
- Условия: Antigravity отвечает на каталог 500
- Шаги: 1. `keys.models {name: "gemini"}`
- Ожидаем: отказ `catalog_failed` со словами провайдера; следующим аккаунтом каталог не спрашивается — источник: устав — «система ловит»: отказ словом; чьё: код (`services/src/modules/keys/keys.ts:384`)
- Подделки: Antigravity — граница
- Код: `services/src/modules/keys/keys.ts:386`
- Тест: ставит шаг «тесты» · тест служб

### каталог: все аккаунты выключены · NEGATIVE · расширение
- Ветка: `services/src/modules/keys/keys.ts:377` — у всех аккаунтов вида оба канала выключены
- Условия: аккаунт Antigravity с выключенными каналами `gemini` и `3p`
- Шаги: 1. `keys.models {name: "gemini"}`
- Ожидаем: отказ `no_account` словами «все выключены»; к провайдеру запросов 0 — источник: чьё: код — «токеном выключенного аккаунта … не ходит никто» (`services/src/modules/keys/keys.ts:375`)
- Подделки: нет
- Код: `services/src/modules/keys/keys.ts:377`
- Тест: ставит шаг «тесты» · тест служб; у Claude то же держит `services/src/modules/wave.test.ts` · «каталог моделей Claude не спрашивается токеном выключенного аккаунта (оба канала выключены); …»
