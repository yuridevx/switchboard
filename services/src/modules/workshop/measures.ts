// Готовые меры мастерской: запросы к событиям тикетов в истории флота (строки file workshop, msg ticket). Форму события знает
// мастерская — она его пишет, поэтому и запросы лежат у неё и выкладываются с ней; число определения называет меру именем (measure),
// текст книга берёт входом мастерской в момент прохода. Последнее событие тикета несёт его состояние, доску и срочность.
// Параметры: fleet и project даёт книга, остальные — params числа. Первая колонка первой строки — значение.

/** События тикетов проекта: номер, время, вид, состояние после события, доска, срочный ли. */
const EVENTS = `SELECT JSONExtractString(data, 'ticket') AS ticket, at, kind, JSONExtractString(data, 'state') AS state, JSONExtractString(data, 'board') AS board, JSONExtractBool(data, 'urgent') AS urgent
  FROM sb2_log WHERE fleet = {fleet:String} AND file = 'workshop' AND msg = 'ticket' AND JSONExtractString(data, 'project') = {project:String}`;
/** Тикеты сейчас: что сказало последнее событие каждого. */
const NOW = `SELECT ticket, argMax(state, at) AS last_state, argMax(board, at) AS last_board, argMax(urgent, at) AS last_urgent, max(at) AS moved FROM (${EVENTS}) GROUP BY ticket`;

export const MEASURES: Record<string, string> = {
  // свободные срочные на доске board: сколько их и какие
  "urgent-free": `SELECT count() AS value, groupArray(ticket) AS tickets FROM (${NOW}) WHERE last_state = 'free' AND last_urgent AND last_board = {board:String}`,
  // медиана минут от «свободен» (заведён, отдан, держатель ушёл) до «взят» у тикетов доски board, взятых за последние hours часов;
  // никого не брали — значения нет: «рано»
  "take-time": `SELECT round(quantileExact(0.5)(dateDiff('second', freed, took) / 60), 1) AS value, count() AS takes FROM (
    SELECT took, arrayMax(arrayFilter(f -> f <= took, frees)) AS freed, arrayExists(f -> f <= took, frees) AS known
    FROM (SELECT groupArrayIf(at, kind = 'take') AS takes, groupArrayIf(at, kind IN ('post', 'give', 'gone')) AS frees, argMax(board, at) AS last_board FROM (${EVENTS}) GROUP BY ticket)
    ARRAY JOIN takes AS took WHERE last_board = {board:String}
  ) WHERE known AND took > now() - INTERVAL {hours:UInt32} HOUR`,
  // взятое на доске board без новой строки дольше minutes минут: сколько таких тикетов и какие
  "stale-taken": `SELECT count() AS value, groupArray(ticket) AS tickets FROM (${NOW}) WHERE last_state = 'taken' AND last_board = {board:String} AND moved < now() - INTERVAL {minutes:UInt32} MINUTE`,
};
