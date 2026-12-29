// Лестница аккаунтов флота: факты, из которых посредник рассаживает сессии. Её считает служба ключей — посредник её только читает:
// при открытии канала с Host, по слову «ключи изменились» и в ближайший час «закрыт до». Окна лимитов из ответов провайдера посредник
// сообщает службе (keys.limits); ответ на сообщение — свежая лестница, ею он и пользуется: закрытие аккаунта он узнаёт из ответа на свой же отказ.
// Служба молчит — посредник работает по последней лестнице, в журнале строка.
import { KIND_WORD, keysLadder, keysLimits, Refusal, say, TIMER_MAX, type AccountKind, type InputOf, type Ladder, type LimitWindow, type Logger, type Timer } from "@sb/protocol";
import { reader, type Fleet } from "./fleet.ts";

/** Порог свежести: пока аккаунт отвечает, его окна сообщаются службе не реже — даже с прежними числами. Так флот знает, что окна свежие,
 *  и другая машина аккаунт не пробует. */
export const FRESH_MS = 120_000;

export type Ladders = ReturnType<typeof ladder>;
type Extra = Pick<InputOf<typeof keysLimits>, "ok" | "dead" | "credits">;

/** turned — лестница сменилась либо пришёл её час: хозяева ключей и мест сверяют своё. was — прежняя лестница. */
export function ladder(o: { fleet: Fleet; clock: Timer; now(): number; log: Logger; turned(next: Ladder, was: Ladder | null): void }) {
  let held: Ladder | null = null;
  let hour: unknown;
  let stopped = false;
  /** что и когда посредник последний раз сообщал об аккаунте: по этому видно, изменились ли числа */
  const sent = new Map<string, { at: number; windows: Record<string, { used: number; resets: number; over: boolean }> }>();

  /** Ближайший час «закрыт до»: в этот час лестница читается заново, и ждавшие сессии садятся — без новых ответов провайдера. Часа «остынет в»
   *  никто не ждёт: горячий аккаунт сессию не запирает, а прошедший час машина снимает сама при выборе. */
  function plan(): void {
    o.clock.clearTimeout(hour);
    if (!held || stopped) return;
    const t = o.now();
    const at = Math.min(...held.accounts.flatMap((a) => Object.values(a.channels)).filter((c) => c.mode !== "off").map((c) => c.until ?? 0).filter((at) => at > t), Infinity);
    if (Number.isFinite(at)) hour = o.clock.setTimeout(read.changed, Math.min(TIMER_MAX, at - t));
  }

  /** Лестница старее той, что уже есть, не применяется: ответы службы на два сообщения могут прийти не по порядку. */
  function apply(next: Ladder): void {
    if (stopped || (held && next.at < held.at)) return;
    const was = held;
    held = next;
    plan();
    o.turned(next, was);
  }

  const read = reader(
    o.clock,
    async () => {
      const next = await o.fleet(keysLadder, {});
      apply(next);
      o.log.info("ladder.read", { why: `лестница прочитана: аккаунтов ${next.accounts.length}` });
    },
    (e) => {
      o.log.warn("ladder", { word: e.word ?? "offline", why: `лестница аккаунтов не прочитана: ${say(e)}${held ? " — посредник работает по последней" : ""}` });
      // час «закрыт до» пришёл, а служба молчит: по последней лестнице этот час уже прошёл — ждавшие сессии садятся по ней
      if (held && !stopped) (plan(), o.turned(held, held));
    },
  );

  /** Окна аккаунта — службе; ответ — свежая лестница. Кончается, когда лестница применена либо служба не ответила. */
  async function report(name: string, windows: Record<string, LimitWindow>, extra: Extra = {}): Promise<void> {
    const was = sent.get(name)?.windows;
    sent.set(name, { at: o.now(), windows: { ...was, ...Object.fromEntries(Object.entries(windows).map(([n, w]) => [n, { used: w.used, resets: w.resets, over: !!w.over }])) } });
    const limits = Object.entries(windows).map(([n, w]) => ({ name: n, used: w.used, ...(w.resets ? { resets: w.resets } : {}), at: w.at, ...(w.over ? { over: true as const } : {}) }));
    try {
      apply(await o.fleet(keysLimits, { name, limits, ...extra }));
    } catch (e) {
      o.log.warn("ladder", { account: name, word: (e as Refusal).word ?? "offline", why: `окна ${name} службе не сообщены: ${say(e)} — посредник работает по последней лестнице` });
    }
  }

  return {
    current: (): Ladder | null => held,
    changed: read.changed,
    /** Лестница для вызова: прочитанная; не прочитана ни разу — вызов ждёт чтения, не удалось — отказ вызову. */
    async ready(): Promise<Ladder> {
      if (!held) await read.ready().catch((e: Refusal) => { throw new Refusal("no_account", `лестница аккаунтов не прочитана: ${say(e)}`); });
      return held!;
    },
    /** Перечитать сейчас и дождаться: не удалось — лестница прежняя. */
    fresh: (): Promise<void> => (read.changed(), read.ready().catch(() => {})),
    report,
    /** Провайдер не принял вход аккаунта — вызову модели или запросу квоты: служба узнаёт «вход умер» с версией, которой он ушёл, проектом сессии и
     *  словами отказа. out — аккаунт уже выбыл: происшествие названо, строка тише. */
    dead({ account, kind, tail, project, who }: { account: string; kind: AccountKind; tail: string; project?: string; who: Record<string, unknown> }, status: number, why: string | undefined, out: boolean, windows: Record<string, LimitWindow> = {}): Promise<void> {
      o.log[out ? "warn" : "error"]("account.token", { account, ...who, word: "bad_token", why: `${account}: ${KIND_WORD[kind]} не принял вход аккаунта (${status})${why ? `: ${why}` : ""}` });
      return report(account, windows, { dead: { tail, ...(project ? { project } : {}), ...(why ? { why } : {}) } });
    },
    /** Аккаунт назвал окна в ответе: службе они идут, когда числа изменились, и не реже порога свежести. ok — ответ успешный.
     *  credits — остаток кредитов из того же ответа: он меняется с каждым вызовом, поэтому сам сообщения не вызывает — едет с окнами. */
    heard(name: string, windows: Record<string, LimitWindow>, ok: boolean, credits?: number): void {
      if (!Object.keys(windows).length && credits === undefined) return;
      const was = sent.get(name);
      const moved = Object.entries(windows).some(([n, w]) => was?.windows[n]?.used !== w.used || was?.windows[n]?.resets !== w.resets || was?.windows[n]?.over !== !!w.over);
      if (moved || (was?.at ?? 0) < o.now() - FRESH_MS) void report(name, windows, { ...(ok ? { ok: true as const } : {}), ...(credits === undefined ? {} : { credits }) });
    },
    stop(): void {
      stopped = true;
      o.clock.clearTimeout(hour);
    },
  };
}
