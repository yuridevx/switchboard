// Люди и работа проекта: слово человека, которое приводит сессия, ключи из его слов, зов на его устройства. Одно на обе модели.
import { errFields, kindOf, Refusal, sealed, type SessionRow, type WordAt } from "@sb/protocol";
import type { Ctx, Env, Outside } from "../../env.ts";
import { peopleIn } from "../../project.ts";
import { cited } from "../analytics/contract.ts";
import { sendTo } from "../reach/contract.ts";
import { keep } from "../secrets/contract.ts";

/** Слово человека: кто сказал и где — из записи истории флота, а не из вызова: строка встаёт от его имени. Его фразы в работе нет: смысл с контекстом пишет
 *  сессия, фраза остаётся в разговоре, и на неё ведёт ref. sessions — картина всего флота; mine — разговор спросившей: сказал не ей — его называет word. */
export async function spoken(ctx: Ctx, sessions: SessionRow[], project: string, word: WordAt | undefined, mine: string | undefined, where: string): Promise<{ by: string; words: string; ref: string } | undefined> {
  if (!word) return undefined;
  const session = word.session ?? mine;
  if (!session) throw new Refusal("bad_input", "word: назовите session — кому человек это сказал");
  const said = await cited(ctx, sessions, project, { session, text: word.text }, `Строку от имени человека ${where} пишет только его сообщение; пересказ — своей строкой (line)`);
  return { by: said.who, words: said.words, ref: `сообщение ${said.id} в разговоре ${session}` };
}
/** Слова человека — без ключей, как в разговоре: ключ — в сейф проекта, на его месте имя. Слова сессий полны хэшей и номеров, их не смотрят. */
export const keyless = <T>(ctx: Ctx, project: string, words: T, where: string): Promise<T> => (["person", "device"].includes(kindOf(ctx.who.addr) ?? "")
  ? sealed(words, ({ value, about, name }) => keep(ctx, { project, values: { [name]: value }, vars: { [name]: "Ключ" }, about: `${about}: из слов человека ${where}` })) : Promise.resolve(words));

/** Позвать людей проекта на их устройства, каждого один раз; but — кому не слать: сам положил. Не ушло — строка журнала. */
export async function summon({ env, w, fleet, project }: { env: Env; w: Outside; fleet: string; project: string }, call: string[] | undefined, note: { title: string; text: string; kind: string; subject: string; path: string }, but?: string): Promise<void> {
  for (const to of (await peopleIn(w, fleet, project, call)).filter((x) => x !== but)) {
    const miss = (why: Record<string, unknown>) => w.log.warn("человек не позван", { fleet, project, to, subject: note.subject, ...why });
    await sendTo({ env, fleet, platform: w.platform, fetch: w.fetch, log: w.log }, { to, ...note, force: true }).then((r) => void (r.devices.length || miss({ why: "устройств нет" })), (e: unknown) => miss(errFields(e)));
  }
}
