// Готовые меры мастерской — на настоящем ClickHouse: таблица «строки истории → значение меры». Строки записаны той формой, какой их держит
// история живых мастерских: новая форма строки обязана считаться рядом с прежней, поэтому таблица своих строк не выводит из кода служб.
// Каждый случай — под своим именем флота: чужие строки базы мере не видны, а строки о сессиях мера ищет по всему флоту. Сверяет проверка «книга: мера числа».

const MIN = 60_000, HOUR = 60 * MIN;
/** Строка истории: ago — сколько мс назад. */
const log = (ago, part, file, msg, kind, session, data) => ({ table: "sb2_log", ago, part, file, msg, kind, session, data });
/** Событие тикета мастерской. */
const ev = (ago, kind, ticket, state, more = {}) => log(ago, "services", "workshop", "ticket", kind, "", { ticket, board: "b", state, by: "w@m", ...more });
/** Побудка работника; kind — источник или failed. */
const wake = (ago, kind, worker) => log(ago, "services", "workshop", "wake", kind, worker, { role: "r", worker, source: kind, lines: 1 });
/** Строка журнала Host о сессии. */
const host = (ago, msg, kind, session, data = {}) => log(ago, "host", "host", msg, kind, session, data);
/** Разговор сессии: последняя запись — kind, ago мс назад. */
const talk = (ago, session, kind = "end") => [{ table: "sb2_talk", ago: ago + MIN, session, kind: "out", own: true }, { table: "sb2_talk", ago, session, kind }];
const closed = (ago, ticket, outcome, more = {}) => ev(ago, "close", ticket, "closed", { outcome, ...more });

const PROJECT = "p";
const DAY = { hours: "24" }, B = { board: "b" };
/** Сессия с человеком, перенесённая с машины m на n: прежняя убрана, отметка названа под новым позывным при посадке. */
const MOVED = [...talk(30 * HOUR, "moved@n"), host(40 * HOUR, "update", "", "moved@m", { keys: ["human"] }), host(35 * HOUR, "update", "", "moved@n", { keys: ["human"] }), host(35 * HOUR - MIN, "remove", "", "moved@m")];
/** Сессии вне ролей: стоит, недавняя, с делом, с человеком, работник роли, убранная, с фоновой работой, посреди хода. С поручением: дали (kid),
 *  передали (third), вернулось поручившей (lead), передача не дошла — осталось у прежней (keep); вернувшая своё (done) стоит без дела. */
const SESSIONS = [
  ...talk(30 * HOUR, "idle@m"), ...talk(HOUR, "fresh@m"), ...talk(30 * HOUR, "holder@m"), ...talk(30 * HOUR, "human@m"), ...talk(30 * HOUR, "worker@m"),
  ...talk(30 * HOUR, "gone@m"), ...talk(30 * HOUR, "busy@m"), ...talk(30 * HOUR, "turn@m", "in"),
  ev(31 * HOUR, "take", "t1", "taken", { by: "holder@m" }), host(31 * HOUR, "update", "", "human@m", { keys: ["human"] }),
  host(20 * HOUR, "remove", "", "gone@m"), host(30 * HOUR, "tasks", "began", "busy@m"),
  ...["kid", "third", "lead", "keep", "done"].flatMap((s) => talk(30 * HOUR, s + "@m")),
  ev(33 * HOUR, "post", "t2", "taken", { by: "far@m", to: "kid@m" }), ev(32 * HOUR, "add", "t2", "taken", { by: "far@m" }),
  ev(33 * HOUR, "post", "t3", "taken", { by: "far@m", to: "done@m" }), ev(32 * HOUR, "pass", "t3", "taken", { by: "done@m", to: "third@m" }),
  ev(33 * HOUR, "post", "t4", "taken", { by: "lead@m", to: "done@m" }), ev(32 * HOUR, "back", "t4", "taken", { by: "done@m", to: "lead@m" }),
  ev(33 * HOUR, "post", "t5", "taken", { by: "far@m", to: "keep@m" }), ev(32 * HOUR, "pass", "t5", "taken", { by: "keep@m", to: "lost@m" }), ev(31 * HOUR, "undelivered", "t5", "taken", { by: ".workshop", to: "keep@m" }),
];
/** «Сделано» каждым путём, без факта, «снято» и закрытие старше срока. */
const DONE = [
  ...["запрос team/site#7 слит", "тикеты из ссылок закрыты: p-w1 — сделано", "число в цели: Смертей — 5 при цели ≤ 7", "проверка «Сведено» прошла", "подтвердил человек ~a@b.c", ""].map((fact, i) => closed((i + 1) * MIN, "t" + i, "done", fact ? { fact } : {})),
  closed(MIN, "t8", "dropped"), closed(30 * HOUR, "t9", "done", { fact: "запрос team/site#1 слит" }),
];
/** Правки: три «держит» (закрыла проверка по расписанию), круг, «сделано» держателя без неё. */
const FIXES = [1, 2, 3].map((n) => closed(n * MIN, "t" + n, "done", { check: "land", fact: "проверка «Сведено» прошла" })).concat(ev(5 * MIN, "round", "t4", "taken", { check: "land", round: 1 }), closed(MIN, "t5", "done", { fact: "проверка «Сведено» прошла" }));

