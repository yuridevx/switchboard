// Готовые меры мастерской: запросы к событиям тикетов и побудкам в истории флота (строки file workshop, msg ticket и wake). Форму события знает
// мастерская — она его пишет, поэтому и запросы лежат у неё и выкладываются с ней; число определения называет меру именем (measure),
// текст книга берёт входом мастерской в момент прохода. Последнее событие тикета несёт его состояние, доску и срочность.
// Параметры: fleet, project и workers (позывные работников ролей из определения, взятые в момент прохода) даёт книга, остальные — params
// числа. Первая колонка первой строки — значение.

/** События тикетов проекта: номер, время, вид, состояние после события, доска, срочный ли, waits — сколько у тикета открытых ожиданий после события. */
const EVENTS = `SELECT JSONExtractString(data, 'ticket') AS ticket, at, kind, JSONExtractString(data, 'state') AS state, JSONExtractString(data, 'board') AS board, JSONExtractBool(data, 'urgent') AS urgent, JSONExtractUInt(data, 'waits') AS waits
  FROM sb2_log WHERE fleet = {fleet:String} AND file = 'workshop' AND msg = 'ticket' AND JSONExtractString(data, 'project') = {project:String}`;
/** Сколько у тикета открытых ожиданий сейчас — по его последнему событию. Признак «ждёт» один на все меры: больше нуля — тикет ждёт
 *  запроса, меры, срока или другого тикета; такой не «можно брать» и не «стоит». */
const LAST_WAITS = "argMax(waits, at)";
/** Тикеты сейчас: что сказало последнее событие каждого. */
const NOW = `SELECT ticket, argMax(state, at) AS last_state, argMax(board, at) AS last_board, argMax(urgent, at) AS last_urgent, ${LAST_WAITS} AS last_waits, max(at) AS moved FROM (${EVENTS}) GROUP BY ticket`;

/** Строки истории флота о проекте с именем msg: время, вид и данные строки целиком. */
const LINES = (msg: string) => `SELECT at, kind, data FROM sb2_log WHERE fleet = {fleet:String} AND file = 'workshop' AND msg = '${msg}' AND JSONExtractString(data, 'project') = {project:String}`;
/** Чем принято «сделано»: путь называет строка закрытия (way). События прежних сборок его не несут — у них путь по началу факта. Нет ни
 *  того ни другого — none: машиной не принято. */
const WAY = `if(said <> '', said, multiIf(startsWith(fact, 'запрос '), 'pr', startsWith(fact, 'тикеты из ссылок'), 'tickets', startsWith(fact, 'число в цели'), 'number', startsWith(fact, 'проверка '), 'check', startsWith(fact, 'подтвердил человек'), 'human', 'none'))`;

/** Правки за последние hours часов по слову меры: held — «держит»: закрытия проходом проверки с расписанием (событие закрытия называет
 *  проверку — check); failed — «не держит»: круги (событие round того же прохода). «Сделано» держателя через проверку без расписания —
 *  не мера дела и в счёт не идёт. Условие записано здесь одно: доля и оба счёта берут его отсюда. */
const FIXES = `SELECT countIf(kind = 'close' AND JSONExtractString(data, 'outcome') = 'done' AND JSONExtractString(data, 'check') <> '') AS held, countIf(kind = 'round') AS failed
  FROM (${LINES("ticket")}) WHERE at > now() - INTERVAL {hours:UInt32} HOUR`;

/** Строки журнала Host о сессиях флота с именем msg: позывной, время, данные. */
const HOST = (msg: string) => `SELECT session, at, kind, data FROM sb2_log WHERE fleet = {fleet:String} AND part = 'host' AND msg = '${msg}'`;

