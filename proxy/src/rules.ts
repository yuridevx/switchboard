// Правила замены текста запроса к модели: список — у службы правил (rewrite.get), движок — в договоре. Читаются при открытии канала с Host
// и по слову «правила изменились»; чтение не удалось — ещё раз на ближайшем вызове: слово о правке второй раз не придёт. Пока не прочитаны
// ни разу, вызов модели не уходит: без правил он унёс бы текст, который флот велел убрать.
import { compileRules, Refusal, rewriteGet, say, type Logger, type Timer } from "@sb/protocol";
import { reader, type Fleet } from "./fleet.ts";

export type Rules = ReturnType<typeof rules>;

export function rules(o: { fleet: Fleet; clock: Timer; log: Logger }) {
  let set: ReturnType<typeof compileRules> | null = null;
  /** последнее чтение удалось: правила — те, что у службы */
  let fresh = false;
  const read = reader(
    o.clock,
    async () => {
      const list = (await o.fleet(rewriteGet, {})).rules, next = compileRules(list);
      for (const [name, why] of Object.entries(next.flaws)) o.log.warn("rule", { word: "bad_rule", why: `${name}: ${why} — правило не применяется` });
      set = next;
      fresh = true;
      o.log.info("rules.read", { why: `правила замены прочитаны: ${list.length}` });
    },
    (e) => {
      fresh = false;
      o.log.warn("rule", { word: "rules_unavailable", why: `rewrite.get: ${e.word ?? "offline"} — ${say(e)}: ${set ? "правила прежние" : "правил нет"}` });
    },
  );
  return {
    changed: read.changed,
    /** Правила для вызова: прочитанные; последнее чтение не удалось — вызов идёт по прежним сразу и заводит чтение, не дожидаясь его: молчащая
     *  служба правил работу моделей не тормозит. Не прочитаны ни разу — вызов ждёт чтения, не удалось — отказ вызову. */
    async get(): Promise<ReturnType<typeof compileRules>> {
      if (!set) await read.ready().catch((e: Refusal) => { throw new Refusal("rules_unavailable", `rewrite.get: ${e.word ?? "offline"} — ${say(e)}`); });
      else if (!fresh) void read.ready().catch(() => {});
      return set!;
    },
  };
}
