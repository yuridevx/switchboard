// Мок «Мастерской» на настоящих данных: снимок шести мастерских флота без почт, имён людей и адресов. Меняет он только своё: ответ человека
// ложится строкой в тикет, вопрос закрывается, пауза ставится — экран показывает результат, на флот ничего не идёт.
import { type BookConnection, type BookNumber, HUMAN, type MachineRow, type PanelRow, type Project, Refusal, type SessionRow, type WorkshopDef, type WsBoard, type WsTicket } from "@sb/protocol";

type Shop = { at: number; boards: WsBoard[]; workers: PanelRow[]; book: { now: number; numbers: BookNumber[]; connections: BookConnection[] }; workshop: { project: string; repo: string; commit: string; at: number; paused: boolean; def: WorkshopDef }; tickets: Record<string, WsTicket> };
export type Real = { at: number; projects: Project[]; machines: MachineRow[]; sessions: SessionRow[]; byProject: Record<string, Shop> };
type Put = { H: Record<string, (f: any) => unknown>; machines: Record<string, MachineRow>; sessions: Record<string, SessionRow>; projects: Project[]; ME: string; changed: (m: string) => void; now: () => number };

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
    "board.get": (f: { project?: string; ticket?: string }) => {
      if (f.ticket === undefined) return { boards: shop(f.project).boards };
      return { ticket: of(f.ticket).t };
    },
    "panel.get": (f: { project: string }) => ({ project: f.project, workers: shop(f.project).workers }),
    "book.get": (f: { project: string }) => shop(f.project).book,
    "workshop.get": (f: { project: string }) => { const w = shop(f.project).workshop; if (!w?.def) throw new Refusal("no_workshop", "определение не применено"); return w; },
    "workshop.pause": (f: { project: string; on: boolean }) => { const w = shop(f.project).workshop; w.paused = f.on; changed("workshop"); return { paused: w.paused }; },
    // слово человека: строка в тикет; на доске человека оно же и ответ — вопрос закрыт
    "board.do": (f: { do: string; ticket: string; line?: string }) => {
      const { s, t } = of(f.ticket), line = { at: now(), by: ME, text: f.line ?? f.do };
      const full = (s.tickets[f.ticket] ??= t);
      full.lines.push(line); full.moved = line.at;
      const b = s.boards.find((x) => x.tickets.some((y) => y.id === f.ticket));
      if (b?.owner === HUMAN) { const row = b.tickets.find((y) => y.id === f.ticket)!; b.tickets = b.tickets.filter((y) => y !== row); (b.done ??= []).unshift({ ...row, state: "closed", outcome: "done", moved: line.at, holder: ME, waits: undefined, term: undefined, stands: undefined }); Object.assign(full, { state: "closed", outcome: "done", fact: "ответ человека" }); }
      changed("workshop");
      return { id: f.ticket, state: full.state, board: full.board };
    },
  });
}
