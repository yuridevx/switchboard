// Как машина отвечает на просьбы страницы — одним списком: его проходят настоящий Host на стенде и мок страницы.
// Правило сменилось у машины — список краснеет у Host, поправленный список — у мока: разойтись молча они не могут.
import type { Reply } from "../src/frame.ts";

export const PROBE = "probe@laptop", OPUS = "claude-opus-5-5", HAIKU = "claude-haiku-4-5-20251001", FABLE = "claude-fable-5-2", K3 = "k3.1-pro";
const MISSING = "~/projects/nope", spec = (name: string, more: object = {}) => ({ to: "@laptop", spec: { name, cwd: "DIR", key: "claude", model: FABLE, ...more } });
const patch = (more: object) => ({ to: PROBE, patch: more }), call = (method: string, args?: unknown[]) => ({ to: PROBE, method, ...(args ? { args } : {}) });

/** Просьба: о чём, имя и поля (DIR — папка, которая есть); ответ — слово отказа, «да» или у правки: что вступило в силу и что ждёт нового процесса;
 *  state — в каком состоянии сессия встаёт после неё. */
type Ask = [about: string, type: string, fields: Record<string, unknown>, says: string, state?: "idle" | "busy" | "stopped"];
export const MACHINE: Ask[] = [
  ["папки нет", "session.open", spec("x1", { cwd: MISSING }), "bad_dir"],
  ["провайдер не назван", "session.open", spec("x2", { key: undefined }), "key_required"],
  ["модель не названа", "session.open", spec("x3", { model: undefined }), "model_required"],
  ["модели нет в каталоге", "session.open", spec("x4", { model: "claude-nope-1" }), "no_model"],
  ["у модели нет уровней усилия", "session.open", spec("x5", { model: HAIKU, effort: "max" }), "bad_effort"],
  ["уровня нет у модели", "session.open", spec("x5", { effort: "nope" }), "bad_effort"],
  ["проекта нет", "session.open", spec("x6", { project: "nope" }), "no_project"],
  // провайдер другой — сверка та же
  ["Kimi: модели нет в каталоге", "session.open", spec("k1", { key: "kimi", model: FABLE }), "no_model"],
  ["Kimi: чужой уровень", "session.open", spec("k1", { key: "kimi", model: K3, effort: "medium" }), "bad_effort"],
  ["Kimi: открыть остановленной", "session.open", { ...spec("k1", { key: "kimi", model: K3, effort: "max" }), stopped: true }, "да"],
  ["открыть", "session.open", spec("probe"), "да", "idle"],
  ["имя занято", "session.open", spec("probe"), "name_taken"],
  ["заголовок", "session.update", patch({ title: "Имя" }), "сразу: title"],
  ["снять заголовок", "session.update", patch({ title: null }), "сразу: title"],
  ["модель", "session.update", patch({ key: "claude", model: OPUS }), "сразу: key, model"],
  ["модели нет", "session.update", patch({ key: "claude", model: "claude-nope-1" }), "no_model"],
  ["усилие", "session.update", patch({ effort: "low" }), "сразу: effort"],
  ["чужой уровень", "session.update", patch({ effort: "nope" }), "bad_effort"],
  ["модель без уровней при названном усилии", "session.update", patch({ key: "claude", model: HAIKU }), "bad_effort"],
  ["режим", "session.update", patch({ mode: "ask" }), "сразу: mode"],
  ["быстрый режим", "session.update", patch({ fast: true }), "сразу: fast"],
  ["размышление", "session.update", patch({ thinking: false }), "сразу: thinking"],
  ["стиль", "session.update", patch({ style: "Learning" }), "сразу: style"],
  ["снять стиль", "session.update", patch({ style: null }), "позже: style"],
  ["проекта нет", "session.update", patch({ project: "nope" }), "no_project"],
  ["проект", "session.update", patch({ project: "site" }), "позже: project"],
  ["папки нет", "session.update", patch({ cwd: MISSING }), "bad_dir"],
  ["вопроса нет", "answer", { to: PROBE, ask: "q-nope", answer: "да" }, "unknown_question"],
  ["откат к сообщению, которого нет", "session.rewind", { to: PROBE, upto: "nope", dry: true }, "not_found"],
  ["сообщение", "message", { to: PROBE, text: "начни" }, "да", "busy"],
  ["посреди хода: заголовок", "session.update", patch({ title: "Имя" }), "сразу: title"],
  ["посреди хода: модель", "session.update", patch({ key: "claude", model: FABLE }), "сразу: key, model"],
  ["посреди хода: усилие", "session.update", patch({ effort: "high" }), "сразу: effort"],
  ["посреди хода: режим", "session.update", patch({ mode: "all" }), "сразу: mode"],
  ["посреди хода: быстрый режим", "session.update", patch({ fast: false }), "сразу: fast"],
  ["посреди хода: стиль", "session.update", patch({ style: "Learning" }), "сразу: style"],
  ["посреди хода: проект", "session.update", patch({ project: "infra" }), "позже: project"],
  ["посреди хода: папка", "session.update", patch({ cwd: "DIR2" }), "позже: cwd"],
  ["снять с очереди то, чего в ней нет", "message.cancel", { to: PROBE, uuid: "00000000-0000-4000-8000-000000000000" }, "да"],
  ["прервать", "session.call", call("interrupt"), "да", "idle"],
  ["остановить", "session.stop", { to: PROBE }, "да", "stopped"],
  ["остановлена: сообщение", "message", { to: PROBE, text: "привет" }, "stopped"],
  ["остановлена: вызов", "session.call", call("contextUsage"), "stopped"],
  ["остановлена: прервать", "session.call", call("interrupt"), "stopped"],
  ["остановлена: перезапуск", "session.call", call("restart"), "stopped"],
  ["остановлена: откат", "session.rewind", { to: PROBE, dry: true }, "stopped"],
  ["остановлена: модель", "session.update", patch({ key: "claude", model: OPUS }), "сразу: key, model"],
  ["остановлена: снять стиль", "session.update", patch({ style: null }), "сразу: style"],
  ["остановлена: проект", "session.update", patch({ project: "site" }), "сразу: project"],
  ["остановлена: остановить снова", "session.stop", { to: PROBE }, "да"],
  ["запустить", "session.start", { to: PROBE }, "да", "idle"],
  ["запустить идущую", "session.start", { to: PROBE }, "да", "idle"],
  ["убрать", "session.remove", { to: PROBE }, "да"],
  ...(["message", "session.update", "session.call", "session.stop", "session.start", "session.remove", "session.rewind", "session.watch", "answer"] as const).map((type): Ask =>
    [`сессии нет: ${type}`, type, { to: PROBE, ...({ message: { text: "привет" }, "session.update": { patch: { title: "х" } }, "session.call": { method: "contextUsage" }, "session.rewind": { dry: true }, answer: { ask: "q", answer: "да" } } as Record<string, object>)[type] }, "not_found"]),
];

/** Ответ словами списка. */
const said = (r: Reply): string => {
  if (!r.ok) return r.error ?? "отказ без слова";
  const { now, later } = (r.result ?? {}) as { now?: string[]; later?: string[] };
  return now ? [now.length ? `сразу: ${[...now].sort().join(", ")}` : "", later?.length ? `позже: ${[...later].sort().join(", ")}` : ""].filter(Boolean).join("; ") : "да";
};

/** Пройти список: ask — просьба машине, stands — дождаться состояния сессии. Ответ — строка на просьбу, у машины и у мока она одна. */
export async function walkMachine(ask: (type: string, fields: Record<string, unknown>) => Promise<Reply>, stands: (callsign: string, state: string) => Promise<unknown>): Promise<string[]> {
  const out: string[] = [];
  for (const [about, type, fields, , state] of MACHINE) {
    out.push(`${about} — ${said(await ask(type, fields))}`);
    if (state) await stands(PROBE, state);
  }
  return out;
}
export const MACHINE_SAYS = MACHINE.map(([about, , , says]) => `${about} — ${says}`);
