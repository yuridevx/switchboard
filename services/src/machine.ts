// Дорога к машине одна: любой кадр служб машине уходит отсюда — и запрос, который принял вход, и просьба самой службы (мастерская, память
// проекта, ключи, книга, ответ человека из Telegram). Здесь же адрес части машины по цели запроса и предел ожидания.
import { CALL_MS, checkOutcome, checkRun, type Command, contract, deliverTo, errFields, fail, type Frame, newId, Refusal, type Reply, within } from "@sb/protocol";
import type { Outside } from "./env.ts";

type To = Pick<Outside, "platform">;

/** Хозяин заказанных компьютеров: кадр машине без связи — ему. Ответ — что стало с кадром; машина не заказанная — null. */
export type Sleeper = (w: To, fleet: string, frame: Frame & { to: string }) => Promise<Reply | null>;
let sleeper: Sleeper | undefined;
/** Хозяин записывает себя при загрузке: прямой импорт дал бы круг — он сам ходит к машинам этой дорогой. */
export function onAsleep(run: Sleeper): void {
  if (sleeper) throw new Error("дорога к машине: у спящих компьютеров второй хозяин");
  sleeper = run;
}

/** Кадр машине и её ответ; кадру без ответа — null. Машина без связи — слово offline, а заказанная — что сказал о кадре её хозяин. */
export async function send(w: To, fleet: string, frame: Frame & { to: string }): Promise<Reply | null> {
  const r = await knock(w, fleet, frame);
  return asleep(r) ? ((await sleeper?.(w, fleet, frame)) ?? r) : r;
}

/** Адресат кадра не получил: его нет на связи. Кадр ушёл, а связь оборвалась до ответа — другое: повтор задвоил бы просьбу. */
export const asleep = (r: Reply | null): boolean => r?.error === "offline" && !r.sent;

/** Дошла ли просьба, неизвестно: ответа не дождались или связь оборвалась после отправки. Это не отказ: такую повторяют с тем же номером. */
export const unsure = (r: Reply | null): boolean => r?.error === "timeout" || !!r?.sent;

/** Кадр машине, как она есть: без связи — слово offline. Мимо хозяина спящих ходит только он сам. Запрос Keeper идёт её Keeper, какой бы адрес
 *  машины ни назвал вызывающий. */
export const knock = (w: To, fleet: string, frame: Frame & { to: string }): Promise<Reply | null> =>
  within(w.platform.deliver(fleet, { ...frame, to: deliverTo(contract.request(frame.type)?.target ?? "machine", frame.to) }), CALL_MS, "машина не ответила");

/** Запрос машине от имени службы from, когда ответ идёт спросившему как есть: ответ машины или её отказ тем же словом. */
export async function relay(w: To, fleet: string, trace: string, from: string, frame: Record<string, unknown> & { type: string; to: string }): Promise<unknown> {
  const r = await send(w, fleet, { ...frame, id: newId("r"), trace, from });
  if (r && !r.ok) throw new Refusal(r.error ?? "error", r.why ?? "");
  return r?.result;
}

/** Машина, которую служба просит о своём: на связи, с Host — машина для скриптов его не держит — и своя: заказанной
 *  ни памяти проекта, ни входа аккаунта не отдают, она уснёт посреди просьбы. Владелец машины — админ флота или из круга circle: кому, кроме
 *  админов, эта просьба видна. Первой — та, что подошла под first; иначе та, что дольше всех на связи. Читается картина флота в момент вопроса.
 *  Ни одной — отказ offline со словами why. */
export async function standing(w: To, fleet: string, circle: readonly string[], first: (machine: string) => boolean, why: string): Promise<string> {
  const [machines, admins] = await within(Promise.all([w.platform.machines(fleet), w.platform.admins(fleet)]), CALL_MS, "платформа не назвала машины");
  const up = machines.filter((m) => m.online && !m.kind && (circle.includes(m.owner) || admins.includes(m.owner))).sort((a, b) => a.since - b.since);
  const m = up.find((x) => first(x.name)) ?? up[0];
  if (!m) throw new Refusal("offline", why);
  return `@${m.name}`;
}

/** Слова о самой машине, а не отказ тому, о чём просили: её нет на связи, она спит или останавливается, молчит, на ней нет посредника. Просьба цела — её повторяют, с тем же номером. */
const AWAY = new Set(["offline", "timeout", "asleep", "shutting_down", "no_proxy"]);
/** Запрос машине от имени службы from. Исходов три: взяла, отказала словом, ответа о самой просьбе нет (away). */
export async function ask(w: To, fleet: string, trace: string, from: string, frame: Record<string, unknown> & { type: string; to: string }): Promise<{ ok: true; result?: unknown } | { ok: false; why: string; away?: true }> {
  const id = newId("r"), r = await send(w, fleet, { ...frame, id, trace, from }).catch((e: unknown): Reply => (e instanceof Refusal ? fail(id, e.word, e.why) : fail(id, "timeout", errFields(e).why ?? String(e))));
  return !r || r.ok ? { ok: true, result: r?.result } : { ok: false, why: `${r.error}${r.why ? `: ${r.why}` : ""}`, ...(AWAY.has(r.error ?? "") ? { away: true } : {}) };
}

/** Команда определения на её машине от имени from: проверка проекта, мера числа, команда срока. Ответ — итог запуска, чем он кончился словами (end) и непустые
 *  строки вывода; машина не ответила — why. */
export async function ran(w: Pick<Outside, "platform">, fleet: string, trace: string, from: string, c: Command): Promise<{ why: string } | { word: "pass" | "early" | "fail"; end: string; out: string[]; /** вывод целиком */ raw: string; /** исход словами: у «нет» — чем кончилась и конец вывода */ text: string }> {
  const r = await ask(w, fleet, trace, from, { type: "shell.run", ...checkRun(c) });
  if (!r.ok) return { why: r.why };
  const got = r.result as { state: string; code?: number; out?: string }, is = checkOutcome(c, got);
  return { ...is, raw: (got.out ?? "").trim(), end: got.state === "timeout" ? `не уложилась в ${c.for}` : got.state === "failed" || got.state === "done" ? `код ${got.code}` : got.state, out: (got.out ?? "").trim().split("\n").map((l) => l.trim()).filter(Boolean) };
}
/** Сколько первых строк вывода и сколько знаков каждой идёт словами. */
const LINES = 5, CHARS = 200;
/** Первые строки вывода одной строкой. */
export const told = (out: string[]): string => out.slice(0, LINES).map((l) => (l.length > CHARS ? `${l.slice(0, CHARS)}…` : l)).join(" · ");
