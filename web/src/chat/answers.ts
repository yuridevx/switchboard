// Вопрос сессии человеку — чистая часть: какие вопросы внутри, как называются кнопки и что уходит ответом. Формы ответа — те, что читает Host.
import { ACTION_WORD, type Ask, ASK_ACTIONS, askActions, type AskAction, personOf } from "@sb/protocol";
import { nameIn, shortPerson } from "../lib/names.tsx";

export type Q = { question: string; header?: string; multi: boolean; options: Array<{ label: string; about?: string }> };

/** Вопросы внутри: у AskUserQuestion их может быть несколько — они лежат во вводе инструмента; иначе один, из самой строки. */
export function questionsOf(ask: Ask): Q[] {
  const raw = (ask.input as { questions?: Array<{ question?: string; header?: string; multiSelect?: boolean; options?: Array<{ label?: string; description?: string }> }> } | undefined)?.questions;
  if (ask.kind === "question" && Array.isArray(raw) && raw.length) {
    return raw.map((q) => ({ question: q.question ?? "", ...(q.header ? { header: q.header } : {}), multi: !!q.multiSelect, options: (q.options ?? []).map((o) => ({ label: o.label ?? "", ...(o.description ? { about: o.description } : {}) })) }));
  }
  return [{ question: ask.text, ...(ask.title ? { header: ask.title } : {}), multi: !!ask.multi, options: ask.options ?? [] }];
}

/** Ответ на вопросы: каждому вопросу — его текст ответа; несколько выбранных — через запятую. */
export function questionAnswer(qs: Q[], picked: string[][]): { answers: Record<string, string> } {
  return { answers: Object.fromEntries(qs.map((q, i) => [q.question, (picked[i] ?? []).join(", ")])) };
}
/** Что показать человеку как «отвечено». */
export const questionSaid = (picked: string[][]): string => picked.map((p) => p.join(", ")).filter(Boolean).join("; ");

/** Ответ на разрешение и план: действие и причина отказа. */
export const actionAnswer = (action: AskAction, message?: string): { action: AskAction; message?: string } => ({ action, ...(action === "deny" && message?.trim() ? { message: message.trim() } : {}) });

/** Как назвать того, кто видит вопрос или ответил: своё устройство — «вы», чужое — его имя, сессия — позывной. */
const whoWord = (addr: string, me?: string): string => {
  const person = personOf(addr);
  if (!person) return addr;
  const device = nameIn(addr);
  if (me && person === me) return device ? `вы (${device})` : "вы";
  return `${device} ${shortPerson(person)}`.trim();
};

/** «Вопрос видят: …» — адресат вопроса и те, кто смотрел сессию, когда он задан; никого — пусто. */
export function seenWord(ask: Pick<Ask, "to" | "seen">, me?: string): string {
  const all = [...new Set([...(ask.to ? [ask.to] : []), ...(ask.seen ?? [])])];
  // «вы» — первым и один раз, даже если устройств несколько
  const mine = all.filter((a) => me && a.endsWith(me));
  const others = all.filter((a) => !mine.includes(a)).map((a) => whoWord(a, me));
  const names = [...(mine.length ? [mine.length > 1 ? `вы (${mine.map(nameIn).filter(Boolean).join(", ")})` : whoWord(mine[0], me)] : []), ...others];
  return names.length ? `Вопрос видят: ${names.join(", ")}` : "";
}

/** Отвеченный вопрос для карточки ленты: по каждому вопросу — варианты и что выбрано; свой ответ встаёт вариантом в конец. q — вопрос, как он был задан (поле asked.q отметки разговора answer). */
export function askedOf(q: Ask, answer: unknown): Array<{ question: string; options: string[]; chosen: string[] }> {
  const a = answer as { answers?: Record<string, string>; action?: string; message?: string } | string | undefined;
  if (q.kind === "permission" || q.kind === "plan") {
    const words = ACTION_WORD[q.kind];
    const act = typeof a === "object" ? a?.action : a;
    const said = act === "allow" || act === "allow_always" || act === "deny" ? words[act] : "";
    const why = typeof a === "object" && a?.message ? `${said}: ${a.message}` : said;
    // выбранное стоит на карточке всегда: «разрешать всегда» могло прийти и на вопрос, который его не предлагал
    const offered = askActions(q);
    return [{ question: q.text, options: ASK_ACTIONS.filter((x) => offered.includes(x) || x === act).map((x) => (words[x] === said ? why : words[x])), chosen: why ? [why] : [] }];
  }
  if (q.kind !== "question") return [];
  return questionsOf(q).map((x) => {
    const raw = typeof a === "string" ? a : (a?.answers?.[x.question] ?? "");
    const labels = x.options.map((o) => o.label);
    // несколько выбранных пришли через запятую; чего нет среди вариантов — свой ответ
    const picked = labels.filter((l) => raw === l || raw.split(", ").includes(l));
    const own = picked.length ? raw.split(", ").filter((p) => p && !labels.includes(p)).join(", ") : raw;
    const chosen = [...picked, ...(own && !picked.includes(own) ? [own] : [])];
    return { question: x.question, options: [...labels, ...chosen.filter((c) => !labels.includes(c))], chosen };
  });
}

/** Итог вопроса словами: кто ответил и чем — из отметки разговора answer. */
export function askOutcome(e: { kind?: string; by?: string; answer?: unknown; via?: string }, me?: string): { text: string; dim: string } {
  const a = e.answer as { answers?: Record<string, string>; action?: string; message?: string } | string | undefined;
  if (a === "cancelled") return { text: "вопрос снят", dim: "" };
  const words = ACTION_WORD[e.kind === "plan" ? "plan" : "permission"];
  const said = typeof a === "string" ? a
    : a?.answers ? Object.values(a.answers).filter(Boolean).join("; ")
    : a?.action === "allow" || a?.action === "allow_always" || a?.action === "deny" ? (e.kind === "permission" || e.kind === "plan" ? words[a.action].toLowerCase() : a.action) + (a.message ? `: ${a.message}` : "")
    : a?.action === "accept" ? (e.kind === "form" ? "форма заполнена" : "готово")
    : a?.action === "decline" ? "отказ" : a?.action === "cancel" ? "закрыто" : "";
  const who = e.by ? whoWord(e.by, me) : "";
  return { text: `отвечено${said ? `: ${said}` : ""}`, dim: [who, e.via === "push" ? "из уведомления" : ""].filter(Boolean).map((x) => ` · ${x}`).join("") };
}
