// Пробы аккаунтов: расход аккаунта вне флота виден только в ответе провайдера, поэтому аккаунт, о котором флот давно не слышал, посредник спрашивает сам.
// Аккаунт Claude называет окна заголовками любого ответа: посредник заводит разовый запуск, привязанный к аккаунту, и просит Host запустить
// программу модели (кадр proxy.probe) — её вызов идёт через дверь названным аккаунтом и ни на какой другой не уходит.
// Аккаунт Antigravity и Kimi называет окна только ответом на запрос квоты: его посредник шлёт сам, токеном аккаунта; лимит запрос не тратит.
// Аккаунт ChatGPT называет окна заголовками ответа на вызов модели, а вызов тратит лимит: его посредник не пробует.
// Когда: обход раз в ROUND_MS и слово Host «обновить лимиты» (тогда — аккаунты, чьи окна старше часа нажатия).
// Выбывший аккаунт (вход не принят) пробуется тоже: «обновить лимиты» — любой; обход — раз в RETRY_MS тот, который закрыл сам
// провайдер: его вход цел, и после оплаты или подтверждения он отвечает снова. Ответил — служба снимает выбытие (answer.ts). Вернула его запись ключа — проба сразу.
import { randomUUID } from "node:crypto";
import { ACCOUNT_SHUT, ANTIGRAVITY, BASE_OF, KIND_WORD, proxyProbe, reachable, READ_MS, RUN_MS, say, type AccountKind, type Ladder, type LadderAccount, type LimitWindow, type Logger, type Timer, WINDOWS } from "@sb/protocol";
import type { Channel } from "./channel.ts";
import type { Known } from "./door.ts";
import type { Keys } from "./keys.ts";
import type { Ladders } from "./ladder.ts";
import { shutWord } from "./limits.ts";
import type { Secrets } from "./secret.ts";
import { once, refusalText } from "./upstream.ts";

/** Обход: раз в этот срок пробуются аккаунты, о которых флот столько же ничего не слышал, — открытые и закрытые: сброс лимитов человеком
 *  иначе не заметить до прежнего часа. */
export const ROUND_MS = 600_000;
/** Как часто обход пробует аккаунт, который закрыл сам провайдер. Час отказа — один на флот: пробует одна машина. */
export const RETRY_MS = 3_600_000;

type Quota = {
  /** что и чем спрашивают; вход аккаунта в заголовок ставит сам запрос */
  path: string; method: string; headers?: Record<string, string>; body?: string;
  /** ответ → окна: имя, потраченная доля и час сброса, как их назвал провайдер */
  read(j: any): Array<{ name?: unknown; used: number; resets?: string }>;
};
/** Запрос квоты по виду аккаунта: у остальных видов окна — в ответах модели. */
const QUOTA = {
  gemini: {
    path: "/v1internal:retrieveUserQuotaSummary", method: "POST", headers: { "content-type": "application/json", "user-agent": ANTIGRAVITY.agent }, body: JSON.stringify({ project: ANTIGRAVITY.project }),
    read: (j) => (j.groups ?? []).flatMap((g: any) => g.buckets ?? []).map((b: any) => ({ name: b.bucketId, used: 1 - b.remainingFraction, resets: b.resetTime })),
  },
  // месяц подписки один на все продукты Kimi: выбран он — стоит и код. Доля кода в нём (limit_month_code) — не свой лимит
  kimi: {
    path: "/v1/usages", method: "GET",
    read: (j) => Object.entries({ [WINDOWS.kimi.five]: j.usages?.limit_5h, [WINDOWS.kimi.long]: j.usages?.limit_month_total }).map(([name, w]) => ({ name, used: w?.used_ratio, resets: w?.reset_time })),
  },
} satisfies Partial<Record<AccountKind, Quota>>;
/** Вид, чьи окна называет запрос квоты. */
export type Quoted = keyof typeof QUOTA;