/** Случай: мера, её параметры, строки истории и значение; null — «рано». */
export const CASES = [
  ["idle-sessions", { hours: "24", human: "no", workers: "['worker@m']" }, SESSIONS, 2],
  ["idle-sessions", { hours: "24", human: "yes", workers: "['worker@m']" }, SESSIONS, 1],
  // корневая проекта не в счёте, с человеком она или нет
  ["idle-sessions", { hours: "24", human: "no", workers: "['worker@m']", root: "idle@m" }, SESSIONS, 1],
  ["idle-sessions", { hours: "24", human: "yes", workers: "['worker@m']", root: "human@m" }, SESSIONS, 0],
  ["idle-sessions", { hours: "24", human: "yes", workers: "[]" }, MOVED, 1],
  ["idle-sessions", { hours: "24", human: "no", workers: "[]" }, MOVED, 0],
  ["urgent-free", B, [
    ev(9 * MIN, "post", "t1", "free", { urgent: true }), ev(9 * MIN, "post", "t2", "free"), ev(9 * MIN, "post", "t3", "free", { urgent: true, board: "other" }),
    ev(9 * MIN, "post", "t4", "free", { urgent: true }), ev(8 * MIN, "take", "t4", "taken", { urgent: true }), ev(9 * MIN, "post", "t5", "free", { urgent: true }), ev(8 * MIN, "urgent", "t5", "free"),
  ], 1],
  ["urgent-free", B, [], 0],
  // от «свободен» до «взят»: 20, 10, после «отдал» — 25 и 40 минут
  ["take-time", { ...B, ...DAY }, [
    ev(100 * MIN, "post", "t1", "free"), ev(80 * MIN, "take", "t1", "taken"), ev(60 * MIN, "post", "t2", "free"), ev(50 * MIN, "take", "t2", "taken"),
    ev(40 * MIN, "give", "t2", "free"), ev(15 * MIN, "take", "t2", "taken"), ev(50 * MIN, "post", "t3", "free"), ev(10 * MIN, "take", "t3", "taken"),
  ], 25],
  ["take-time", { ...B, ...DAY }, [ev(HOUR, "post", "t1", "free")], null],
  // ждут двое, взятый и свободный: третий дождался, четвёртый закрыт, пятый на другой доске, шестой не ждал
  ["waiting", B, [
    ev(9 * MIN, "take", "t1", "taken", { waits: 2 }), ev(9 * MIN, "post", "t2", "free", { waits: 1 }), ev(9 * MIN, "take", "t3", "taken", { waits: 1 }), ev(8 * MIN, "fact", "t3", "taken"),
    ev(9 * MIN, "post", "t4", "free", { waits: 1 }), closed(8 * MIN, "t4", "dropped"), ev(9 * MIN, "post", "t5", "free", { waits: 1, board: "other" }), ev(9 * MIN, "post", "t6", "free"),
  ], 2],
  ["waiting", B, [], 0],
  // четыре пути машины из шести «сделано»
  ["fact-done", DAY, DONE, 66.7],
  // путь назван полем: слова факта значения не имеют
  ["fact-done", DAY, ["pr", "tickets", "number", "check", "human", "owner"].map((way, i) => closed(MIN, "t" + i, "done", { fact: "иначе сказано", way })), 66.7],
  ["fact-done", DAY, [closed(MIN, "t1", "dropped")], null],
  ["dup-caught", DAY, [ev(3 * MIN, "repeat", "t1", "free"), ev(2 * MIN, "repeat", "t1", "free"), ev(MIN, "repeat", "t1", "free"), ev(MIN, "merge", "t2", "closed")], 75],
  ["dup-caught", DAY, [ev(MIN, "post", "t1", "free")], null],
  // после первой побудки работник действовал, после двух других — нет: событие запроса и «держатель ушёл» — не его действия; не дошедшая не в счёт
  ["empty-wakes", DAY, [
    wake(100 * MIN, "tick", "w@m"), ev(90 * MIN, "add", "t1", "taken"), wake(80 * MIN, "knock", "w@m"), ev(70 * MIN, "fact", "t1", "taken"), wake(30 * MIN, "failed", "w@m"),
    wake(10 * MIN, "tick", "w@m"), ev(5 * MIN, "gone", "t1", "free"),
  ], 66.7],
  ["empty-wakes", DAY, [], null],
  ["fix-held", DAY, FIXES, 75],
  ["fix-held", DAY, [], null],
  ["fix-kept", DAY, FIXES, 3],
  ["fix-failed", DAY, FIXES, 1],
  // тикеты чисел: один вернулся сам, другой доделан; тикет другого ключа не в счёт
  ["self-closed", DAY, [
    ...["number:a", "number:b", "docs/a"].map((key, i) => ev(HOUR, "post", "t" + i, "free", { key })), closed(MIN, "t0", "false"), closed(MIN, "t1", "done"), closed(MIN, "t2", "false"),
  ], 50],
  ["self-closed", DAY, [], null],
  ["given", DAY, [ev(MIN, "give", "t1", "free"), ev(2 * MIN, "give", "t2", "free"), ev(30 * HOUR, "give", "t3", "free")], 2],
  ["given", DAY, [], 0],
];

