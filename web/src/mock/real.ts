// Мок «Мастерской» на настоящих данных: снимок шести мастерских флота без почт, имён людей и адресов. Меняет он только своё: ответ человека
// ложится строкой в тикет, вопрос закрывается, пауза ставится — экран показывает результат, на флот ничего не идёт.
import { type BookConnection, type BookNumber, forHuman, HUMAN, kindOf, linkOf, type MachineRow, type PanelRow, type Project, Refusal, type SessionRow, type WorkshopDef, type WsBoard, type WsRow, type WsTicket } from "@sb/protocol";

type Shop = { at: number; boards: WsBoard[]; workers: PanelRow[]; book: { now: number; numbers: BookNumber[]; connections: BookConnection[] }; workshop: { project: string; repo: string; commit: string; at: number; paused: boolean; def: WorkshopDef }; tickets: Record<string, WsTicket>; past?: WsRow[]; pages?: Array<{ name: string; title?: string; by?: string; at?: number; url?: string }> };
export type Real = { at: number; projects: Project[]; machines: MachineRow[]; sessions: SessionRow[]; byProject: Record<string, Shop> };
type Put = { H: Record<string, (f: any) => unknown>; machines: Record<string, MachineRow>; sessions: Record<string, SessionRow>; projects: Project[]; ME: string; changed: (m: string) => void; now: () => number };

const HOUR = 3_600_000, SPAN = /прошло ([\d.,]+) ?(ч|дн|мин)[^\d]*из ([\d.,]+) ?(ч|дн|мин)/, MS: Record<string, number> = { мин: 60_000, ч: HOUR, дн: 24 * HOUR };
/** Срок тикета — как его посчитает служба: свой час, час того, кого ждёт, час проверки. Проверка снимка часа не называет — он взят из её слов «прошло 4 ч из 7 дн». */
function dated(boards: WsBoard[], at: number): WsBoard[] {
  const rows = new Map(boards.flatMap((b) => b.tickets.map((t) => [t.id, t] as const))), mine = new Set(boards.flatMap((b) => b.tickets.filter((t) => forHuman(b, t)).map((t) => t.id))), known = new Map<string, number | undefined>();
  const ms = (n: string, u: string) => Number(n.replace(",", ".")) * MS[u]!, early = (w: string) => { const m = SPAN.exec(w); return m ? at + ms(m[3]!, m[4]!) - ms(m[1]!, m[2]!) : undefined; };
  const due = (t: WsRow, seen: ReadonlySet<string> = new Set()): number | undefined => {
    if (known.has(t.id)) return known.get(t.id);
    if (seen.has(t.id)) return undefined;
    const on = new Set(seen).add(t.id), hours: Array<number | undefined> = t.term ? [t.term.at] : [];
    for (const w of t.waits ?? []) { const l = linkOf(w), x = l.kind === "ticket" ? rows.get(w) : undefined; if (l.kind === "check") hours.push(early(w)); else if (x) hours.push((mine.has(x.id) && !x.term) || x.stands !== undefined ? undefined : due(x, on)); }
    const got = hours.length && hours.every((h) => h !== undefined) ? Math.max(at, ...(hours as number[])) : undefined;
    known.set(t.id, got);
    return got;
  };
  return boards.map((b) => ({ ...b, tickets: b.tickets.map((t) => ({ ...t, due: due(t) })) }));
}

