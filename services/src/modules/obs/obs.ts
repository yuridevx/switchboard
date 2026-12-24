// Наблюдение: строка на каждый отказ запросу флота со словом, причиной и временем по частям; ошибки страницы и Host; сводка здоровья;
// оповещение админам о сбоях частей и о множестве отказов из-за сбоя. Об удачном запросе строки нет. Хранится 7 дней: старое убирает минутный срок часов.
import { type AlertPrefs, alertsGet, alertsSet, canReach, errFields, failWord, FAULTS, type HostMetrics, lost, MACHINE_PART_WORD, machineOf, obsHealth, obsMetrics, obsRecent, obsReport, type ObsRow, obsSeries, obsStats, personOf, Refusal, type SessionRow, type Who } from "@sb/protocol";
import { type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { type Op, records } from "../../records.ts";
import { ensure, on } from "../clock/contract.ts";
import { falls, onFall } from "../ledger/contract.ts";
import { sendTo } from "../reach/contract.ts";

const NAME = "obs";
const KEEP_MS = 7 * 24 * 3600 * 1000;
/** Имя строки, которой среди отказов лежит ошибка, пойманная на месте: word — уровень, why — «часть: что случилось». */
const REPORT = "report";
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS refused (trace TEXT, at INTEGER, type TEXT, src TEXT, dst TEXT, word TEXT, why TEXT, ms INTEGER, spans TEXT)",
  "CREATE INDEX IF NOT EXISTS refused_at ON refused (at)",
  "CREATE INDEX IF NOT EXISTS refused_trace ON refused (trace)",
  // только их строки: обычный отказ этот индекс не пишет
  `CREATE INDEX IF NOT EXISTS refused_report ON refused (at) WHERE type = '${REPORT}'`,
  // когда о чём оповещали: одно оповещение на причину за промежуток; строка «said/<причина>» — о причине сказано раз и навсегда
  "CREATE TABLE IF NOT EXISTS alerts (kind TEXT PRIMARY KEY, at INTEGER)",
  // числа Host по минутам: ряд на машину
  "CREATE TABLE IF NOT EXISTS hosts (machine TEXT, at INTEGER, data TEXT NOT NULL, PRIMARY KEY (machine, at))",
  "CREATE INDEX IF NOT EXISTS hosts_at ON hosts (at)",
  // настройка оповещений флота одной записью; в недельную чистку не входит
  "CREATE TABLE IF NOT EXISTS notify (one INTEGER PRIMARY KEY CHECK (one = 1), value TEXT NOT NULL)",
];
/** Всё, что наблюдение хранит неделю: чистит их один минутный срок. */
const KEPT = ["refused", "alerts", "hosts"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

type Stored = { trace: string; at: number; type: string; src: string; dst: string | null; word: string | null; why: string | null; ms: number; spans: string | null };

/* ===== Оповещения =====
   Настройка оповещений флота: off — не оповещать; min — с какого числа сбоев за окно звать; to — кого звать (по умолчанию админы). */

/** Машина без связи дольше этого — оповещение, если настройка не говорит иначе. */
const OFFLINE_MIN = 10;
/** Картину на сбои служба сверяет с этим периодом: срок держат часы флота. */
const WATCH_MS = 60_000;
/** Имя правила часов и его вид. */
const WATCH = "obs.watch";
/** Столько сбоев за окно — оповещение. Замер прода 24 нояб. — 1 дек.: в обычный день отказов 30–300, цикл одной сессии давал 9,8 тыс. в сутки. */
export const MIN = 50;
const WINDOW_MS = 5 * 60_000;
/** Одна причина — одно оповещение за этот промежуток. */
const GAP_MS = 30 * 60_000;

/** Настройка оповещений флота; не задана — пустая: действуют значения службы. */
async function alertPrefs(env: Env, fleet: string): Promise<AlertPrefs> {
  const r = await db(env, fleet).first<{ value: string }>("SELECT value FROM notify WHERE one = 1");
  return r ? (JSON.parse(r.value) as AlertPrefs) : {};
}

/** Строка таблицы оповещений «об этой причине сказано». */
const said = (kind: string) => `said/${kind}`;

/** О чём оповещение: kind — причина. callsign — сбой сессии: уведомление открывает её; giver — кто дал ей задачу: его зовут при любой настройке. */
type Cause = { kind: string; title: string; text: string; callsign?: string; giver?: string | null };
/** Позвать о сбое: админов (или названных в настройке) и того, кто дал задачу, — каждого раз. Та же причина в пределах получаса — молчит.
 *  once — причина названа своим началом (этот уход машины, этот сбой сессии): о ней зовут один раз, сколько бы она ни длилась.
 *  Сказано — когда оповещение дошло хотя бы до одного устройства: до того попытки идут с общим промежутком.
 *  Сверка лишь отмечает, что причина ещё здесь, — запись о сказанном не уходит с чисткой старого. */
async function alert(env: Env, fleet: string, w: Outside, { kind, title, text, callsign, giver }: Cause, p: AlertPrefs, once = false): Promise<number> {
  const quiet = p.off || (callsign && p.failed === false);
  const to = [...new Set([...(quiet ? [] : p.to?.length ? p.to : await w.platform.admins(fleet)), ...(giver ? [giver] : [])])];
  if (!to.length) return 0;
  const now = Date.now();
  if (once && (await db(env, fleet).all("UPDATE alerts SET at = ?2 WHERE kind = ?1 RETURNING kind", said(kind), now)).length) return 0;
  const fresh = await db(env, fleet).all("INSERT INTO alerts (kind, at) VALUES (?1, ?2) ON CONFLICT (kind) DO UPDATE SET at = excluded.at WHERE alerts.at < ?3 RETURNING kind", kind, now, now - GAP_MS);
  if (!fresh.length) return 0;
  const about = callsign ? { callsign, kind: "failed" } : { kind: "alert", subject: kind };
  const sent = await Promise.all(to.map((person) => sendTo({ env, fleet, platform: w.platform, fetch: w.fetch, log: w.log }, { to: person, title, text, ...about, force: true })));
  const devices = sent.reduce((n, s) => n + s.devices.length, 0);
  w.log.warn("оповещение о сбое", { module: NAME, fleet, kind, to: to.join(","), sent: devices, why: text });
  if (once && devices) await db(env, fleet).run("INSERT INTO alerts (kind, at) VALUES (?1, ?2) ON CONFLICT (kind) DO UPDATE SET at = excluded.at", said(kind), now);
  return to.length;
}

/** Сверка картины флота: машина без связи дольше порога и сессия со сбоем — оповещение. Причина — этот уход машины и этот сбой сессии:
 *  пока они те же, второго оповещения нет. Сессия снова работает — её сбой кончился, и следующий — новый. */
export async function watchFleet(env: Env, fleet: string, w: Outside): Promise<number> {
  const p = await alertPrefs(env, fleet);
  const now = Date.now();
  const [machines, sessions] = await Promise.all([w.platform.machines(fleet), w.platform.sessions(fleet)]);
  let told = 0;
  const limit = (p.offline ?? OFFLINE_MIN) * 60_000;
  if (limit > 0)
    for (const m of machines)
      if (lost(m) && now - m.since >= limit)
        told += await alert(env, fleet, w, { kind: `machine.offline/${m.name}/${m.since}`, title: `Машина ${m.name} без связи`, text: `нет связи ${Math.round((now - m.since) / 60_000)} мин` }, p, true);
  // сессия машины без связи — последнее известное: о ней уже сказано уходом машины
  const gone = new Set(machines.filter((m) => !m.online).map((m) => m.name));
  const seen = sessions.filter((s) => !gone.has(machineOf(s.callsign) ?? ""));
  const cause = (s: SessionRow) => `session.failed/${s.serial ?? s.callsign}`;
  const well = seen.filter((s) => s.state !== "failed").map(cause);
  await db(env, fleet).run("DELETE FROM alerts WHERE kind IN (SELECT value FROM json_each(?))", JSON.stringify([...well, ...well.map(said)]));
  for (const s of seen)
    if (s.state === "failed")
      told += await alert(env, fleet, w, { kind: cause(s), title: `${s.callsign}: сбой`, text: s.error ?? "причина не названа", callsign: s.callsign, giver: s.spec.human ?? personOf(s.by) }, p, true);
  return told;
}

// сбой части машины записал журнал флота: позвать админов
onFall(async (env, fleet, w, { part, machine, text }) => void (await alert(env, fleet, w, { kind: `${failWord(part)}/${machine}`, title: `${MACHINE_PART_WORD[part]} машины ${machine}: сбой`, text: text ?? failWord(part) }, await alertPrefs(env, fleet))));

// сверка картины и чистка старого идут по сроку часов: ни запросов людей, ни чисел машин им не нужно
on(WATCH, async (env, fleet, _input, w) => {
  await watchFleet(env, fleet, w);
  await db(env, fleet).batch([
    ["INSERT INTO alerts (kind, at) VALUES ('watch', ?1) ON CONFLICT (kind) DO UPDATE SET at = ?1", w.now],
    ...KEPT.map((table): Op => [`DELETE FROM ${table} WHERE at < ?`, w.now - KEEP_MS]),
  ]);
});

/** Строка отказа: пишет вход после ответа, которым отказал. Сбоев за окно набралось — оповещение; отказ на просьбу («такого нет», «нельзя») не в счёт. */
export async function note(env: Env, fleet: string, r: ObsRow, w?: Outside): Promise<void> {
  const got = await db(env, fleet).batch([
    ["INSERT INTO refused (trace, at, type, src, dst, word, why, ms, spans) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", r.trace, r.at, r.type, r.from, r.to ?? null, r.word ?? null, r.why ?? null, r.ms, r.spans ? JSON.stringify(r.spans) : null],
    ["SELECT count(*) AS n FROM refused WHERE at >= ? AND word IN (SELECT value FROM json_each(?))", r.at - WINDOW_MS, JSON.stringify([...FAULTS])],
  ]);
  if (!w || !FAULTS.has(r.word ?? "")) return;
  const { n } = got[1]![0] as { n: number };
  const p = await alertPrefs(env, fleet);
  if (n >= (p.min ?? MIN))
    await alert(env, fleet, w, { kind: "rate", title: "Флот: много сбоев", text: `сбоев за 5 минут: ${n}; последний — ${r.type}: ${r.word ?? ""}${r.why ? ` (${r.why})` : ""}` }, p).catch((e) =>
      w.log.error("оповещение не ушло", { module: NAME, fleet, ...errFields(e) }),
    );
}

const row = (s: Stored): ObsRow => ({
  trace: s.trace, at: s.at, type: s.type, from: s.src, ms: s.ms,
  ...(s.dst ? { to: s.dst } : {}), ...(s.word ? { word: s.word } : {}), ...(s.why ? { why: s.why } : {}), ...(s.spans ? { spans: JSON.parse(s.spans) } : {}),
});

/** Ошибку, пойманную на месте, видит её автор, админ и тот, кто достаёт до машины автора: одно правило для сводки и списка отказов. */
const seesReport = (who: Who, author: string): boolean => who.admin || personOf(author) === who.person || canReach(who, machineOf(author) ?? "");

/** Строку о чужой машине видит только тот, кто до неё достаёт, и админ; строку ошибки с места — по правилу отчёта. */
const visible = (who: Who) => (s: Pick<Stored, "dst"> & Partial<Pick<Stored, "type" | "src">>) => {
  if (s.type === REPORT) return seesReport(who, s.src!);
  const m = s.dst && machineOf(s.dst);
  return !m || canReach(who, m);
};

export const obs: Module = {
  name: NAME,
  handlers: [
    /** set — что задано во флоте; defaults — значения службы для незаданного. */
    handle(alertsGet, async (_i, ctx) => {
      return { set: await alertPrefs(ctx.env, ctx.fleet), defaults: { min: MIN, offline: OFFLINE_MIN } };
    }),

    /** Запись заменяет настройку целиком; страницы узнают кадром «изменилось». Числа наблюдения — измерения: кадра не дают. */
    handle(alertsSet, async (i, ctx) => {
      await db(ctx.env, ctx.fleet).run("INSERT OR REPLACE INTO notify (one, value) VALUES (1, ?)", JSON.stringify(i));
      await changed(ctx, NAME);
      return {};
    }),

    handle(obsRecent, async (i, ctx) => {
      const limit = Math.min(i.limit ?? 100, 500);
      const where = ["at < ?"];
      const params: (string | number)[] = [i.before ?? Number.MAX_SAFE_INTEGER];
      // name — имя запроса или его начало
      if (i.name) (where.push("substr(type, 1, length(?)) = ?"), params.push(i.name, i.name));
      if (i.of) (where.push("trace = ?"), params.push(i.of));
      const got = await db(ctx.env, ctx.fleet).all<Stored>(`SELECT * FROM refused WHERE ${where.join(" AND ")} ORDER BY at DESC LIMIT ?`, ...params, limit + 1);
      return { rows: got.slice(0, limit).filter(visible(ctx.who)).map(row), cut: got.length > limit };
    }),

/** Отказы за период: по именам запросов и по времени; ошибок с места здесь нет — это не запросы. */
    handle(obsStats, async (i, ctx) => {
      const all = await db(ctx.env, ctx.fleet).all<Pick<Stored, "type" | "dst" | "at">>("SELECT type, dst, at FROM refused WHERE at >= ? AND at < ? AND type != ? ORDER BY at LIMIT 50000", i.since, i.until, REPORT);
      const step = Math.max(1, Math.ceil((i.until - i.since) / 60));
      const types = new Map<string, number>(), buckets = new Map<number, number>();
      for (const r of all.filter(visible(ctx.who))) {
        types.set(r.type, (types.get(r.type) ?? 0) + 1);
        const at = i.since + Math.floor((r.at - i.since) / step) * step;
        buckets.set(at, (buckets.get(at) ?? 0) + 1);
      }
      return {
        types: [...types].map(([type, failed]) => ({ type, failed })).sort((a, b) => b.failed - a.failed),
        // ряд без пропусков: отрезок без отказов — ноль, а не дыра во времени
        buckets: Array.from({ length: Math.ceil((i.until - i.since) / step) }, (_, k) => i.since + k * step).map((at) => ({ at, failed: buckets.get(at) ?? 0 })),
      };
    }),

    /** Здоровье флота одним ответом: то, с чего начинают разбор, — без пяти отдельных запросов. */
    handle(obsHealth, async (_i, ctx) => {
      const now = Date.now();
      const [machines, sessions, failures, got] = await Promise.all([
        ctx.platform.machines(ctx.fleet),
        ctx.platform.sessions(ctx.fleet),
        falls(ctx.env, ctx.fleet, now - 24 * 3600_000, 20),
        db(ctx.env, ctx.fleet).batch([
          ["SELECT dst FROM refused WHERE at >= ? AND type != ? LIMIT 50000", now - 3600_000, REPORT],
          [`SELECT at, src AS who, word AS level, why FROM refused WHERE type = '${REPORT}' AND at >= ? ORDER BY at DESC LIMIT 20`, now - 24 * 3600_000],
          // последняя строка чисел каждой своей машины — поиском по ключу: в ряду машины 10 тысяч строк за неделю, а экран спрашивает раз в 15 секунд
          ["SELECT m.value AS machine, (SELECT data FROM hosts WHERE machine = m.value ORDER BY at DESC LIMIT 1) AS data FROM json_each(?) m ORDER BY machine", JSON.stringify(ctx.who.machines)],
          ["SELECT at FROM alerts WHERE kind = 'watch'"],
        ]),
      ]);
      const mine = machines.filter((m) => canReach(ctx.who, m.name));
      const seen = sessions.filter((s) => canReach(ctx.who, machineOf(s.callsign) ?? ""));
      const watched = (got[3]![0] as { at: number } | undefined)?.at;
      return {
        machines: { total: mine.length, online: mine.filter((m) => m.online).length, offline: mine.filter(lost).map((m) => ({ name: m.name, since: m.since })) },
        sessions: { total: seen.length, failed: seen.filter((s) => s.state === "failed").map((s) => s.callsign), waiting: seen.filter((s) => s.state === "waiting").length },
        refused: (got[0] as unknown as Pick<Stored, "dst">[]).filter(visible(ctx.who)).length,
        failures: failures.filter((f) => canReach(ctx.who, f.machine!)),
        reports: (got[1] as unknown as { at: number; who: string; level: string; why: string }[]).filter((r) => seesReport(ctx.who, r.who)).map(({ why, ...r }) => {
          const cut = why.indexOf(": ");
          return { ...r, part: why.slice(0, cut), msg: why.slice(cut + 2) };
        }),
        hosts: (got[2] as unknown as { machine: string; data: string | null }[]).flatMap((h) => (h.data === null ? [] : [{ ...(JSON.parse(h.data) as HostMetrics), machine: h.machine }])),
        ...(watched ? { watched } : {}),
      };
    }),

    /** Числа Host за минуту от машины: строка ряда. Первое число машины заводит сверку картины на часах флота: дальше она идёт сама. */
    handle(obsMetrics, async (i, ctx) => {
      const machine = machineOf(ctx.who.addr)!;
      await db(ctx.env, ctx.fleet).run("INSERT OR REPLACE INTO hosts (machine, at, data) VALUES (?, ?, ?)", machine, i.at, JSON.stringify(i));
      await ensure(ctx.env, ctx.fleet, { id: WATCH, kind: WATCH, every: WATCH_MS });
      return {};
    }),

    handle(obsSeries, async (i, ctx) => {
      if (!canReach(ctx.who, i.machine)) throw new Refusal("forbidden", `до машины ${i.machine} вы не достаёте`);
      const rows = await db(ctx.env, ctx.fleet).all<{ data: string }>(
        "SELECT data FROM (SELECT at, data FROM hosts WHERE machine = ? AND at >= ? AND at < ? ORDER BY at DESC LIMIT ?) ORDER BY at",
        i.machine, i.since ?? 0, i.until ?? Number.MAX_SAFE_INTEGER, Math.min(i.limit ?? 1440, 10_080),
      );
      return { rows: rows.map((r) => JSON.parse(r.data) as HostMetrics) };
    }),

    handle(obsReport, async (i, ctx) => {
      // строкой среди отказов: разбор идёт по одному списку; где упало (stack) — в журнале Worker'а
      await db(ctx.env, ctx.fleet).run("INSERT INTO refused (trace, at, type, src, dst, word, why, ms, spans) VALUES (?, ?, ?, ?, NULL, ?, ?, 0, NULL)", ctx.trace, Date.now(), REPORT, ctx.who.addr, i.level, `${i.part}: ${i.msg}`);
      const fields = { reported: i.part, from: ctx.who.addr, stack: i.stack };
      if (i.level === "error") ctx.log.error(i.msg, fields);
      else ctx.log.warn(i.msg, fields);
      return {};
    }),
  ],
};
