// Ответ провайдера на вызов аккаунтом: окна лимитов — службе ключей, вид отказа — в вердикт. Лимит или негодный вход — тот же вызов уходит
// на следующий аккаунт; короткая пауза, разовый 404 Google и вход, который служба уже сменила, — один повтор на том же; остальное отдаётся программе модели как есть.
// Закрытие аккаунта посредник узнаёт из ответа службы на своё же сообщение об отказе, поэтому перед следующим аккаунтом он этот ответ ждёт —
// не дольше предела запроса к службе: служба молчит — вызов уходит на следующий аккаунт по последней лестнице.
import { ACCOUNT_SHUT, CHATGPT, GEMINI, KIND_WORD, LIMIT_WORD, PROBED, WINDOWS, type AccountKind, type Logger } from "@sb/protocol";
import type { Keys } from "./keys.ts";
import type { Ladders } from "./ladder.ts";
import { closed, credits, FABLE, FIVE, read, refusalHeaders, shutWord, told, WEEK, type Headers } from "./limits.ts";
import type { Quoted } from "./probe.ts";
import { AUTH_DOWN } from "./upstream.ts";

/** Что делать с ответом: отдать программе модели; послать тот же вызов на следующий аккаунт (paused — этот не закрыт, а просит подождать); подождать ms и повторить на том же — его нынешним значением. */
export type Verdict = { act: "pass" } | { act: "next"; paused?: true } | { act: "wait"; ms: number };
/** Вызов аккаунтом: tail — версия значения, которой он ушёл; project — проект сессии; who — чей вызов, для строки журнала. */
export type Sent = { account: string; kind: AccountKind; tail: string; project?: string; who: Record<string, unknown> };
/** refusal — слова отказа провайдера из тела ответа; mends — с этим отказом харнес справляется сам. */
export type Answered = { status: number; headers: Headers; waited: boolean; refusal?: string; mends?: boolean; line: Record<string, unknown> };

/** Короткая пауза провайдера: ждём не дольше. */
const THROTTLE_MAX_S = 60;
/** Перед повтором вызова, которому Google отказал разово — 404 либо «аккаунт закрыт»: своего срока провайдер не называет. */
const LOST_MS = 1000;
const KIND: Record<string, string> = { [WEEK]: "week", [FABLE]: "fable", [FIVE]: "five_hour" };
/** Отказ «этим входом нельзя»: 401 либо 403, которым провайдер закрыл сам аккаунт (ACCOUNT_SHUT) вида с пробой: иначе вернуть его нечем. Прочие 403 — отказ вызову, а не входу: они отдаются программе модели как есть. 401 ChatGPT со словами сбоя сервера входа
 *  OpenAI (AUTH_DOWN) — сбой сервера: аккаунт остаётся в выборе. */
const barred = (kind: AccountKind, r: Answered) => (r.status === 401 && !(kind === CHATGPT && AUTH_DOWN.test(r.refusal ?? ""))) || (r.status === 403 && PROBED[kind] && ACCOUNT_SHUT.test(r.refusal ?? ""));

/** Отказ «лимит выбран» вида, который часа сброса в нём не называет: окна спрашивает запрос квоты. Antigravity не называет и окна. Kimi называет его
 *  словами, а статус бывает и 429, и 403 (справка Kimi Code и сообщения клиентов, 24 дек. 2026); его же 429 без этих слов — много вызовов сразу. */
const SPENT: Record<Quoted, (r: Answered) => { window?: string } | undefined> = {
  gemini: (r) => (r.status === 429 ? {} : undefined),
  kimi: (r) => ((r.status === 429 || r.status === 403) && /usage limit/i.test(r.refusal ?? "") ? { window: WINDOWS.kimi[/5-hour/i.test(r.refusal!) ? "five" : "long"] } : undefined),
};

