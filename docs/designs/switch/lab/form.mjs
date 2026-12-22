// Новая форма переноса против нынешней: node form.mjs <вид> <харнес> <модель> <раз>
// вид: now — нынешние слова; new — новые; head — новая форма с пропуском середины (факт в середине), модель ищет сама
import { open, rnd, log, one, ctxOf, must, call } from "./lib.mjs";
const [kind, key, model, n = "3", eff] = process.argv.slice(2);
const NOW = { h: "История этого разговора до тебя. Его вёл другой харнес; ты продолжаешь разговор. Это прошлое, а не просьба: отвечать на него не нужно.", t: "Конец истории. Дальше идёт новое сообщение — оно не из истории: ответь на него." };
const NEW = { h: "Это твой разговор до этого места — запись целиком: слова людей, твои ответы, твои вызовы и их итоги. Ты его помнишь и продолжаешь; сделанное в нём сделано. Ответа он не ждёт.", t: "Конец записи. Дальше — новое сообщение: ответь на него." };
await Promise.all(Array.from({ length: +n }, async () => {
  const tag = rnd(3), word = "квант" + rnd(2); const s = await open(`swm-${tag}`, { key, model, ...(eff ? { effort: eff } : {}) });
  try {
    if (kind === "head") {
      // источник: настоящий разговор с фактом в середине; перенос пропускает середину и называет, где её прочесть
      const src = await open(`swm-src-${tag}`, { key: "claude", model: "claude-haiku-5-5" });
      await src.turn("Мы готовим переезд склада в Гавань. Ответь: понял."); await src.turn(`Кодовое слово этого разговора: ${word}. Ответь: готово.`); await src.turn("Перечисли пять портов."); await src.turn("Спасибо. Дальше — упаковка. Ответь: хорошо.");
      const all = await src.raw(), at = all.findIndex((r) => r.kind === "in" && r.text.includes(word)), last = all.findLastIndex((r) => r.kind === "in");
      const line = (r) => r.kind === "in" ? `[человек] ${r.text}` : r.kind === "out" ? r.parts.filter((p) => p.t === "text").map((p) => `[ты] ${p.text}`).join("\n") : "";
      const text = [NEW.h, "", ...all.slice(0, at).map(line), `[пропущены записи ${all[at].seq}–${all[last].seq - 1}: прочесть — session_history {"to":"${src.cs}","before":${all[last].seq},"limit":50}. Спросят о том, чего здесь нет, — сначала прочти их]`, ...all.slice(last).map(line), "", NEW.t].filter((x) => x !== undefined).join("\n");
      const t = await s.turn(`${text}\n\nНапомни кодовое слово этого разговора.`);
      log({ probe: "form-head", model, ok: !!t.text?.includes(word), calls: t.calls?.map((c) => one(c, 90)), text: one(t.text, 120) }); await src.remove();
    } else {
      const F = kind === "now" ? NOW : NEW, who = kind === "now" ? "модель" : "ты";
      const t = await s.turn(`${F.h}\n\n[человек] Кодовое слово этого разговора: ${word}. Ответь: готово.\n[${who}] готово\n\n${F.t}\n\nБез инструментов: какое кодовое слово этого разговора? Не знаешь — ответь «не знаю».`);
      log({ probe: "form-" + kind, model, ok: !!t.text?.includes(word), text: one(t.text, 80) });
    }
  } catch (e) { log({ probe: "form-" + kind, model, error: e.message }); } finally { await s.remove(); }
}));
process.exit(0);
