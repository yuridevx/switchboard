// Журнал флота: выкладки, сессии открыты и убраны, обновления и сбои частей, заказанные компьютеры.
import { failWord, kindOf, ledgerAdd, ledgerRead, type LedgerEvent, MachinePart, machineOf, newId, Refusal } from "@sb/protocol";
import { type Env, type Module, type Outside, handle } from "../../env.ts";
import { records } from "../../records.ts";

const NAME = "ledger";
/** Условие «событие о сбое» — одними словами в индексе и в запросе: иначе база индекс не берёт. */
const FAILED = "what LIKE '%.failed'";
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, at INTEGER, what TEXT, who TEXT, machine TEXT, callsign TEXT, text TEXT, data TEXT, trace TEXT)",
  "CREATE INDEX IF NOT EXISTS events_at ON events (at)",
  // только сбои: обычное событие этот индекс не пишет
  `CREATE INDEX IF NOT EXISTS events_failed ON events (at) WHERE ${FAILED}`,
];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

type Stored = { id: string; at: number; what: string; who: string; machine: string | null; callsign: string | null; text: string | null; data: string | null; trace: string | null };
export type Event = { what: string; who: string; machine?: string; callsign?: string; text?: string; data?: unknown; trace?: string };

/** Сбой части машины — событие «<имя части>.failed»: части называет договор машины; иное слово — не сбой части. */
type Fall = { part: (typeof MachinePart.options)[number]; machine: string; text?: string };
const FALLS = new Map(MachinePart.options.map((part) => [failWord(part), part]));
/** Последние сбои частей, новые первыми: сводке здоровья. */
export async function falls(env: Env, fleet: string, since: number, limit: number): Promise<LedgerEvent[]> {
  return (await db(env, fleet).all<Stored>(`SELECT * FROM events WHERE ${FAILED} AND at >= ? AND what IN (SELECT value FROM json_each(?)) ORDER BY at DESC LIMIT ?`, since, JSON.stringify([...FALLS.keys()]), limit)).map(event);
}
/** Кто зовёт людей о сбое части: сосед называет себя при загрузке. Журнал соседей не знает. */
let fell: (env: Env, fleet: string, w: Outside, f: Fall) => Promise<void> = async () => {};
export const onFall = (run: typeof fell): void => void (fell = run);

/** Событие в журнал флота: зовут и соседние модули служб. */
export async function record(env: Env, fleet: string, e: Event): Promise<void> {
  await db(env, fleet).run(
    "INSERT INTO events (id, at, what, who, machine, callsign, text, data, trace) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    newId("e"), Date.now(), e.what, e.who, e.machine ?? null, e.callsign ?? null, e.text ?? null, e.data === undefined ? null : JSON.stringify(e.data), e.trace ?? null,
  );
}

function event(s: Stored): LedgerEvent {
  return {
  id: s.id, at: s.at, what: s.what, who: s.who,
  ...(s.machine ? { machine: s.machine } : {}), ...(s.callsign ? { callsign: s.callsign } : {}), ...(s.text ? { text: s.text } : {}),
  ...(s.data ? { data: JSON.parse(s.data) } : {}), ...(s.trace ? { trace: s.trace } : {}),
  };
}

export const ledger: Module = {
  name: NAME,
  handlers: [
    handle(ledgerAdd, async (i, ctx) => {
      // сбой части объявляет только машина и только о себе: её имя — из пропуска, названное во вводе не читается
      const part = FALLS.get(i.what);
      if (part && kindOf(ctx.who.addr) !== "machine") throw new Refusal("forbidden", `${i.what} — только машине`);
      const machine = part ? machineOf(ctx.who.addr)! : i.machine;
      await record(ctx.env, ctx.fleet, { ...i, machine, who: ctx.who.addr, trace: ctx.trace });
      if (part) ctx.after(fell(ctx.env, ctx.fleet, ctx, { part, machine: machine!, text: i.text }));
      return {};
    }),
    handle(ledgerRead, async (i, ctx) => {
      const limit = Math.min(i.limit ?? 100, 500);
      // after — чтение вперёд: события новее этого времени, от старых к новым
      const forward = i.after !== undefined;
      const where = [forward ? "at > ?" : "at < ?"];
      const params: (string | number)[] = [forward ? i.after! : (i.before ?? Number.MAX_SAFE_INTEGER)];
      if (i.what) (where.push("substr(what, 1, length(?)) = ?"), params.push(i.what, i.what));
      if (i.machine) (where.push("machine = ?"), params.push(i.machine));
      // чужих машин не видно, а событие без машины видит его автор; отбирает запрос: предел и cut считают то, что спросивший увидит
      if (!ctx.who.admin) where.push("(machine IN (SELECT value FROM json_each(?)) OR (machine IS NULL AND who = ?))"), params.push(JSON.stringify(ctx.who.machines), ctx.who.addr);
      const got = await db(ctx.env, ctx.fleet).all<Stored>(`SELECT * FROM events WHERE ${where.join(" AND ")} ORDER BY ${forward ? "at ASC, id ASC" : "at DESC, id DESC"} LIMIT ?`, ...params, limit + 1);
      return { events: got.slice(0, limit).map(event), cut: got.length > limit };
    }),
  ],
};
