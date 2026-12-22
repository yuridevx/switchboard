# История флота: управляемый Postgres вместо ClickHouse — договор

Страница для владельца — `index.html` рядом. Здесь — то, что нужно исполнителю. Замеры — 22 дек. 2026; скрипты опыта — `~/vizmem/kept/history-store`.

Работа: большая — меняет хранилище истории (формат данных, язык запросов). Код — после «делай» владельца.

## Границы (согласовано с соседними дизайнами)

| что | где | хозяин |
|---|---|---|
| записи разговора и журнал флота | база истории (Postgres) | модуль истории служб (`analytics`) |
| вложения записей и длинный хвост вывода | R2 по хэшу, уходят раньше записи — как сейчас | файлы флота |
| память харнеса и папка сессии | снимок точки в R2 | архив; дизайн `ephemeral` |
| вид разговора при смене модели и харнеса | из записей разговора | дизайн `switch` |

- Для `ephemeral`: запись, на которую служба ответила «принято», сразу видна чтению «после места» и отдаётся по порядку мест. Опыт: 30 из 30, дословно; повтор пачки — 0 новых строк.
- Для `switch`: весь разговор разом или отрезком мест. Опыт: 17 000 записей, 34 млн знаков — 1,3–1,8 с; 200 записей «после места» — 26 мс в середине, 119 в худшем. Срока хранения нет.
- Открыто и не чинится этим дизайном: строка длиннее пачки (предел кадра / 8) в историю не уходит, остаётся в файле машины (`host/src/modules/machine/machine.ts`, `nextBatch`).

## Схема

```sql
-- одна база на флот (прод и test — две базы одного проекта Neon, у каждой свой пользователь)
CREATE TABLE talk (
  talk text, seq int, at timestamptz NOT NULL, kind text NOT NULL, session text NOT NULL, machine text NOT NULL,
  project text, harness text, model text, account text,
  t_in int, t_out int, t_cached int, t_written int,      -- счёт вызова: только у записи ответа, которая его несёт
  data json NOT NULL,                                    -- запись дословно: json хранит текст как пришёл, jsonb — нет
  PRIMARY KEY (talk, seq));
CREATE INDEX ON talk (session, at DESC);
CREATE INDEX ON talk (at) INCLUDE (model, machine, session, project, account, t_in, t_out, t_cached, t_written) WHERE t_in IS NOT NULL;
CREATE INDEX ON talk USING gin (terms(said(kind, data)));

CREATE TABLE log (
  machine text, file text, pos bigint, n bigint, at timestamptz NOT NULL, part text, level text, msg text,
  session text, account text, status int, kind text, text text, data json,
  PRIMARY KEY (machine, file, pos, n));
CREATE INDEX ON log (at DESC);
CREATE INDEX ON log (msg text_pattern_ops, at DESC);
CREATE INDEX ON log (session, at DESC) WHERE session IS NOT NULL;
```

- Колонки `text` у `talk` больше нет: это копия слов из `data` (4,1 ГБ из 10,5 ГБ сырья сейчас). Слова записи достаёт `said`, слова поиска строит `terms`.
- Запись — `INSERT … SELECT … FROM json_to_recordset($1) ON CONFLICT DO NOTHING`. `FINAL` и слияние повторов уходят.
- Таблицы заводит выкладка, а не Worker при первом запросе: `ensure` уходит.

