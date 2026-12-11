// Документ сессии на странице: правка одним запросом. Что ждёт нового процесса, называет строка сессии (later) — своей копии у страницы нет.
import { sessionUpdate, type SessionRow, type SpecEdit } from "@sb/protocol";
import { act } from "../api.ts";

export async function patchDoc(s: SessionRow, patch: SpecEdit, opts: { pair?: boolean } = {}): Promise<boolean> {
  return !!(await act(sessionUpdate, { to: s.callsign, patch, ...(opts.pair ? { pair: true } : {}) }));
}