export function realMock(r: Real, { H, machines, sessions, projects, ME, changed, now }: Put) {
  const mine = <T,>(x: T): T => JSON.parse(JSON.stringify(x).replaceAll("~you@example.com", ME)) as T;
  const d = mine(r);
  for (const k of Object.keys(machines)) delete machines[k];
  for (const k of Object.keys(sessions)) delete sessions[k];
  for (const m of d.machines) machines[m.name] = m;
  for (const s of d.sessions) sessions[s.callsign] = s;
  projects.splice(0, projects.length, ...d.projects);
  const shop = (p?: string) => { const s = d.byProject[p ?? ""]; if (!s) throw new Refusal("no_project", `проекта ${String(p)} нет`); return s; };
  const of = (id: string) => { const s = shop(id.replace(/-w\d+$/, "")), t = s.tickets[id] ?? s.boards.flatMap((b) => b.done ?? []).find((x) => x.id === id); if (!t) throw new Refusal("no_ticket", `тикета ${id} нет`); return { s, t: { by: t.holder ?? "", gist: "", ready: "", lines: [], machine: "", links: [], ...(t as object) } as unknown as WsTicket }; };
  Object.assign(H, {
    "board.get": (f: { project?: string; ticket?: string; find?: string }) => {
      if (f.find !== undefined) { const s = shop(f.project), w = f.find.toLowerCase().split(/\s+/), seen = new Set<string>(); return { found: [...s.boards.flatMap((b) => [...b.tickets, ...(b.done ?? [])]), ...(s.past ?? [])].filter((t) => !seen.has(t.id) && seen.add(t.id) && w.every((x) => t.title.toLowerCase().includes(x) || t.id.endsWith(x))).sort((a, b) => b.moved - a.moved).slice(0, 60) }; }
      if (f.ticket === undefined) return { boards: dated(shop(f.project).boards, r.at) };
      return { ticket: of(f.ticket).t };
    },
    "panel.get": (f: { project: string }) => ({ project: f.project, workers: shop(f.project).workers }),
    "book.get": (f: { project: string }) => shop(f.project).book,
    "workshop.get": (f: { project: string }) => { const w = shop(f.project).workshop; if (!w?.def) throw new Refusal("no_workshop", "определение не применено"); return w; },
    "workshop.pause": (f: { project: string; on: boolean }) => { const w = shop(f.project).workshop; w.paused = f.on; changed("workshop"); return { paused: w.paused }; },
    "site.list": (f: { project?: string }) => ({ sites: shop(f.project).pages ?? [] }),
    // действия человека: слово на доске человека закрывает вопрос, со сроком — откладывает; остальные — как у службы
    "board.do": (f: { do: string; project?: string; ticket?: string; board?: string; title?: string; gist?: string; line?: string; outcome?: "done" | "dropped"; urgent?: boolean; in?: string; or?: string }) => {
      const say = (x: WsTicket, text: string, sys?: boolean) => { x.lines.push({ at: now(), by: ME, text, ...(sys ? { sys } : {}) }); x.moved = now(); };
      if (f.do === "post") {
        const s = shop(f.project), id = `${f.project}-w${1 + Math.max(0, ...Object.keys(s.tickets).map((x) => Number(x.split("-w").at(-1))))}`, row = { id, board: f.board!, title: f.title!, state: "free" as const, since: now(), moved: now() };
        s.boards.find((b) => b.name === f.board)!.tickets.push(row); s.tickets[id] = { ...row, by: ME, gist: f.gist ?? "", ready: "", lines: [], machine: "", links: [] };
        changed("workshop");
        return { id, state: "free", board: f.board };
      }
      const { s, t } = of(f.ticket!), full = (s.tickets[f.ticket!] ??= t), b = s.boards.find((x) => x.tickets.some((y) => y.id === f.ticket)), row = b?.tickets.find((y) => y.id === f.ticket);
      if (!b || !row) throw new Refusal("closed", "тикет закрыт");
      const over = (outcome: "done" | "dropped", fact?: string) => {
        b.tickets = b.tickets.filter((y) => y !== row); (b.done ??= []).unshift({ ...row, state: "closed", outcome, moved: now(), holder: ME, waits: undefined, term: undefined, stands: undefined });
        Object.assign(full, { state: "closed", outcome, holder: undefined, ...(fact ? { fact } : {}) });
      };
      if (f.do === "urgent") { row.urgent = full.urgent = f.urgent !== false; say(full, row.urgent ? "пометил срочным" : "снял срочность", true); }
      if (f.do === "close") { say(full, `закрыл: ${f.outcome === "done" ? "сделано" : "снято"}${f.line ? ` — ${f.line}` : ""}`, true); over(f.outcome!, f.outcome === "done" ? "подтвердил человек" : undefined); }
      if (f.do === "add") {
        if (f.line) say(full, f.line);
        // как служба: слово человека закрывает то, что спросила сессия; вопрос службы закрывает только «сделано»
        if (f.in) row.term = full.term = { at: now() + 24 * 3_600_000, or: f.or! }; else if (b.owner === HUMAN && kindOf(full.by) === "session") over("done", "ответ человека");
      }
      changed("workshop");
      return { id: f.ticket, state: full.state, board: full.board };
    },
  });
}