```sql
CREATE FUNCTION said(kind text, data json) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN strpos(data::text, '\u0000') > 0 OR strpos(data::text, '\ud') > 0 THEN data::text
    WHEN kind = 'out' THEN (SELECT string_agg(p->>'text', E'\n') FROM pg_catalog.json_array_elements(data->'parts') p WHERE p->>'t' IN ('text','think'))
    ELSE data->>'text' END $$;
CREATE FUNCTION terms(t text) RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT to_tsvector('pg_catalog.russian', left(translate(t, '/._-:;,()[]{}<>=+*&|@#$%^~`"''\?!', '                                 '), 500000)) $$;
```

Две ловушки, найденные опытом:
- Postgres отказывается доставать из json нулевой знак и половину суррогатной пары. Таких записей на рабочем флоте 384 из 2,95 млн; `said` ищет по ним как есть.
- Перехват ошибок в функции (`EXCEPTION`) копит память на каждую строку: на 370 тыс. строк процесс вырос за 1 ГБ и был снят. Поэтому `said` — без перехвата.

## Поиск

Слова запроса — все, в одной записи, любая форма, начало слова: `terms(said(kind,data)) @@ to_tsquery('russian', 'слово:* & …')`. Разговоры — новые первыми, 50. `hit` — последняя запись со словами (сейчас — первая). `think: true` — слов нет в видимом тексте. Строку вокруг найденного строит база (`ts_headline`): страница искала бы дословно и форму слова не нашла.

Почему не поиск по кускам слова (`pg_trgm`): на том же объёме частое слово — 7–36 с, из-за перепроверки длинных записей; по формам слов — до 1,1 с. Место: 1,46 ГБ против 1,74.

## Готовые меры и права

- 13 готовых мер (`services/src/modules/workshop/measures.ts`) переписываются на SQL Postgres. Готово, когда каждая даёт то же значение, что прежняя, на одних данных: 13 из 13.
- Подключение проекта к базе (`ConnectionDef`) получает второй вид — `postgres`, тем же клиентом. Проект видит свои строки истории своим пользователем через представление. Опыт на Neon: своё — читает; общая таблица — отказ; запись — отказ.
- Базы проектов на нашем сервере ClickHouse не переезжают. Подключений к базам сейчас 0 у трёх мастерских, поэтому служебный вход Cloudflare Access из кода служб уходит вместе с историей.

## Копия

- Возврат на любую минуту последних 7 дней — у Neon.
- Раз в неделю CI снимает полную копию (`pg_dump`, сжатие zstd) в R2, держит две последние. Копию никто не читает: это не второе место правды.
- Уйти: копия поднимается в любом Postgres. У PlanetScale тот же HTTP-драйвер — меняется адрес.

## Удаление и правка строки

Одна команда по ключу (разговор, место). Прежнее содержимое ещё до 7 дней живёт в возврате и до двух недель — в копии: у секрета, попавшего в разговор, это не замена смене самого секрета.

## Переезд

1. Полный снимок обеих таблиц прода файлами в R2. Это и первая копия истории, и источник заливки.
2. Залить снимок в новую базу. Ключи те же, повтор заливки безопасен.
3. Переключить службы секретом. Не принято — строки ждут в файлах машин и уходят снова, как сейчас.
4. Долить всё, что ClickHouse принял после снимка.
5. Сверка: по каждому разговору — счёт записей, последнее место, сумма длин; журнал — счёт по машине и дню. Сейчас: 4552 разговора, 2,95 млн записей, 3,76 млн строк.
6. Семь дней прежние таблицы стоят нетронутыми. Удаление — отдельным словом владельца.

Файл разговора прошлого дня машина стирает после ответа службы, поэтому до сверки ClickHouse — единственная копия: шаг 1 идёт первым.

## Что уходит из кода

- `fleetBase`, `accessOf`, `ensure`, определения таблиц ClickHouse, `FINAL`, колонка `text`, выражение `THINK`;
- секреты служб `CH_URL`, `CH_USER`, `CH_PASSWORD`, `CH_ACCESS_ID`, `CH_ACCESS_SECRET` → один `HISTORY_URL`;
- туннель и вход Access к серверу ClickHouse для служб;
- в коробке и CI контейнер ClickHouse → контейнер Postgres (подключения проектов к ClickHouse проверяет один тест книги на подделке).

Клиент `clickhouse.ts` остаётся: он нужен подключениям проектов, принятым владельцем.

## Эталоны

| свойство | чьё |
|---|---|
| повтор пачки разговора и журнала — 0 новых строк | код |
| запись видна чтению «после места» сразу после ответа, дословно и по порядку | дизайны `ephemeral`, `switch` |
| откат и очистка скрывают те же записи, что сейчас | код |
| слово находится в другой форме, по-русски и по-английски; кусок номера `w522` находит `…-w522` | дизайн |
| запись с нулевым знаком и половиной пары принята и находится | факт: 384 записи |
| расход по каждому из семи разрезов равен прежнему | код |
| 13 готовых мер дают прежние значения | код |
| до чужой машины не достаёт ни лента, ни поиск, ни журнал | код |

## Откуда числа

- Сервер ClickHouse 26.10.3.7 на hz-ex44-1: 312 ГиБ на диске, история прода 2,39 ГиБ (0,8 %). Диск один, RAID нет, `system.backups` пуст. Процессор: 27 часов в месяц на всю историю прода.
- Рост за 14 дней: 109 тыс. записей и 0,24 ГБ сырья в сутки; журнал 170 тыс. строк.
- Опыт: 2,95 млн выдуманных записей и 3,76 млн строк журнала, Postgres 18 в контейнере, 0,25 ядра и 1 ГБ — наименьший размер Neon. Компьютер был занят (нагрузка 40–75 на 20 ядрах), поэтому времена — сверху. Поиск по формам слов мерян на десятой части записей, частое слово — 82 тыс. совпадений, как у частых слов рабочего флота (22–119 тыс.).
- Место: 0,97 ГБ на 1 ГБ сырья разговоров, 0,35 ГБ на 1 млн строк журнала, с индексами. Запись даёт 4,3 байта журнала изменений на байт сырья.
- Счёт Neon: место × $0,35 + 0,3 CU × 730 ч × $0,106 + возврат 7 дней. Средний размер 0,3 CU — предположение; пол 0,25 CU даёт $19,35. База не засыпает: запись идёт в 95 % пятиминуток.

Цены (22 дек. 2026): [Neon](https://neon.com/pricing) · [PlanetScale Postgres](https://planetscale.com/docs/postgres/pricing) · [ClickHouse Cloud](https://clickhouse.com/pricing) · [Tinybird](https://www.tinybird.co/pricing) · [MotherDuck](https://motherduck.com/pricing/) · [Turso](https://turso.tech/pricing) · [BigQuery](https://cloud.google.com/bigquery/pricing) · [Athena](https://aws.amazon.com/athena/pricing/) · Cloudflare: [объекты](https://developers.cloudflare.com/durable-objects/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/), [пределы D1](https://developers.cloudflare.com/d1/platform/limits/), [R2](https://developers.cloudflare.com/r2/pricing/), [Basin SQL](https://developers.cloudflare.com/r2-sql/platform/pricing/), [Analytics Engine](https://developers.cloudflare.com/analytics/analytics-engine/limits/). Цена сервера Hetzner EX44 (€47–57) — по обзорам, страницу Hetzner открыть не удалось.