/** Чего не сошлось: строки случаев кладутся в базу base под своими именами флота, каждая мера спрашивается своим текстом. measures — тексты по имени.
 *  Мера без случая — тоже расхождение. */
export async function mismatches(base, fleet, measures) {
  const ask = async (query, params = {}, body) => {
    const url = new URL(base.origin);
    for (const [k, v] of Object.entries({ readonly: body ? "0" : "1", final: "1", default_format: "JSONCompact", ...(body ? { query } : {}), ...params })) url.searchParams.set(k, v);
    const r = await fetch(url, { method: "POST", headers: { authorization: "Basic " + btoa(`${decodeURIComponent(base.username) || "default"}:${decodeURIComponent(base.password)}`) }, body: body ?? query, signal: AbortSignal.timeout(30_000) });
    const text = await r.text();
    if (!r.ok) throw new Error(`ClickHouse ${r.status}: ${text.slice(0, 300)}`);
    return text;
  };
  const now = Date.now(), rows = { sb2_log: [], sb2_talk: [] };
  CASES.forEach(([, , events], c) => events.forEach((e, n) => {
    const at = (now - e.ago) / 1000;
    if (e.table === "sb2_log") rows.sb2_log.push({ fleet: `${fleet}-${c}`, machine: "m", file: e.file, pos: 0, n, at, part: e.part, level: "info", msg: e.msg, session: e.session, account: "", status: 0, kind: e.kind, text: "", data: JSON.stringify(e.part === "services" ? { project: PROJECT, ...e.data } : e.data) });
    else rows.sb2_talk.push({ fleet: `${fleet}-${c}`, talk: e.session, seq: n, at, kind: e.kind, session: e.session, machine: "m", project: e.own ? PROJECT : "", harness: "", model: "", account: "", text: "", data: "{}" });
  }));
  for (const [table, list] of Object.entries(rows)) await ask(`INSERT INTO ${table} FORMAT JSONEachRow`, {}, list.map((r) => JSON.stringify(r)).join("\n"));
  const bad = Object.keys(measures).filter((name) => !CASES.some(([m]) => m === name)).map((name) => `${name}: случая нет`);
  for (const [c, [name, params, , want]] of CASES.entries()) {
    const all = { fleet: `${fleet}-${c}`, project: PROJECT, workers: "[]", root: "", ...params };
    const got = JSON.parse(await ask(measures[name], Object.fromEntries(Object.entries(all).map(([k, v]) => ["param_" + k, v])))).data[0]?.[0] ?? null;
    if ((got === null ? null : Number(got)) !== want) bad.push(`${name} (случай ${c + 1}): ${got}, ждали ${want}`);
  }
  return bad;
}