/** shift — сдвиг первого обхода, свой у машины: посредники флота стартуют разом, а пробовать аккаунт должна одна. */
export function probes(o: { known: Known; secrets: Secrets; ladder: Ladders; keys: Keys; send: Channel["send"]; clock: Timer; now(): number; log: Logger; shift: number }) {
  /** идущие пробы Claude: на аккаунт — одна, номер её разового запуска */
  const going = new Map<string, string>();
  /** идущие запросы квоты */
  const asking = new Map<string, Promise<void>>();
  /** окна, которые последний ответ о квоте назвал выбранными: строка журнала — на перемену, а не на каждый ответ */
  const shut = new Map<string, Set<string>>();
  let round: unknown;
  let stopped = false;

  /** Окна аккаунта запросом квоты: запрос на аккаунт — один. Пришёл второй, пока первый идёт, — ждёт его же ответа: отказанный вызов выбирает
   *  следующий аккаунт по лестнице, где закрытие уже названо. spent — окно, которое назвал выбранным сам отказ; project — чьей сессии отказали. */
  function quota(kind: Quoted, name: string, spent?: string, project?: string): Promise<void> {
    const own = asking.get(name);
    if (own || stopped) return own ?? Promise.resolve();
    const p = windows(kind, name, spent, project).finally(() => asking.delete(name));
    asking.set(name, p);
    return p;
  }

  /** Окно, выбранное по слову отказа, выбрано и тогда, когда число квоты его ещё не догнало: иначе вызов вернулся бы на тот же аккаунт. */
  async function windows(kind: Quoted, name: string, spent?: string, project?: string): Promise<void> {
    const q: Quota = QUOTA[kind], who = KIND_WORD[kind];
    try {
      const key = await o.keys.take(name), t = o.now();
      // запрос идёт токеном аккаунта — тем же путём, что его вызовы: через прокси аккаунта, если он задан
      const { status, body } = await once(`${(key.base ?? BASE_OF[kind]).replace(/\/+$/, "")}${q.path}`, { method: q.method, headers: { ...q.headers, authorization: `Bearer ${key.value}` }, ...(q.body ? { body: Buffer.from(q.body) } : {}), proxy: key.proxy },
        READ_MS, `${who} не ответил о квоте за ${READ_MS / 1000} с`, o.clock);
      const no = status < 200 || status > 299 ? refusalText({}, Buffer.from(body)) : undefined, words = no ? `: ${no}` : "";
      if (status === 401 || (status === 403 && ACCOUNT_SHUT.test(words))) {
        o.keys.refused(name, key.tail);
        const out = o.ladder.current()?.accounts.find((a) => a.name === name)?.ok === false;
        o.log[out ? "warn" : "error"]("account.token", { account: name, probe: true, word: "bad_token", why: `${name}: ${who} не принял вход аккаунта (${status})${words}` });
        return await o.ladder.report(name, {}, { dead: { tail: key.tail, ...(project ? { project } : {}), ...(no ? { why: no } : {}) } });
      }
      if (status < 200 || status > 299) throw new Error(`${who} ответил о квоте ${status}${words}`);
      const fresh: Record<string, LimitWindow> = {};
      for (const w of q.read(JSON.parse(body))) {
        if (typeof w.name === "string" && Number.isFinite(w.used)) fresh[w.name] = { used: w.name === spent ? 1 : Math.max(0, w.used), resets: w.resets ? Date.parse(w.resets) || 0 : 0, at: t };
      }
      if (!Object.keys(fresh).length) throw new Error(`в ответе ${who} о квоте нет окон`);
      const was = shut.get(name), full = Object.entries(fresh).filter(([, w]) => w.used >= 1);
      shut.set(name, new Set(full.map(([n]) => n)));
      for (const [n, w] of full) if (!was?.has(n)) o.log.info("account.closed", { account: name, kind: n, why: shutWord(name, n, w.resets) });
      await o.ladder.report(name, fresh, { ok: true });
    } catch (e) {
      o.log.warn("probe", { account: name, why: `квота ${name}: ${say(e)}` });
    }
  }

  /** Проба аккаунта Claude: разовый запуск, привязанный к аккаунту, живёт RUN_MS; программу модели запускает Host. Канала нет — пробы нет. */
  function run(name: string): void {
    if (going.has(name) || stopped) return;
    const id = `r-${randomUUID()}`;
    if (!o.send(proxyProbe, { run: id, secret: o.secrets.of(id), account: name })) return;
    going.set(name, id);
    o.known.runs.set(id, { account: name });
    o.clock.setTimeout(() => (o.known.runs.delete(id), going.get(name) === id && going.delete(name)), RUN_MS);
  }

  /** Проба по виду аккаунта: у ChatGPT её нет. */
  const PROBE: Record<AccountKind, (name: string) => void> = { claude: run, gemini: (name) => void quota("gemini", name), kimi: (name) => void quota("kimi", name), chatgpt: () => {} };
  const probe = (a: LadderAccount) => PROBE[a.kind](a.name);
  /** Ресурс, недоступный ни одному проекту или выключенный во всех каналах, не пробуется: вне пулов он не трогается. */
  const used = (l: Ladder, a: LadderAccount) => reachable(l, a.name) && Object.values(a.channels).some((c) => c.mode !== "off");
  /** Лестница читается заново, и пробуются аккаунты, чьи окна флот видел раньше часа at: что другая машина уже спросила, второй раз не спрашивается.
   *  Выбывший — по часу его последнего отказа: слово человека (round нет) пробует любой, отказавший раньше at; обход — того, который
   *  закрыл сам провайдер, раз в RETRY_MS. */
  async function stale(at: number, round = false): Promise<void> {
    await o.ladder.fresh();
    const l = o.ladder.current(), t = o.now();
    for (const a of l?.accounts ?? []) {
      const due = a.ok ? a.seenAt < at : round ? ACCOUNT_SHUT.test(a.why ?? "") && (a.refusedAt ?? 0) < t - RETRY_MS : (a.refusedAt ?? 0) < at;
      if (due && used(l!, a)) probe(a);
    }
  }
  function rounds(ms: number): void {
    if (stopped) return;
    round = o.clock.setTimeout(() => (void stale(o.now() - ROUND_MS, true), rounds(ROUND_MS)), ms);
    (round as { unref?: () => void }).unref?.();
  }

  return {
    quota,
    stale,
    /** Лестница сменилась: аккаунт вернулся в выбор, а флот после отказа его не слышал — выбытие сняла запись ключа, а не ответ провайдера. Проба сразу. */
    returned(next: Ladder, was: Ladder | null): void {
      for (const a of next.accounts) {
        const b = was?.accounts.find((x) => x.name === a.name);
        if (a.ok && b && !b.ok && a.seenAt < (b.refusedAt ?? 0) && used(next, a)) probe(a);
      }
    },
    /** Аккаунт ответил вызову пробы: окна сообщены — проба кончена, следующее «обновить лимиты» пробует его снова, не дожидаясь конца запуска. */
    answered(name: string): void {
      going.delete(name);
    },
    /** Обход идёт с первого открытия канала: пока Host посредником не пользуется, сессий у него нет и пробовать аккаунты незачем. */
    start(): void {
      if (round === undefined) rounds(o.shift % ROUND_MS);
    },
    stop(): void {
      stopped = true;
      o.clock.clearTimeout(round);
    },
  };
}