export function answers(o: { ladder: Ladders; keys: Keys; quota(kind: Quoted, name: string, spent?: string, project?: string): Promise<void>; now(): number; log: Logger }) {
  /** Окна, которые аккаунт в последнем успешном ответе назвал выбранными: строка журнала пишется на перемену, а не на каждый ответ. */
  const spent = new Map<string, string>();
  return async function seen(c: Sent, r: Answered): Promise<Verdict> {
    const t = o.now(), name = c.account, fresh = read(c.kind, r.headers, t);
    const req = r.headers["request-id"];
    // номер запроса провайдера — в строке вызова: по нему вызов находят у провайдера
    // справочный запрос программы (настройки, каталог, вход) прошёл — строки нет: их больше, чем вызовов модели; отказ виден у любого
    const line = (kind?: string) => (r.status >= 400 || r.line.model !== undefined) && o.log[r.status < 400 || r.mends ? "info" : "warn"]("call", { ...c.who, ...r.line, ...(typeof req === "string" ? { req } : {}), account: name, ...(kind ? { kind } : {}), ...(r.status >= 400 ? { headers: refusalHeaders(r.headers) } : {}) });
    const out = o.ladder.current()?.accounts.find((a) => a.name === name && a.tail === c.tail)?.ok === false;
    const quoted = c.kind in SPENT ? (c.kind as Quoted) : undefined;
    if (quoted && r.status === 403 && ACCOUNT_SHUT.test(r.refusal ?? "")) {
      // Google закрывает аккаунт и разово, на один вызов: соседние вызовы проходят (прод, 13–27 дек.: 15 из 20). Судья — запрос квоты: закрытому он
      // отказывает тоже и сам объявляет его выбывшим; открытому — один повтор на том же
      line("shut");
      await o.quota(quoted, name, undefined, c.project);
      return o.ladder.current()?.accounts.find((a) => a.name === name)?.ok === false ? { act: "next" } : r.waited ? { act: "next", paused: true } : { act: "wait", ms: LOST_MS };
    }
    if (barred(c.kind, r)) {
      // вход не принят: версия значения забыта, служба узнаёт «вход умер» с версией, которой ушёл вызов, проектом сессии и словами отказа провайдера
      line("token");
      o.keys.refused(name, c.tail);
      // выбывший аккаунт отказал пробе тем же: происшествие уже названо — строка тише
      o.log[out ? "warn" : "error"]("account.token", { account: name, ...c.who, word: "bad_token", why: `${name}: ${KIND_WORD[c.kind]} не принял вход аккаунта (${r.status})${r.refusal ? `: ${r.refusal}` : ""}` });
      await o.ladder.report(name, told(c.kind, fresh, r.status), { dead: { tail: c.tail, ...(c.project ? { project: c.project } : {}), ...(r.refusal ? { why: r.refusal } : {}) } });
      // служба ответила той же лестницей, где у аккаунта уже другой вход: вызов идёт им
      const now = o.ladder.current()?.accounts.find((a) => a.name === name);
      return now?.ok && now.tail !== c.tail && !r.waited ? { act: "wait", ms: 0 } : { act: "next" };
    }
    const spentNow = quoted && SPENT[quoted](r);
    if (spentNow) {
      // ответ о квоте и ответ службы вызов ждёт, как у Claude: следующий аккаунт выбирается по лестнице, где закрытие уже названо, — сессия
      // переходит, а не уходит одним вызовом к соседу
      line("limit");
      await o.quota(quoted, name, spentNow.window);
      return { act: "next" };
    }
    if (r.status === 429) {
      // закрытое окно Claude называет словом; ChatGPT — теми же заголовками, что и открытое: выбранное окно — числом
      const gpt = c.kind === CHATGPT, window = gpt ? undefined : closed(r.headers), after = Number(r.headers["retry-after"]);
      const shut: typeof fresh = window ? { [window.name]: { used: 1, resets: window.resets, at: t } } : gpt ? Object.fromEntries(Object.entries(fresh).filter(([, w]) => w.used >= 1)) : {}, names = Object.keys(shut);
      const short = after > 0 && after <= THROTTLE_MAX_S && !r.waited;
      // аккаунт уже отвечал сверх этих окон (кредиты ChatGPT), и провайдер назвал короткий срок — отказ не о них
      if (names.length && !(gpt && short && names.every((n) => spent.get(name)?.split(",").includes(n)))) {
        line(window ? KIND[window.name] : "limit");
        for (const n of names) o.log.info("account.closed", { account: name, ...c.who, kind: KIND[n] ?? n, why: shutWord(name, n, shut[n]!.resets) });
        await o.ladder.report(name, { ...fresh, ...shut });
        return { act: "next" };
      }
      // окно не выбрано, а провайдер назвал короткий срок — пауза и тот же вызов на том же аккаунте (факт дев-флота 17 дек.: ChatGPT,
      // «Codex is at capacity», retry-after 5–6 с при неделе 18 %). Повторный такой отказ идёт дальше
      line(short ? "throttle" : "concurrents");
      return short ? { act: "wait", ms: after * 1000 } : { act: "next", paused: true };
    }
    line(r.status === 529 ? "overloaded" : undefined);
    // Google разово отвечает 404 «Requested entity was not found», а следующий вызов тем же аккаунтом проходит (факт: прод, 14 за две недели,
    // 12 ходов оборвано). Ответа программе модели ещё не было, повторяется вызов, а не ход. Второй 404 подряд — отказ
    if (r.status === 404 && c.kind === GEMINI && !r.waited) return { act: "wait", ms: LOST_MS };
    const ok = r.status < 400;
    // провайдер ответил, а окно в этом же ответе назвал выбранным: его заголовки лимитов — в журнал, когда набор таких окон сменился;
    // пока он прежний, строки нет. Службе такое окно идёт по виду аккаунта; остаток кредитов — числом ресурса вместе с окнами
    if (ok) {
      const full = Object.keys(fresh).filter((k) => fresh[k]!.used >= 1).sort(), was = spent.get(name) ?? "";
      spent.set(name, full.join());
      if (full.length && full.join() !== was) o.log.warn("account.spent", { account: name, ...c.who, windows: full, headers: refusalHeaders(r.headers), why: `${name}: ${full.map((k) => LIMIT_WORD[k] ?? k).join(", ")} — всё потрачено, а провайдер ответил ${r.status}` });
    }
    if (ok && out) {
      // выбывший аккаунт ответил: служба узнаёт сразу и снимает выбытие — без нового токена. Ответ на запрос, посланный до отказа, его не снимет
      const left = credits(c.kind, r.headers);
      await o.ladder.report(name, told(c.kind, fresh, r.status), { ok: true, ...(left === undefined ? {} : { credits: left }) });
      if (o.ladder.current()?.accounts.find((a) => a.name === name)?.ok) o.log.info("account.back", { account: name, ...c.who, why: `${name}: ${KIND_WORD[c.kind]} снова принял вход аккаунта — аккаунт возвращается в выбор` });
    } else o.ladder.heard(name, told(c.kind, fresh, r.status), ok, ok ? credits(c.kind, r.headers) : undefined);
    return { act: "pass" };
  };
}
