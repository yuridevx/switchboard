# request-analytics-query

## Флоу
Стимул: запрос `analytics.query` (экран «Расход», инструмент MCP `analytics_query`)
Вход: `services/src/modules/analytics/analytics.ts:147`
Суть: расход флота считается прямо из записей ответа модели в истории.

## Сценарии

### расход из записей · HAPPY
- Условия: три записи `out` с токенами вызова (вход, выход, из кэша, в кэш), моделью, аккаунтом и проектом; две — claude, одна — agy
- Шаги: 1. `analytics.query {by: "model"}` 2. `{by: "account"}` 3. `{by: "project"}`
- Ожидаем: строки расхода по моделям, аккаунтам и проектам с суммами этих трёх записей; очереди разбора и отдельной таблицы вызовов нет — источник: чьё: код — расход по вызовам разговора (`services/src/modules/analytics/analytics.ts:147`); слово пользователя 15 нояб. — наблюдаемость первой
- Подделки: нет (ClickHouse — контейнер)
- Код: `services/src/modules/analytics/analytics.ts:147`
- Тест: ставит шаг «тесты» · тест служб · эталон 23

### скрытые откатом записи в расходе остаются · HAPPY
- Условия: записи `out` на местах 6…9 скрыты отметкой отката
- Шаги: 1. `analytics.query {by: "session"}`
- Ожидаем: токены записей 6…9 в сумме есть — источник: факт: вызовы модели были сделаны и оплачены лимитом; решение дизайна (правка слепого архитектора)
- Подделки: нет
- Код: `services/src/modules/analytics/analytics.ts:147`
- Тест: ставит шаг «тесты» · тест служб

### ClickHouse недоступен · NEGATIVE
- Ветка: `services/src/modules/analytics/analytics.ts:161`
- Условия: ClickHouse не отвечает
- Шаги: 1. `analytics.query`
- Ожидаем: отказ `analytics_unavailable` словами — источник: чьё: код
- Подделки: нет
- Код: `services/src/modules/analytics/analytics.ts:161`
- Тест: ставит шаг «тесты» · тест служб

### модель без цены — строка без стоимости · HAPPY · расширение
- Условия: записи `out` модели Claude, у которой есть цена в таблице цен флота, и модели Gemini, у которой цены нет
- Шаги: 1. `analytics.query {by: "model"}` 2. `{by: "day"}`
- Ожидаем: у строки модели Claude — токены и стоимость; у строки модели Gemini — токены без стоимости; в строке дня стоимость — только от модели с ценой, токены — от обеих — источник: чьё: код — «стоимость — только по моделям с известной ценой» (`services/src/modules/analytics/analytics.ts:173`)
- Подделки: нет (ClickHouse — контейнер)
- Код: `services/src/modules/analytics/analytics.ts:169`, `services/src/modules/analytics/analytics.ts:174`
- Тест: ставит шаг «тесты» · тест служб

### расход — только по машинам человека · HAPPY · расширение
- Условия: записи `out` на машине человека и на машине, до которой он не достаёт
- Шаги: 1. `analytics.query {by: "machine"}` без `machine` 2. то же с `machine` — своей машиной
- Ожидаем: на шаг 1 — строки только машин человека; на шаг 2 — только названной машины — источник: чьё: код (`services/src/modules/analytics/analytics.ts:150`)
- Подделки: нет (ClickHouse — контейнер)
- Код: `services/src/modules/analytics/analytics.ts:150`
- Тест: ставит шаг «тесты» · тест служб

### пустая история — пустой отчёт · HAPPY · расширение
- Условия: ClickHouse свежий, записей ещё нет
- Шаги: 1. `analytics.query {by: "day"}`
- Ожидаем: ответ без строк, отказа нет — источник: чьё: код — «чтение заводит таблицу так же, как запись» (`services/src/modules/analytics/analytics.ts:158`)
- Подделки: нет (ClickHouse — контейнер)
- Код: `services/src/modules/analytics/analytics.ts:159`
- Тест: ставит шаг «тесты» · тест служб; нынешнее поведение на таблице вызовов держит `services/src/modules/analytics.test.ts` · «чтение раньше первой записи: отчёт сам заводит таблицу и отвечает пустым; …»

### аналитика не подключена · NEGATIVE · расширение
- Ветка: `services/src/modules/analytics/analytics.ts:148` — адрес ClickHouse не задан
- Условия: у служб нет адреса ClickHouse
- Шаги: 1. `analytics.query`
- Ожидаем: отказ `analytics_unavailable` «аналитика не подключена»; запросов к ClickHouse 0 — источник: устав — «система ловит»: отказ словом; чьё: код
- Подделки: нет
- Код: `services/src/modules/analytics/analytics.ts:148`
- Тест: `services/src/modules/archive.test.ts` · «ClickHouse не подключён: точка сохранена, поиск работает, отчёт отвечает analytics_unavailable»

### вход отклонён · NEGATIVE · расширение
- Ветка: `services/src/entrance.ts:78` — разрез не из списка или нет `since` / `until`; `services/src/modules/analytics/analytics.ts:149` — машина, до которой человек не достаёт
- Условия: `{by: "week", …}`; `{by: "model"}` без дат; `{by: "model", machine: ‹чужая›, …}`
- Шаги: 1. запросы
- Ожидаем: отказ `bad_input` с полем ввода; отказ `forbidden` «до машины … вы не достаёте»; к ClickHouse запросов 0 — источник: чьё: код
- Подделки: нет
- Код: `services/src/entrance.ts:78`, `services/src/modules/analytics/analytics.ts:149`
- Тест: ставит шаг «тесты» · тест служб
