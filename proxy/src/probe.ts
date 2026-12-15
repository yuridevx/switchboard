// Пробы аккаунтов: расход аккаунта вне флота виден только в ответе провайдера, поэтому аккаунт, о котором флот давно не слышал, посредник спрашивает сам.
// Аккаунт Claude называет окна заголовками любого ответа: посредник заводит разовый запуск, привязанный к аккаунту, и просит Host запустить
// программу модели (кадр proxy.probe) — её вызов идёт через дверь названным аккаунтом и ни на какой другой не уходит.
// Аккаунт Antigravity называет окна только ответом на запрос квоты: его посредник шлёт сам, токеном аккаунта; лимит запрос не тратит.
// Аккаунт ChatGPT называет окна заголовками ответа на вызов модели, а вызов тратит лимит: его посредник не пробует.
// Когда: обход раз в ROUND_MS и слово Host «обновить лимиты» (тогда — аккаунты, чьи окна старше часа нажатия).
// Выбывший аккаунт (вход не принят) пробуется тоже: «обновить лимиты» — любой; обход — раз в RETRY_MS тот, чью организацию провайдер не пускал:
// его вход цел, и после оплаты он отвечает тем же токеном. Ответил — служба снимает выбытие (answer.ts). Вернула его запись ключа — проба сразу.
import { randomUUID } from "node:crypto";
import { ANTIGRAVITY, LIMIT_WORD, proxyProbe, reachable, within, READ_MS, RUN_MS, type AccountKind, type Ladder, type LadderAccount, type LimitWindow, type Logger, type Timer } from "@sb/protocol";
import { ORG_BARRED } from "./answer.ts";
import type { Channel } from "./channel.ts";
import type { Known } from "./door.ts";
import { say } from "./fleet.ts";
import type { Keys } from "./keys.ts";
import type { Ladders } from "./ladder.ts";
import type { Secrets } from "./secret.ts";
import { send, textOf } from "./upstream.ts";

/** Обход: раз в этот срок пробуются аккаунты, о которых флот столько же ничего не слышал, — открытые и закрытые: сброс лимитов человеком
 *  иначе не заметить до прежнего часа. */
export const ROUND_MS = 600_000;
/** Как часто обход пробует аккаунт, чью организацию провайдер не пускает. Час отказа — один на флот: пробует одна машина. */
export const RETRY_MS = 3_600_000;
const clock = (t: number) => new Date(t).toTimeString().slice(0, 5);

/** shift — сдвиг первого обхода, свой у машины: посредники флота стартуют разом, а пробовать аккаунт должна одна. */
export function probes(o: { known: Known; secrets: Secrets; ladder: Ladders; keys: Keys; send: Channel["send"]; clock: Timer; now(): number; log: Logger; shift: number }) {
  /** идущие пробы: на аккаунт — одна; у пробы Claude — номер её разового запуска */
  const going = new Map<string, string>();
  let round: unknown;
  let stopped = false;

  /** Окна аккаунта Antigravity: имя окна — как у Google, доля — потраченное. */
  async function quota(name: string): Promise<void> {
    if (going.has(name) || stopped) return;
    going.set(name, "");
    try {
      const key = await o.keys.take(name), t = o.now();
      type Quota = { groups?: Array<{ buckets?: Array<{ bucketId?: string; resetTime?: string; remainingFraction?: number }> }> };
      // предел — на весь запрос вместе с телом; к пределу и после ответа запрос снят
      // запрос идёт токеном аккаунта — тем же путём, что его вызовы: через прокси аккаунта, если он задан
      const ac = new AbortController();
      const ask = async () => {
        const up = await send(`${(key.base ?? ANTIGRAVITY.base).replace(/\/+$/, "")}/v1internal:retrieveUserQuotaSummary`, { method: "POST", headers: { "content-type": "application/json", "user-agent": ANTIGRAVITY.agent, authorization: `Bearer ${key.value}` }, body: Buffer.from(JSON.stringify({ project: ANTIGRAVITY.project })), signal: ac.signal, decode: true, proxy: key.proxy });
        const text = await textOf(up);
        return { status: up.status, body: up.status >= 200 && up.status < 300 ? (JSON.parse(text) as Quota) : undefined };
      };
      const { status, body: j } = await within(ask(), READ_MS, `Antigravity не ответил о квоте за ${READ_MS / 1000} с`, o.clock).finally(() => ac.abort());
      if (status === 401) {
        o.keys.refused(name, key.tail);
        o.log.error("account.token", { account: name, probe: true, word: "bad_token", why: `${name}: Antigravity не принял вход аккаунта (401)` });
        return await o.ladder.report(name, {}, { dead: { tail: key.tail } });
      }
      if (!j) throw new Error(`Antigravity ответил о квоте ${status}`);
      const fresh: Record<string, LimitWindow> = {};
      for (const b of (j.groups ?? []).flatMap((g) => g.buckets ?? [])) {
        if (typeof b.bucketId !== "string" || typeof b.remainingFraction !== "number") continue;
        fresh[b.bucketId] = { used: Math.max(0, 1 - b.remainingFraction), resets: b.resetTime ? Date.parse(b.resetTime) || 0 : 0, at: t };
      }
      if (!Object.keys(fresh).length) throw new Error("в ответе Antigravity о квоте нет окон");
      for (const [n, w] of Object.entries(fresh)) if (w.used >= 1) o.log.warn("account.closed", { account: name, kind: n, why: `${name}: ${LIMIT_WORD[n] ?? n} выбрано${w.resets ? ` — закрыто до ${clock(w.resets)}` : ""}` });
      await o.ladder.report(name, fresh, { ok: true });
    } catch (e) {
      o.log.warn("probe", { account: name, why: `квота ${name}: ${say(e)}` });
    } finally {
      going.delete(name);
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
  const PROBE: Record<AccountKind, (name: string) => void> = { claude: run, gemini: (name) => void quota(name), chatgpt: () => {} };
  const probe = (a: LadderAccount) => PROBE[a.kind](a.name);
  /** Ресурс, недоступный ни одному проекту или выключенный во всех каналах, не пробуется: вне пулов он не трогается. */
  const used = (l: Ladder, a: LadderAccount) => reachable(l, a.name) && Object.values(a.channels).some((c) => c.mode !== "off");
  /** Лестница читается заново, и пробуются аккаунты, чьи окна флот видел раньше часа at: что другая машина уже спросила, второй раз не спрашивается.
   *  Выбывший — по часу его последнего отказа: слово человека (round нет) пробует любой, отказавший раньше at; обход — того, чью организацию
   *  провайдер не пускал, раз в RETRY_MS. */
  async function stale(at: number, round = false): Promise<void> {
    await o.ladder.fresh();
    const l = o.ladder.current(), t = o.now();
    for (const a of l?.accounts ?? []) {
      const due = a.ok ? a.seenAt < at : round ? ORG_BARRED.test(a.why ?? "") && (a.refusedAt ?? 0) < t - RETRY_MS : (a.refusedAt ?? 0) < at;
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
