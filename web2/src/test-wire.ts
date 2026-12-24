// Провод теста: ответы флота и машины задаёт сам тест, кадры приходят, когда он их пошлёт. Времени здесь нет — ждать нечего, кроме ответа.
import { type FeedEvent, type Frame, isRecord, type LinkState, type MachineRow, type SessionRow, type TalkRecord, type Transport } from "@sb/protocol";

export const C = "site@box", ME = "~you@example.com", MY = "pult" + ME;
type Answer = (f: Frame & Record<string, any>) => unknown;
type Seat = { role: "page" | "watch"; onFrame(f: Frame): void; onState?(s: LinkState): void };

/** Запись разговора с местом seq: остальные поля — свои у каждого вида. */
export const rec = (seq: number, r: Record<string, unknown>): TalkRecord => ({ talk: "t", session: C, at: seq * 1000, seq, ...r }) as unknown as TalkRecord;

export function testWire() {
  const seats = new Set<Seat>(), calls: Array<Frame & Record<string, any>> = [];
  /** что лежит в истории флота и что — у машины: на флоте это разные места, и история отстаёт */
  const state = { history: [] as TalkRecord[], machine: [] as TalkRecord[], /** чужие разговоры истории: источники копий */ talks: {} as Record<string, TalkRecord[]>, gap: false, on: {} as Record<string, Answer> };
  const base: Record<string, Answer> = {
    "session.history": (f) => {
      const all = (state.talks[f.talk] ?? state.history).filter((r) => f.before === undefined || r.seq < f.before), records = all.slice(-f.limit);
      return { talk: f.talk ?? "t", records, cut: records.length < all.length };
    },
    "session.watch": (f) => ({ seq: state.machine.at(-1)?.seq ?? 0, ...(state.gap ? { gap: true } : { events: state.machine.filter((r) => r.seq > f.after) }) }),
    "keys.list": () => ({ keys: ["claude", "chatgpt"].map((protocol) => ({ name: `${protocol}/you@example.com`, protocol, at: 0, tail: "abcd" })) }),
    "keys.models": () => ({ models: [] }),
  };
  const transport: Transport = {
    async call(f) {
      calls.push(f);
      try {
        return { type: "reply", id: f.id!, ok: true, result: await (state.on[f.type] ?? base[f.type] ?? (() => ({})))(f) };
      } catch (e) {
        return { type: "reply", id: f.id!, ok: false, ...(e as { error: string }) };
      }
    },
    open(role, o) {
      const seat: Seat = { role, onFrame: o.onFrame, onState: o.onState };
      seats.add(seat);
      queueMicrotask(() => seats.has(seat) && seat.onState?.("open"));
      return { send: () => true, close: () => void seats.delete(seat) };
    },
  };
  const to = (role: Seat["role"], f: unknown) => seats.forEach((s) => s.role === role && s.onFrame(f as Frame));
  return {
    transport, state,
    asked: (type: string) => calls.filter((f) => f.type === type),
    /** кадр ленты от машины: её записи остаются у неё */
    feed(...events: FeedEvent[]) {
      state.machine.push(...events.filter(isRecord));
      to("watch", { type: "session.events", callsign: C, seq: state.machine.at(-1)?.seq ?? 0, events });
    },
    /** соединение картины сменило состояние */
    link: (s: LinkState) => seats.forEach((x) => x.role === "page" && x.onState?.(s)),
    /** кадр картины как есть */
    raw: (f: unknown) => to("page", f),
    /** картина флота: одна машина и одна сессия; sessions — свои сессии вместо неё */
    picture(session: Partial<SessionRow> = {}, machine: Partial<MachineRow> = {}, sessions?: object[]) {
      to("page", {
        type: "roster", rev: 1, you: { addr: MY, person: ME, admin: true }, machines: [{ name: "box", owner: ME, online: true, since: 1, ...machine }],
        sessions: sessions ?? [{ callsign: C, state: "idle", by: MY, since: 1, title: "Сайт", spec: { name: "site", cwd: "~", title: "Сайт" }, ...session }],
      });
    },
  };
}