export const MEASURES: Record<string, string> = {
  // сессии проекта вне ролей, которые стоят дольше hours часов: ход кончен (последняя запись разговора — конец хода), фоновых работ нет
  // (последняя строка журнала Host о её работах — не «начались»), взятых тикетов нет, сессия не убрана; human — yes: только те, с кем работает человек (отметка записи сессии стоит), no — только без него. Одна мера —
  // два числа проекта: «стоят без дела» и «с человеком, молчит». Рядом — позывные. Убирает такую сессию роль, не система
  "idle-sessions": `SELECT count() AS value, groupArray(session) AS sessions FROM (
    SELECT session, max(at) AS last, argMax(kind, (at, seq)) AS last_kind, argMaxIf(project, (at, seq), kind = 'out') AS last_project
    FROM sb2_talk WHERE fleet = {fleet:String} AND kind IN ('in', 'out', 'tool', 'end') GROUP BY session
  ) AS t
  LEFT JOIN (SELECT session, max(at) AS gone FROM (${HOST("remove")}) GROUP BY session) AS r USING (session)
  LEFT JOIN (SELECT session, max(at) AS marked, NOT has(argMax(JSONExtract(data, 'dropped', 'Array(String)'), at), 'human') AS stands
    FROM (${HOST("update")}) WHERE has(JSONExtract(data, 'keys', 'Array(String)'), 'human') GROUP BY session) AS h USING (session)
  LEFT JOIN (SELECT session, argMax(kind, at) = 'began' AS busy FROM (${HOST("tasks")}) GROUP BY session) AS b USING (session)
  WHERE last_project = {project:String} AND last_kind = 'end' AND NOT busy AND last < now() - INTERVAL {hours:UInt32} HOUR AND gone < last
    AND NOT has({workers:Array(String)}, session)
    AND session NOT IN (SELECT argMaxIf(JSONExtractString(data, 'by'), at, kind = 'take') FROM (${LINES("ticket")}) GROUP BY JSONExtractString(data, 'ticket') HAVING argMax(JSONExtractString(data, 'state'), at) = 'taken')
    AND (stands AND marked > gone) = ({human:String} = 'yes')`,
  // свободные срочные на доске board: сколько их и какие
  "urgent-free": `SELECT count() AS value, groupArray(ticket) AS tickets FROM (${NOW}) WHERE last_state = 'free' AND last_urgent AND last_board = {board:String}`,
  // медиана минут от «свободен» (заведён, отдан, держатель ушёл) до «взят» у тикетов доски board, взятых за последние hours часов;
  // никого не брали — значения нет: «рано»
  "take-time": `SELECT round(quantileExact(0.5)(dateDiff('second', freed, took) / 60), 1) AS value, count() AS takes FROM (
    SELECT took, arrayMax(arrayFilter(f -> f <= took, frees)) AS freed, arrayExists(f -> f <= took, frees) AS known
    FROM (SELECT groupArrayIf(at, kind = 'take') AS takes, groupArrayIf(at, kind IN ('post', 'give', 'gone')) AS frees, argMax(board, at) AS last_board FROM (${EVENTS}) GROUP BY ticket)
    ARRAY JOIN takes AS took WHERE last_board = {board:String}
  ) WHERE known AND took > now() - INTERVAL {hours:UInt32} HOUR`,
  // взятое на доске board без новой строки дольше minutes минут и без открытых ожиданий: сколько таких тикетов и какие. Взятый тикет,
  // который ждёт запроса, меры или срока, не стоит — он не в счёт
  "stale-taken": `SELECT count() AS value, groupArray(ticket) AS tickets FROM (${NOW}) WHERE last_state = 'taken' AND last_waits = 0 AND last_board = {board:String} AND moved < now() - INTERVAL {minutes:UInt32} MINUTE`,
  // открытые тикеты доски board, которые чего-то ждут — запроса, меры, срока или другого тикета, взяты они или нет: стопка «ждёт»: сколько их
  // и какие. Никто не ждёт — 0
  waiting: `SELECT count() AS value, groupArray(ticket) AS tickets FROM (${NOW}) WHERE last_state <> 'closed' AND last_waits > 0 AND last_board = {board:String}`,
  // доля «сделано» за последние hours часов, принятых фактом машины (слитый запрос, закрытые тикеты из ссылок, число в цели, проверка
  // проекта), а не словом человека или поручившей, в процентах; рядом — счёт по путям. Закрытий «сделано» нет — «рано»
  "fact-done": `SELECT if(count() = 0, NULL, round(100 * countIf(way NOT IN ('human', 'asker', 'none')) / count(), 1)) AS value, count() AS done,
    countIf(way = 'pr') AS by_pr, countIf(way = 'tickets') AS by_tickets, countIf(way = 'number') AS by_number, countIf(way = 'check') AS by_check, countIf(way = 'human') AS by_human, countIf(way = 'asker') AS by_asker, countIf(way = 'none') AS no_fact
    FROM (SELECT ${WAY} AS way FROM (SELECT JSONExtractString(data, 'fact') AS fact, JSONExtractString(data, 'way') AS said FROM (${LINES("ticket")}) WHERE kind = 'close' AND JSONExtractString(data, 'outcome') = 'done' AND at > now() - INTERVAL {hours:UInt32} HOUR))`,
  // доля дублей за последние hours часов, пойманных при постинге (пост по ключу лёг в открытый тикет), среди всех дублей — пойманных
  // и слитых позже руками, в процентах. Ни тех, ни других — «рано»
  "dup-caught": `SELECT if(caught + merged = 0, NULL, round(100 * caught / (caught + merged), 1)) AS value, caught, merged
    FROM (SELECT countIf(kind = 'repeat') AS caught, countIf(kind = 'merge') AS merged FROM (${LINES("ticket")}) WHERE at > now() - INTERVAL {hours:UInt32} HOUR)`,
  // доля побудок работников за последние hours часов, после которых работник до своей следующей побудки (или до этой минуты) не сделал
  // с тикетами ничего, в процентах; рядом — пустые по источникам побудки. Не дошедшие побудки не в счёт; побудок нет — «рано»
  "empty-wakes": `SELECT if(count() = 0, NULL, round(100 * countIf(empty) / count(), 1)) AS value, count() AS wakes, countIf(empty) AS empty_wakes, sumMap(map(kind, toUInt64(empty))) AS empty_by_source
    FROM (
      SELECT kind, NOT arrayExists(a -> a >= woke AND a < if(next = 0, toUnixTimestamp64Milli(now64(3)), next), acts) AS empty
      FROM (SELECT worker, kind, woke, any(woke) OVER (PARTITION BY worker ORDER BY woke ROWS BETWEEN 1 FOLLOWING AND 1 FOLLOWING) AS next
        FROM (SELECT JSONExtractString(data, 'worker') AS worker, kind, toUnixTimestamp64Milli(at) AS woke FROM (${LINES("wake")}) WHERE kind <> 'failed' AND at > now() - INTERVAL {hours:UInt32} HOUR)) AS w
      LEFT JOIN (SELECT JSONExtractString(data, 'by') AS worker, groupArray(toUnixTimestamp64Milli(at)) AS acts FROM (${LINES("ticket")}) WHERE kind NOT IN ('gone', 'fact') AND at > now() - INTERVAL {hours:UInt32} HOUR GROUP BY worker) AS a USING (worker)
    )`,
  // правки за последние hours часов, которые мера назвала «держит», — доля в процентах и оба счёта: условие одно — FIXES. Ни тех, ни других —
  // у доли «рано», у счётов 0
  "fix-held": `SELECT if(held + failed = 0, NULL, round(100 * held / (held + failed), 1)) AS value, held, failed FROM (${FIXES})`,
  "fix-kept": `SELECT held AS value FROM (${FIXES})`,
  "fix-failed": `SELECT failed AS value FROM (${FIXES})`,
  // доля тикетов чисел, закрытых за последние hours часов «ложной тревогой» (число вернулось само, слов роли в тикете нет), среди всех
  // закрытых за срок тикетов чисел, в процентах. Тикет числа — заведённый по ключу number:имя. Закрытий нет — «рано»
  "self-closed": `SELECT if(count() = 0, NULL, round(100 * countIf(outcome = 'false') / count(), 1)) AS value, countIf(outcome = 'false') AS self, count() AS closed
    FROM (SELECT anyIf(JSONExtractString(data, 'key'), kind = 'post') AS key, maxIf(at, kind = 'close') AS closed_at, argMaxIf(JSONExtractString(data, 'outcome'), at, kind = 'close') AS outcome
      FROM (SELECT JSONExtractString(data, 'ticket') AS ticket, at, kind, data FROM (${LINES("ticket")})) GROUP BY ticket)
    WHERE startsWith(key, 'number:') AND closed_at > now() - INTERVAL {hours:UInt32} HOUR`,
  // сколько раз за последние hours часов тикеты отдали на доску. Не отдавали — 0
  given: `SELECT count() AS value FROM (${LINES("ticket")}) WHERE kind = 'give' AND at > now() - INTERVAL {hours:UInt32} HOUR`,
  // сколько часов ждёт самый старый тикет доски board из стопки «можно брать» — свободный без открытых ожиданий: от того, как он стал
  // свободен (заведён, отдан, держатель ушёл), до этой минуты; рядом — его номер. Тикет, который чего-то ждёт, взять нельзя — он не в счёт.
  // Таких нет — 0
  "free-age": `SELECT if(count() = 0, 0, round(max(age) / 3600, 1)) AS value, argMax(ticket, age) AS ticket, count() AS free
    FROM (SELECT ticket, dateDiff('second', maxIf(at, kind IN ('post', 'give', 'gone')), now()) AS age FROM (${EVENTS}) GROUP BY ticket
      HAVING argMax(state, at) = 'free' AND ${LAST_WAITS} = 0 AND argMax(board, at) = {board:String} AND countIf(kind IN ('post', 'give', 'gone')) > 0)`,
};
