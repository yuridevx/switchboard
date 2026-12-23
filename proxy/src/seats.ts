// Рассадка: место сессии на аккаунте флота. Местом владеет посредник; каждую перемену он шлёт Host кадром proxy.seat.
// Правило выбора аккаунта — общее на флот (договор: ladderRungs → chooseAccount); вход — лестница службы ключей и то,
// что знает только эта машина: её тёплые сессии, вызовы в полёте и её часы — по ним она сверяет «закрыт до» и «остынет в».
// Новая и остывшая сессия берёт верхний не горячий аккаунт лестницы. Тёплая — час от посадки, принятый вызов разговора продлевает —
// остаётся на своём аккаунте, пока он открыт её каналу, в том числе на горячем: сам посредник её не переводит.
// Годных аккаунтов нет — место «ждёт до часа»; час пришёл или лестница открылась — посредник сажает сессию сам и шлёт место: будит только он.
// «Все сюда» и выключенный канал обрывают идущие вызовы сессии: программа модели повторит вызов сама, повтор получит новое место.
import { CHANNEL_WORD, channelOf, chooseAccount, clock, grantOf, isAccount, KIND_WORD, ladderRungs, proxySeat, Refusal, type AccountKind, type Candidate, type Ladder, type Logger, type ProxySeat, type ProxySession, type Rung } from "@sb/protocol";
import type { Channel } from "./channel.ts";

/** Тёплая сессия: столько от посадки или от последнего принятого вызова разговора — срок кэша разговора у провайдера. */
export const WARM_MS = 3_600_000;

/** Место: account — аккаунт, at — час посадки; touched — час последнего принятого вызова разговора;
 *  waiting — годных аккаунтов нет, wait — до какого часа. */
type Seat = { account?: string; at: number; touched?: number; waiting?: true; wait?: number };
/** Вызов в полёте: чей и каким аккаунтом; stop — обрыв при переводе. У пробы сессии нет. */
export type Flying = { serial?: string; account: string; stop: AbortController };
/** Решение о вызове: каким аккаунтом он уйдёт; commit — записать перемену места, когда значение ключа аккаунта прочитано. */
export type Decision = { account: string; commit(): void };
export type Seats = ReturnType<typeof seats>;

const kindOf = (s: ProxySession): AccountKind => s.pair.key as AccountKind;
const channelFor = (s: ProxySession) => channelOf(s.pair.model, kindOf(s));

