// Машина на стенде Верфи: сессии глазами Host и глазами картины флота — это разное. Каждое правило — факт кода Host, и каждый закреплён на его настоящем ядре:
// host/test/yard.test.ts, «что видят службы». Меняется Host — краснеет тот тест, и правят оба места.
import { vi } from "vitest";
import { fail, type Frame, ok, type Reply, type SessionRow, takesMessages, YARD } from "@sb/protocol";

type Row = SessionRow & { serial: string };
type Patch = Partial<SessionRow> | ((at: number) => Partial<SessionRow>);

/** root — корневая: её не остановить и не убрать. fault — Верфь сделала то, чего нельзя: остановила или убрала, не спросив, сессию, которая ввод ещё не прочла или ведёт ход. */
export function machine(state: { sessions: SessionRow[] }, { root, fault }: { root: string; fault: (why: string) => void }) {
  /** Сколько чего ждать, мс: строка идёт в картину, процесс встаёт, свободный берёт ввод, ход идёт. Ход без конца (Infinity) кончает тест — ends. */
  const speed = { seen: 100, boot: 2_000, take: 1_000, turn: 1_000 };
  /** что будет с сессией и когда: встала, прочла ввод и занята, кончила ход */
  let plan: { at: number; who: string; patch: Patch; reads?: true }[] = [], born = 100;
  /** строки, какими они были, и с какого часа: картина отстаёт */
  let shown = [{ at: 0, rows: state.sessions }];
  /** чей вызов сейчас в пути: шаг не кончен, и ввода она не берёт. deaf — чей ход вернули словами: нового ввода модель в ответе на них ещё не видит (проба настоящего Claude Code,
   *  1 янв. 2027), и прочтёт его после следующего шага */
  const mid = new Set<string>(), deaf = new Set<string>();
  /** непрочитанный ввод сессии — он цел и у остановленной; номера принятого; что и кем прочитано; повторы принятого — вопрос о прежнем, а не ввод */
  const inbox = new Map<string, Frame[]>(), got = new Map<string, Map<string, string>>(), read: { to: string; who: string; frame: Frame }[] = [], again = new WeakSet<Frame>();

  const show = (rows: SessionRow[], at = Date.now()): void => { state.sessions = rows; shown.push({ at, rows }); };
  const set = (who: string, patch: Patch, at = Date.now()): void => show(state.sessions.map((x) => (x.serial === who ? { ...x, ...(typeof patch === "function" ? patch(at) : patch) } : x)), at);
  const off = (who: string): void => void (plan = plan.filter((x) => x.who !== who));
  const then = (who: string, at: number, patch: Patch, reads?: true): void => void (plan = [...plan, { at, who, patch, ...(reads ? { reads } : {}) }].sort((a, b) => a.at - b.at));
  /** Пришедшее к этому мигу. Строки, которые сменил сам тест, в картине сразу. */
  function tick(): void {
    if (state.sessions !== shown.at(-1)!.rows) shown = [{ at: 0, rows: state.sessions }];
    for (let i; (i = plan.findIndex((x) => x.at <= Date.now() && !(x.reads && (mid.has(x.who) || deaf.has(x.who))))) >= 0;) {
      const { who, patch, at, reads } = plan.splice(i, 1)[0]!, s = state.sessions.find((x) => x.serial === who);
      if (!s) continue;
      if (reads) { for (const frame of inbox.get(who) ?? []) read.push({ to: s.callsign, who, frame }); inbox.delete(who); }
      set(who, patch, at);
    }
  }
  const row = (c: string): Row | undefined => (tick(), state.sessions.find((x): x is Row => x.callsign === c));
  /** Ход: свободная берёт ввод не сразу, и до того в картине она свободна; час последней работы двигает конец хода — и только он. Идущий ход возьмёт ввод сам. */
  function turn(s: Row, from = Date.now()): void {
    const at = from + speed.take;
    if (s.state === "busy") plan = plan.filter((x) => x.who !== s.serial || x.reads);
    then(s.serial, at, { state: "busy" }, true);
    if (speed.turn < Infinity) then(s.serial, at + speed.turn, (x) => ({ state: "idle", last: x }));
  }
  function input(c: string, frame: Frame): void {
    const s = row(c)!, waits = inbox.get(s.serial);
    inbox.set(s.serial, [...(waits ?? []), frame]);
    if (waits) return;
    turn(s, s.state === "starting" ? plan.find((x) => x.who === s.serial)?.at : undefined);
  }
  /** Запуск: «запускается», потом «свободна», и непрочитанное берётся. Часа последней работы он не двигает. */
  function start(s: Row): void {
    off(s.serial); set(s.serial, { state: "starting", halt: undefined });
    const at = Date.now() + speed.boot;
    then(s.serial, at, { state: "idle" });
    if (inbox.has(s.serial)) turn(row(s.callsign)!, at);
  }
  const no = (f: Frame, word: string, c: string, s?: SessionRow) => fail(f.id!, word, `${c}: ${s ? `сессия ${s.state}` : "нет такой"}`);

  return {
    speed, row, read, got, again,
    /** пришедшее, но ходом ещё не прочитанное */
    unread: (c: string): Frame[] => inbox.get(row(c)?.serial ?? "") ?? [],
    /** картина флота: строки приходят в неё с опозданием */
    picture: (): SessionRow[] => (tick(), shown.findLast((x) => x.at <= Date.now() - speed.seen)?.rows ?? shown[0]!.rows),
    /** что случилось с сессией само: её остановил человек, она упала, её запустили. Процесса не стало — непрочитанное ждёт запуска, а оборванный ход часа не двигает */
    put(c: string, o: Partial<SessionRow>): void {
      const s = row(c);
      if (s && o.state) off(s.serial);
      state.sessions = state.sessions.map((x) => (x.callsign === c ? { ...x, ...o } : x));
      if (s && o.state === "idle" && inbox.has(s.serial)) turn(row(c)!);
    },
    /** Сессия действует, пока идёт её ход: сперва встала и прочла ввод — время доходит до этого мига. blind — вызов написан тем же шагом, что и прежний: пришедшего с тех пор она не
     *  видела. Ход кончает тот, кто его начал, — ends. */
    acts(c: string, blind = false): void {
      const was = row(c);
      if (!was) return;
      if (!blind && !deaf.has(was.serial)) vi.setSystemTime(Math.max(Date.now(), ...plan.flatMap((x) => (x.who === was.serial && x.reads ? x.at : []))));
      const s = row(c)!;
      if (!takesMessages(s.state)) throw new Error(`стенд: ${c} — ${s.state}, действовать она не может`);
      if (s.state !== "busy") set(s.serial, { state: "busy" });
    },
    /** Вызов сессии в пути; ответ — его конец: шаг кончен. */
    calling(c: string): () => void { const who = row(c)?.serial ?? ""; mid.add(who); return () => { mid.delete(who); deaf.delete(who); }; },
    /** Ход вернули словами: он продолжается. */
    back: (c: string): void => void deaf.add(row(c)!.serial),
    deaf: (c: string): boolean => deaf.has(row(c)?.serial ?? ""),
    /** Ход кончен; пришедшее за него, но не прочитанное начнёт следующий. */
    ends(c: string): void {
      const s = row(c);
      if (s?.state !== "busy") return;
      off(s.serial); deaf.delete(s.serial); set(s.serial, { state: "idle", last: Date.now() });
      if (inbox.has(s.serial)) turn(row(c)!);
    },
    answer(f: Frame): Reply {
      const x = f as Frame & { name?: string; spec?: SessionRow["spec"]; uuid?: string; calm?: true; serial?: string; project?: string }, id = f.id!, to = f.to as string, c = f.type === "role.wake" ? `${x.name}@${to.slice(1)}` : to, s = row(c), known = !!s && !!x.uuid && !!got.get(s.serial)?.has(x.uuid);
      /** Ввод принят; queued — ход его ещё не прочёл. Повтор принятого — ответ о прежнем: ждёт ли оно хода. */
      const take = (who: Row): { queued: boolean } => {
        const busy = who.state !== "idle";
        if (known) return again.add(f), { queued: busy && !!inbox.get(who.serial)?.some((q) => (q as { uuid?: string }).uuid === x.uuid) };
        if (x.uuid) got.set(who.serial, new Map(got.get(who.serial)).set(x.uuid, f.from!));
        if (f.priority === "quiet") return { queued: true };
        input(c, f);
        return { queued: busy };
      };
      if ((x.serial && s?.serial !== x.serial) || (x.project && s && s.spec.project !== x.project)) return no(f, "not_found", c, s);
      switch (f.type) {
        case "role.wake": {
          if (!s && !x.spec) return no(f, "no_session", c);
          if (s && x.spec?.project && s.spec.project !== x.spec.project) return no(f, "name_taken", c, s);
          if (s && s.state === "failed") return no(f, "failed", c, s);
          if (s && !takesMessages(s.state)) return no(f, "stopped", c, s);
          if (!s) {
            const serial = `s-00000000-0000-4000-8000-${String(born++).padStart(12, "0")}`;
            show([...state.sessions, { callsign: c, serial, state: "starting", by: f.from!, since: Date.now(), spec: x.spec! }]);
            then(serial, Date.now() + speed.boot, { state: "idle" });
          }
          const { queued } = take(row(c)!);
          return ok(id, { callsign: c, queued, serial: row(c)!.serial });
        }
        // папка Верфи: открыта остановленной под названной; занятое имя — отказ
        case "session.open": {
          if (f.from !== YARD) return ok(id, {});
          const o = f as Frame & { spec: SessionRow["spec"]; place?: { under: string } }, at = `${o.spec.name}${to}`;
          if (row(at)) return fail(id, "name_taken", `${at}: имя занято`);
          show([...state.sessions, { callsign: at, serial: `s-00000000-0000-4000-8000-${String(born++).padStart(12, "0")}`, state: "stopped", fresh: true, halt: { why: "folder", by: f.from }, by: f.from, since: Date.now(), spec: { ...o.spec, ...(o.place ? { under: row(o.place.under)!.serial } : {}) } }]);
          return ok(id, { callsign: at });
        }
        // новому вводу остановленная отказывает: запускает её session.start; повтору принятого — нет
        case "notice": case "message": {
          if (!s) return no(f, "not_found", c);
          if (!known && !takesMessages(s.state)) return no(f, "stopped", c, s);
          // номер сообщения — его отправителя; номер служебного даёт служба, а имя давшей с переездом меняется
          if (known && f.type === "message" && got.get(s.serial)!.get(x.uuid!) !== f.from) return no(f, "not_owner", c, s);
          return ok(id, take(s));
        }
        case "session.start": if (!s) return no(f, "not_found", c); if (s.state === "stopped" || s.state === "failed") start(s); return ok(id, {});
        case "session.stop": case "session.remove": {
          if (!s) return no(f, "not_found", c);
          if (s.serial === root) return no(f, "root", c, s);
          // мерка машины: у стоящей хода нет, а непрочитанное у неё цело, пока она на месте
          const unread = s.state !== "failed" && inbox.has(s.serial), busy = s.state === "starting" || s.state === "busy" || (unread && s.state !== "stopped");
          if (x.calm && busy) return no(f, "busy", c, s);
          if (f.from === YARD && (busy || unread)) fault(`Верфь ${f.type === "session.stop" ? "остановила" : "убрала"} ${c}, а та ${s.state === "busy" ? "ведёт ход" : "ввода ещё не прочла"}`);
          off(s.serial);
          if (f.type === "session.remove") { inbox.delete(s.serial); show(state.sessions.filter((r) => r.serial !== s.serial)); } else if (s.state !== "stopped") set(s.serial, { state: "stopped", halt: { why: "stop", by: f.from! } });
          return ok(id, {});
        }
        // копия памяти сессии: её правка ушла в ветку
        case "memory.send": return ok(id, { waits: [] });
        default: return ok(id, {});
      }
    },
  };
}
