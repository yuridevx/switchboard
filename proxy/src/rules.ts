// Правила замены текста запроса к модели: список — у службы правил (rewrite.get), движок — в договоре. Читаются при открытии канала с Host
// и по слову «правила изменились». Пока не прочитаны ни разу, вызов модели не уходит: без правил он унёс бы текст, который флот велел убрать.
import { compileRules, Refusal, rewriteGet, type Logger } from "@sb/protocol";
import { reader, say, type Fleet } from "./fleet.ts";

export type Rules = ReturnType<typeof rules>;

export function rules(o: { fleet: Fleet; log: Logger }) {
  let set: ReturnType<typeof compileRules> | null = null;
  const read = reader(
    async () => {
      const list = (await o.fleet(rewriteGet, {})).rules, next = compileRules(list);
      for (const [name, why] of Object.entries(next.flaws)) o.log.warn("rule", { word: "bad_rule", why: `${name}: ${why} — правило не применяется` });
      set = next;
      o.log.info("rules.read", { why: `правила замены прочитаны: ${list.length}` });
    },
    (e) => o.log.warn("rule", { word: "rules_unavailable", why: `rewrite.get: ${e.word ?? "offline"} — ${say(e)}: правила прежние` }),
  );
  return {
    changed: read.changed,
    /** Правила для вызова: прочитанные; не прочитаны ни разу — чтение сейчас, не удалось — отказ вызову. */
    async get(): Promise<ReturnType<typeof compileRules>> {
      if (!set) await read.ready().catch((e: Refusal) => { throw new Refusal("rules_unavailable", `rewrite.get: ${e.word ?? "offline"} — ${say(e)}`); });
      return set!;
    },
  };
}