export function seats(o: { sessions(): Map<string, ProxySession> | null; ladder(): Ladder | null; send: Channel["send"]; now(): number; log: Logger }) {
  const all = new Map<string, Seat>();
  const flying = new Set<Flying>();
  /** «полон»: при скольких вызовах в полёте провайдер отказал аккаунту */
  const full = new Map<string, number>();

  const count = (name: string) => [...flying].filter((f) => f.account === name).length;
  const isFull = (name: string) => full.has(name) && count(name) >= full.get(name)!;
  const warm = (seat: Seat | undefined, t: number) => !!seat?.account && Math.max(seat.at, seat.touched ?? 0) + WARM_MS > t;
  /** Тёплые сессии по аккаунтам на этой машине — без сессии other. */
  function warmBy(t: number, other: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [serial, seat] of all) if (serial !== other && warm(seat, t)) out[seat.account!] = (out[seat.account!] ?? 0) + 1;
    return out;
  }
  /** Строки лестницы под канал и проект сессии. Час «закрыт до» прошёл — аккаунт открыт: до этого часа он и был закрыт; час «остынет в»
   *  прошёл — остыл. */
  const rungsOf = (s: ProxySession, ladder: Ladder, t: number): Rung[] =>
    ladderRungs(ladder, channelFor(s), s.project).map(({ until, kept, hotUntil, ...r }) => ({
      ...r, ...(until === undefined || (until > 0 && until <= t) ? {} : { until, ...(kept ? { kept } : {}) }), ...(hotUntil !== undefined && hotUntil > t ? { hotUntil } : {}),
    }));
  const openTo = (rungs: Rung[], name: string | undefined) => rungs.some((r) => r.account === name && r.mode !== "off" && r.until === undefined);

  const say = (seat: ProxySeat) => void o.send(proxySeat, seat);
  /** Оборвать идущие вызовы сессии; ответ — были ли они. */
  function cut(serial: string): boolean {
    const mine = [...flying].filter((f) => f.serial === serial);
    for (const f of mine) f.stop.abort();
    return mine.length > 0;
  }

  /** Сессия посажена или переведена: место, кадр и строка журнала с причиной. */
  function move(s: ProxySession, to: string, why: string, broken = false): void {
    const from = all.get(s.serial)?.account;
    all.set(s.serial, { account: to, at: o.now() });
    say({ serial: s.serial, account: to, why, ...(broken ? { broken: true as const } : {}) });
    o.log.info(from && from !== to ? "account.moved" : "account.seated", { callsign: s.callsign, account: to, ...(from && from !== to ? { from } : {}), why: `${s.callsign}: ${from && from !== to ? `${from} → ` : ""}${to} · ${why}` });
  }

  /** Строка решения: кандидаты со счётом — входы решения. Годного аккаунта нет — беда сессии: уровень warn. */
  function decided(s: ProxySession, account: string | undefined, why: string, candidates: Candidate[]): void {
    o.log[account ? "info" : "warn"]("route", {
      callsign: s.callsign, ...(account ? { account } : {}), model: s.pair.model, why,
      candidates: candidates.map((c) => ({ account: c.account, warm: c.warm, pressure: Math.round(c.pressure * 100) / 100, score: Math.round(c.score * 100) / 100, ...(c.mode !== "auto" ? { mode: c.mode } : {}), ...(c.hotUntil ? { hot: clock(c.hotUntil) } : {}) })),
    });
  }

  /** Почему годного аккаунта нет — словами отказа: чего проекту не дано, чего ждать и до какого часа. */
  function none(s: ProxySession, ladder: Ladder, rungs: ReturnType<typeof rungsOf>, pick: ReturnType<typeof chooseAccount>): string {
    const who = KIND_WORD[kindOf(s)], channel = channelFor(s);
    const grant = grantOf(ladder, s.project);
    // ресурс сессия получает только через проект: что дано проекту — все ресурсы или пулы — записано у службы ключей
    return grant.kind === "none" ? (s.project ? `проекту ${s.project} не дано ни одного ресурса: аккаунт ${who} сессия не получит, пока проекту не дадут все ресурсы или пул` : `у сессии нет проекта: аккаунт ${who} получает только сессия проекта`)
      : !rungs.length ? `у проекта ${s.project} нет аккаунтов ${who}${grant.kind === "pools" ? " в его пулах" : ""}`
      : pick.why === "kept" ? `годных аккаунтов ${who} нет: остаток сохранён для Fable, до ${clock(pick.wait!)}`
      : rungs.some((r) => r.mode !== "off") ? `годных аккаунтов ${who} нет${pick.wait ? `: ближайший сброс в ${clock(pick.wait)}` : ""}`
      : `открытых аккаунтов ${who} нет: канал «${CHANNEL_WORD[channel]}» выключен на всех аккаунтах${s.project ? ` проекта ${s.project}` : ""}`;
  }

  /** Каким аккаунтом уйдёт вызов сессии. skipped — аккаунты, которые этот вызов уже пробовал. Годных нет — место «ждёт» и отказ no_account.
   *  wake — решение без вызова: посредник будит ждущую сессию; годных всё ещё нет — ответа нет, место прежнее. */
  function decide(s: ProxySession, skipped: Set<string>, ladder: Ladder, wake = false): Decision | undefined {
    const t = o.now(), rungs = rungsOf(s, ladder, t), seat = all.get(s.serial);
    const bound = seat?.account && rungs.some((r) => r.account === seat.account) ? seat.account : undefined;
    const stays = !!bound && warm(seat, t);
    const warmNow = warmBy(t, s.serial);
    // тёплая сессия своего аккаунта не пропускает, даже если он полон; новая и остывшая полный обходят
    const skip = (n: string) => skipped.has(n) || (isFull(n) && !(n === bound && stays));
    const pick = chooseAccount(rungs, warmNow, skip);
    // тёплая сессия остаётся на своём аккаунте, пока он открыт её каналу, — и на горячем
    if (bound && stays && pick.candidates.some((c) => c.account === bound)) {
      // ждала и дождалась своего аккаунта: место то же, кадр — один
      const back = () => seat!.waiting && (all.set(s.serial, { account: bound, at: seat!.at, ...(seat!.touched ? { touched: seat!.touched } : {}) }), say({ serial: s.serial, account: bound, why: "аккаунт открылся" }));
      return { account: bound, commit: () => void back() };
    }
    const to = pick.account;
    if (!to) {
      if (wake) return undefined;
      const why = none(s, ladder, rungs, pick);
      // кадр — на перемену: программа модели повторяет отказанный вызов сама, и каждый повтор то же место не шлёт заново
      if (!seat?.waiting || seat.wait !== pick.wait) {
        all.set(s.serial, { ...seat, at: seat?.at ?? t, waiting: true, wait: pick.wait });
        say({ serial: s.serial, ...(pick.wait ? { wait: pick.wait } : {}), why });
        decided(s, undefined, why, pick.candidates);
      }
      throw new Refusal("no_account", `${s.callsign}: ${why}`);
    }
    // аккаунт тёплой сессии этот вызов уже пробовал, а её каналу он открыт (полон либо служба ещё не назвала закрытие): вызов уходит на соседа, место прежнее
    if (bound && stays && skipped.has(bound) && openTo(rungs, bound)) return { account: to, commit: () => decided(s, to, `${bound} отказал вызову: он ушёл на ${to}, место прежнее`, pick.candidates) };
    const was = seat?.account ? ladder.accounts.find((a) => a.name === seat.account) : undefined;
    const reason = wake ? "аккаунт открылся" : !seat?.account ? "новая сессия"
      : !was?.channels[channelFor(s)] ? "прежний аккаунт выбыл"
      : was.channels[channelFor(s)]?.mode === "off" ? "канал выключен"
      : !bound ? "аккаунт не подключён к проекту"
      : !stays ? "кэш остыл, выбран заново" : !was.ok ? "вход не принят" : isFull(bound) && skipped.has(bound) ? "аккаунт полон" : "лимит";
    const got = pick.candidates.find((c) => c.account === to)!;
    const note = (got.mode === "first" ? " · первым" : "") + (got.hotUntil ? " · все горячие" : "");
    return { account: to, commit: () => (decided(s, to, reason + note, pick.candidates), move(s, to, reason)) };
  }

  return {
    /** Снимок живых сессий Host. Место и ожидание сброса из снимка берутся только для сессии, о которой посредник ничего не знает: своё свежее место он им не затирает.
     *  Ответ — места всех сессий снимка: аккаунт посаженной либо час ожидания ждущей. */
    snapshot(sessions: ProxySession[]): ProxySeat[] {
      const live = new Set(sessions.map((s) => s.serial));
      for (const serial of all.keys()) if (!live.has(serial)) all.delete(serial);
      for (const s of sessions) {
        const own = all.get(s.serial);
        if (own) {
          // час последнего ответа Host мог узнать раньше нас: прежняя сборка Host прислала снимок без него, а новая — с ним
          if (own.account && own.account === s.seat?.account) own.touched = Math.max(own.touched ?? 0, s.seat.touched ?? 0);
          continue;
        }
        // сессия ждала сброса у прежнего экземпляра посредника: ждёт и у этого — до того же часа; посадит её лестница (turned)
        if (s.wait !== undefined) all.set(s.serial, { at: o.now(), ...s.seat, waiting: true, ...(s.wait ? { wait: s.wait } : {}) });
        else if (s.seat) all.set(s.serial, { ...s.seat });
      }
      return sessions.map((s) => {
        const seat = all.get(s.serial);
        // форма места — как у кадра: ждущая сессия названа часом ожидания, без прежнего аккаунта. С аккаунтом Host счёл бы её посаженной
        // и написал прерванному ходу «Продолжай» до сброса — а кадр о конце ожидания его уже не повторил бы
        return { serial: s.serial, ...(seat?.waiting ? (seat.wait ? { wait: seat.wait } : {}) : seat?.account ? { account: seat.account } : {}) };
      });
    },
    decide: (s: ProxySession, skipped: Set<string>, ladder: Ladder) => decide(s, skipped, ladder)!,
    /** Аккаунт служебного запроса харнеса — не вызова модели: окна он не тратит, и закрытый до сброса аккаунт его ведёт. Место сессии и её
     *  ожидание служебный запрос не трогает: сажает и ставит ждать только вызов модели. Аккаунтов канала у проекта нет либо все отказали
     *  этому запросу — отказ словами вызова, без записи места. */
    service(s: ProxySession, skipped: Set<string>, ladder: Ladder): string {
      const t = o.now(), rungs = rungsOf(s, ladder, t), open = rungs.filter((r) => r.mode !== "off" && !skipped.has(r.account));
      const mine = all.get(s.serial)?.account;
      const to = open.find((r) => r.account === mine) ?? open.find((r) => r.until === undefined) ?? open[0];
      if (!to) throw new Refusal("no_account", `${s.callsign}: ${none(s, ladder, rungs, chooseAccount(rungs, warmBy(t, s.serial), (n) => skipped.has(n)))}`);
      return to.account;
    },
    /** Вызов уходит этим аккаунтом: он в полёте, пока не назван done. */
    fly(account: string, serial?: string): Flying {
      const f: Flying = { account, stop: new AbortController(), ...(serial ? { serial } : {}) };
      flying.add(f);
      return f;
    },
    done(f: Flying): void {
      flying.delete(f);
      // вызовов стало меньше, чем при отказе, — аккаунт снова в выборе
      if (full.has(f.account) && count(f.account) < full.get(f.account)!) full.delete(f.account);
    },
    /** Провайдер отказал аккаунту без названного окна и без короткой паузы: аккаунт полон при стольких вызовах разом. */
    filled(account: string): number {
      const n = Math.max(1, count(account));
      full.set(account, n);
      return n;
    },
    /** Аккаунт места не довёл вызов сессии до провайдера (его прокси не отвечает): место снято — следующий выбор идёт заново и сажает
     *  сессию на аккаунт, которым вызов уйдёт. Без этого тёплая сессия час шла бы в сломанный прокси на каждом ходе. */
    left(s: ProxySession, account: string, why: string): void {
      if (all.get(s.serial)?.account !== account) return;
      all.delete(s.serial);
      o.log.info("account.left", { callsign: s.callsign, account, why: `${s.callsign}: место на ${account} снято · ${why}` });
    },
    /** Принятый вызов разговора продлевает тёплую сессию на её аккаунте. */
    touch(serial: string, account: string): void {
      const seat = all.get(serial);
      if (seat?.account === account) seat.touched = o.now();
    },
    /** Лестница сменилась либо пришёл её час. «Все сюда»: сессии канала, посаженные раньше нажатия, переходят на названный аккаунт сразу.
     *  Канал сессии на её аккаунте выключили — её идущие вызовы оборваны, следующий выберет аккаунт заново. Ждущие сессии садятся, если аккаунт открылся. */
    turned(ladder: Ladder): void {
      const t = o.now();
      for (const s of o.sessions()?.values() ?? []) {
        const seat = all.get(s.serial);
        if (!seat || !isAccount(s.pair.key)) continue;
        if (seat.waiting) {
          decide(s, new Set(), ladder, true)?.commit();
          continue;
        }
        // сессия, которая ещё не выбирала аккаунт, под «все сюда» не попадает: нажатие — о сессиях, что шли в тот час
        if (!seat.account) continue;
        const rungs = rungsOf(s, ladder, t), channel = channelFor(s);
        const pullOf = (name: string) => ladder.accounts.find((a) => a.name === name)?.channels[channel]?.pull ?? 0;
        const pulled = rungs.map((r) => r.account).filter((n) => pullOf(n) > seat.at && openTo(rungs, n)).sort((x, y) => pullOf(y) - pullOf(x))[0];
        // нажали на её же аккаунте: место то же, час посадки — час нажатия
        if (pulled === seat.account) seat.at = t;
        else if (pulled) move(s, pulled, "все сюда", cut(s.serial));
        else if (ladder.accounts.find((a) => a.name === seat.account)?.channels[channel]?.mode === "off" && cut(s.serial)) say({ serial: s.serial, broken: true, why: "канал выключен" });
      }
    },
  };
}
