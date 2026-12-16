// Провоз вызова модели: чей запрос и где в его теле тексты, знает диалект — дверь харнеса (dialect.ts); куда идти и чьим значением — место
// сессии (seats.ts) или ключ её пары. Посредник везёт вызов: применяет правила замены, ставит токен аккаунта или ключ провайдера, подставляет
// имя модели пары и по вердикту на ответ (answer.ts) отдаёт его, шлёт тот же вызов на следующий аккаунт или ждёт короткую паузу.
// Тела ответа он не читает; у отказа провайдера читает причину — она идёт в строку журнала и в итог вызова.
// Каждый вызов кончается кадром proxy.called: аккаунт в нём — тот, которым вызов действительно ушёл.
import type { IncomingMessage, ServerResponse } from "node:http";
import { zstdDecompressSync } from "node:zlib";
import { ANTIGRAVITY, CHATGPT, CLAUDE, GEMINI, isAccount, keyTail, proxyCalled, READ_MS, Refusal, type AccountKind, type Logger, type Protocol, type ProxyPair, type RuleHits, type Timer } from "@sb/protocol";
import type { Answered, Sent, Verdict } from "./answer.ts";
import type { Channel } from "./channel.ts";
import type { enter } from "./dialect.ts";
import type { Caller } from "./door.ts";
import { say } from "./fleet.ts";
import type { Keys } from "./keys.ts";
import type { Ladders } from "./ladder.ts";
import { countTokens, messages, sendJson, Unreached, type Ticker } from "./muse/handle.ts";
import { museVersion } from "./muse/headers.ts";
import type { Rules } from "./rules.ts";
import type { Flying, Seats } from "./seats.ts";
import { bytesOf, refusalText, send } from "./upstream.ts";

type Json = Record<string, any>;
export type Carry = (req: IncomingMessage, res: ServerResponse, who: Caller, door: ReturnType<typeof enter>, signal: AbortSignal) => Promise<void>;

const ANTHROPIC = "https://api.anthropic.com";
/** Запрос и ответ провайдера, которые посредник передаёт: заголовки соединения — свои у каждой стороны. */
const HOP = new Set(["host", "connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "content-length", "te", "trailer"]);
/** Протоколы, которые посредник переводит в OpenAI Responses: Meta и ChatGPT — тот же перевод со своим диалектом. */
const TRANSLATED = new Set<Protocol>(["openai", "meta", "chatgpt"]);
/** Имена моделей Claude начинаются так: на пути Claude такие имена идут как есть — ими работают помощники сессии. */
const CLAUDE_NAME = `${CLAUDE}-`;
/** Статус итога у вызова, который снят до ответа: программа модели отключилась либо вызов оборван при переводе. */
const CUT = 499;
/** Адрес провайдера с версией API: назван с ней — как есть, без неё — /v1. */
const versioned = (to: string) => { const root = to.replace(/\/+$/, ""); return /\/v\d+$/.test(root) ? root : `${root}/v1`; };

/** Куда идёт вызов. account и token — аккаунт флота: токен идёт только в Authorization; tail — версия его значения; fly — вызов в полёте.
 *  key — ключ провайдера, name — его имя; model — имя модели, которое слать вместо названного в вызове. */
type Route = { to: string; protocol: Protocol; account?: string; kind?: AccountKind; token?: string; tail?: string; fly?: Flying; key?: string; name?: string; model?: string; window?: number; /** статический прокси аккаунта: его вызовы идут только через него */ proxy?: string };

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => done(Buffer.concat(chunks)));
    req.on("error", fail);
  });
}

/** Заголовки программы модели к провайдеру: её секрет заменяет настоящее значение. Токен аккаунта идёт только в Authorization;
 *  ключ провайдера — и в x-api-key, и в Authorization. */
export function headersOf(req: IncomingMessage, route: Pick<Route, "token" | "key">): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i]!, low = name.toLowerCase();
    if (HOP.has(low) || low === "x-api-key" || low === "authorization") continue;
    out[name] = req.rawHeaders[i + 1]!;
  }
  if (route.token !== undefined) return { ...out, authorization: `Bearer ${route.token}` };
  return { ...out, "x-api-key": route.key ?? "", authorization: `Bearer ${route.key ?? ""}` };
}

export function carry(o: { seats: Seats; keys: Keys; ladder: Ladders; rules: Rules; seen(c: Sent, r: Answered): Promise<Verdict>; probed(account: string): void; send: Channel["send"]; clock: Timer; now(): number; log: Logger }): Carry {
  /** Версия Muse по серверу Meta: сервер — из адреса ключа. */
  const versions = new Map<string, Promise<string>>();
  /** Версия Muse: один запрос к каналу сервера из адреса ключа; не ответил — следующий вызов Meta спросит снова. */
  function muse(base: string): Promise<string> {
    const server = new URL(base).origin;
    const asked = versions.get(server) ?? museVersion(server, AbortSignal.timeout(READ_MS)).catch((e) => {
      versions.delete(server);
      throw new Refusal("muse_version", say(e));
    });
    versions.set(server, asked);
    return asked;
  }
  /** Такт ping перевода — по часам посредника. */
  const ticker: Ticker = {
    setInterval(fn, ms) {
      const h: { t?: unknown } = {};
      const tick = () => (fn(), (h.t = o.clock.setTimeout(tick, ms)));
      h.t = o.clock.setTimeout(tick, ms);
      return h;
    },
    clearTimeout: (h) => o.clock.clearTimeout((h as { t?: unknown } | undefined)?.t),
  };
  /** Пауза по часам посредника с обрывом: вызов снят или посредник останавливается — ждать больше нечего. */
  const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((done, fail) => {
      const t = o.clock.setTimeout(done, ms);
      signal.addEventListener("abort", () => (o.clock.clearTimeout(t), fail(new Error("вызов снят во время паузы"))), { once: true });
    });

  /** Вызов ключом провайдера: значение — у службы ключей, адрес — поле ключа; любой вызов уходит на модель пары. */
  async function keyRoute(pair: ProxyPair): Promise<Route> {
    const v = await o.keys.take(pair.key);
    return { to: v.base ?? ANTHROPIC, protocol: pair.protocol, key: v.value, name: pair.key, model: pair.model, ...(pair.window ? { window: pair.window } : {}) };
  }
  const accountRoute = async (name: string, kind: AccountKind): Promise<Omit<Route, "fly">> => {
    const v = await o.keys.take(name), egress = v.proxy ? { proxy: v.proxy } : {};
    // аккаунт ChatGPT: вызов переводится, как у ключа провайдера, — токен идёт ключом перевода; адрес бэкенда подписки — поле записи
    if (kind === CHATGPT) {
      if (!v.base) throw new Refusal("no_key", `${name}: у аккаунта ChatGPT не записан адрес`);
      return { to: v.base, protocol: kind, account: name, kind, key: v.value, name, tail: v.tail, ...egress };
    }
    return { to: v.base ?? (kind === GEMINI ? ANTIGRAVITY.base : ANTHROPIC), protocol: kind, account: name, kind, token: v.value, tail: v.tail, ...egress };
  };

  /** Маршрут вызова. tried — аккаунты, которые этот вызов уже пробовал; asked — имя модели из вызова; talks — вызов модели: он сажает сессию
   *  и ставит её ждать сброса, служебный запрос харнеса идёт аккаунтом проекта, места не трогая. */
  async function routeOf(who: Caller, tried: Set<string>, talks: boolean, asked?: string): Promise<Route> {
    // вызов пробы идёт названным аккаунтом и ни на какой другой не уходит
    if (who.run?.account) {
      const name = who.run.account, kind = o.ladder.current()?.accounts.find((a) => a.name === name)?.kind;
      if (tried.has(name) || !kind) throw new Refusal("no_account", `проба ${name}: аккаунт отказал`);
      return { ...(await accountRoute(name, kind)), fly: o.seats.fly(name) };
    }
    const s = who.session, pair = who.run?.pair ?? s!.pair;
    if (!s || !isAccount(pair.key)) return keyRoute(pair);
    const ladder = await o.ladder.ready();
    for (;;) {
      const d = talks ? o.seats.decide(s, tried, ladder) : { account: o.seats.service(s, tried, ladder), commit: () => {} };
      try {
        const route = await accountRoute(d.account, pair.key);
        d.commit();
        // у Antigravity модель называет сам вызов; на пути Claude модели Claude идут как есть, чужое имя (вызов, начатый до смены модели) — на модель пары
        return { ...route, fly: o.seats.fly(d.account, s.serial), ...(pair.key === CLAUDE && asked && !asked.startsWith(CLAUDE_NAME) ? { model: pair.model } : {}), ...(pair.key === CHATGPT ? { model: pair.model, ...(pair.window ? { window: pair.window } : {}) } : {}) };
      } catch (e) {
        // значение аккаунта не прочитано: в этом вызове он пропущен, место сессии не меняется
        o.log.warn("keys", { account: d.account, callsign: s.callsign, word: (e as Refusal).word ?? "offline", why: `значение ${d.account} не прочитано: ${say(e)}` });
        tried.add(d.account);
      }
    }
  }

  /** Ответ провайдера — программе модели как есть: заголовки, байты и статус — если диалект харнеса не назвал другой. read — тело отказа, уже прочитанное ради причины. */
  async function pass(up: Awaited<ReturnType<typeof send>>, res: ServerResponse, read: Buffer | null, status = up.status): Promise<void> {
    res.writeHead(status, Object.fromEntries(Object.entries(up.headers).filter(([k]) => !HOP.has(k))) as Record<string, string | string[]>);
    if (read) return void res.end(read);
    await new Promise<void>((done) => {
      up.body.on("error", () => res.destroy());
      res.on("close", done);
      up.body.pipe(res);
    });
  }

  return async function serve(req, res, who, door, signal) {
    const d = door.dialect, path = door.path, t0 = o.now();
    const s = who.session;
    const whose = s ? { callsign: s.callsign } : who.run?.account ? { probe: true } : { run: who.id };
    let route: Route | null = null;
    /** имя модели из вызова и имя, которым он ушёл */
    let asked: string | undefined, model: string | undefined;
    /** Итог вызова — Host: один на вызов, с аккаунтом или ключом, которым вызов ушёл в последний раз. */
    const called = (status: number, why?: string) =>
      void o.send(proxyCalled, { ...(s ? { serial: s.serial } : { run: who.id }), ...(route?.account ? { account: route.account } : route?.name ? { key: route.name } : {}), status, ms: o.now() - t0, ...(model ? { model } : {}), ...(why ? { why } : {}) });
    /** Отказ самого посредника — в форме ошибки провайдера этого харнеса: статус по слову выбирает диалект. */
    const refuse = (word: string, why?: string) => {
      const e = d.refuse(word, why ? `${word}: ${why}` : word);
      o.log.warn("door", { ...whose, word, why, path });
      if (!res.headersSent) sendJson(res, e.status, e.body);
      else res.destroy();
      called(e.status, why ? `${word}: ${why}` : word);
    };
    const tried = new Set<string>();
    try {
      const body = await readBody(req);
      /** тело с разговором; у остальных запросов харнеса тело идёт как есть */
      let anth: Json | null = null;
      // Codex сжимает тело вызова модели (zstd): правила читают его распакованным, и провайдеру оно уходит распакованным
      const packed = door.texts && String(req.headers["content-encoding"] ?? "").toLowerCase() === "zstd";
      let raw = body;
      if (door.texts) {
        try {
          if (packed) raw = zstdDecompressSync(body);
          anth = JSON.parse(raw.toString("utf8"));
        } catch {
          return refuse("bad_json", "тело запроса — не JSON");
        }
        asked = anth ? d.model(anth) : undefined;
        model = asked;
      }
      // правила — раньше места: вызов, который не уйдёт, места сессии не меняет
      const set = await o.rules.get();
      route = await routeOf(who, tried, door.texts, asked);
      // правила — по текстам тела, которые называет диалект; срабатывания идут в строку журнала вызова
      const hits: RuleHits = {};
      if (anth && !set.empty) d.walk(anth, (scope, text) => set.apply(scope, asked ?? "", text, hits));
      const fired = Object.values(hits).reduce((n, x) => n + x, 0);
      let waited = false;
      /** тело вызова, как его прочли правила */
      const plain = anth && fired ? Buffer.from(JSON.stringify(anth)) : raw;
      /** тело с именем модели маршрута: считается раз на имя и уходит на каждом проходе — повтор и следующий аккаунт */
      const renamed = new Map<string, { anth: Json; bytes: Buffer }>();
      /** Прокси аккаунта не довёл вызов до провайдера, программе модели ещё ничего не отдано: аккаунт для этого вызова отказал — тот же
       *  вызов уходит на следующий, как после отказа провайдера. Причина — строкой журнала уровня error: чинит агент. Не о прокси, вызов
       *  снят либо это проба названного аккаунта — ошибка идёт дальше как есть. Следующего аккаунта нет — отказ его словами и причиной прокси. */
      const hop = async (e: unknown): Promise<void> => {
        const from = route!;
        if (!from.account || !from.proxy || who.run?.account || signal.aborted || from.fly?.stop.signal.aborted) throw e;
        const why = `${from.account}: ${say(e)}`;
        o.log.error("account.proxy", { account: from.account, ...whose, why: `${why} — вызов уходит на следующий аккаунт` });
        tried.add(from.account);
        waited = false;
        o.seats.done(from.fly!);
        // место вызова разговора на этом аккаунте снято: сессия сядет на тот, которым вызов уйдёт, и следующий ход пойдёт сразу на него
        if (s && door.texts) o.seats.left(s, from.account, "прокси аккаунта не отвечает");
        route = { ...from, fly: undefined };
        route = await routeOf(who, tried, door.texts, asked).catch((x: unknown) => {
          throw x instanceof Refusal ? new Refusal(x.word, `${x.why} · ${why}`) : x;
        });
      };
      for (;;) {
        const want = anth && route.model && route.model !== asked ? route.model : undefined;
        if (want && !renamed.has(want)) {
          const copy = { ...anth! };
          d.rename(copy, want);
          renamed.set(want, { anth: copy, bytes: Buffer.from(JSON.stringify(copy)) });
        }
        const out = want ? renamed.get(want)! : null;
        model = want ?? asked;
        const call = out ? out.anth : anth;
        const line = (status: number, ms: number, why?: string) => ({ path, status, ms, hops: tried.size, ...(model ? { model } : {}), ...(fired ? { rules: fired } : {}), ...(status >= 400 ? { why: `вызов модели отклонён (${status})${why ? `: ${why}` : ""}` } : {}) });
        const t1 = o.now();
        // подсчёт токенов стороннему провайдеру не уходит: адрес есть не у каждого, а оценку посредник даёт сам — одну для любого стороннего пути
        if (route.key && call && path.startsWith("/v1/messages/count_tokens")) {
          countTokens(res, call, { key: "", base: "", version: "", dialect: "openai", author: "", label: route.name ?? "" });
          return called(200);
        }
        // перевод — чужому харнесу: харнес, говорящий с провайдером аккаунта на его языке, идёт проходом
        if (TRANSLATED.has(route.protocol) && !d.native) {
          const meta = route.protocol === "meta", chatgpt = route.protocol === "chatgpt";
          const label = meta ? "Meta" : (route.name ?? "провайдер");
          if (!call) return refuse("not_supported", `${req.method} ${path}: у ${label} только /v1/messages`);
          const creds = { key: route.key ?? "", base: chatgpt ? route.to.replace(/\/+$/, "") : versioned(route.to), version: meta ? await muse(route.to) : "", dialect: meta ? ("meta" as const) : chatgpt ? ("chatgpt" as const) : ("openai" as const), author: `${route.name ?? ""}/${route.model ?? ""}`, label, ...(route.window ? { window: route.window } : {}), ...(route.proxy ? { proxy: route.proxy } : {}) };
          /** последний ответ провайдера этому вызову: у аккаунта его заголовки несут окна лимитов */
          let last: { status: number; headers: Answered["headers"] } | undefined;
          let refused: string | undefined;
          try {
            refused = await messages(res, call, creds, signal, (why) => o.log.info("gap", { ...whose, why }), ticker, (status, headers) => (last = { status, headers }));
          } catch (e) {
            if (!(e instanceof Unreached)) throw e;
            await hop(e.why);
            continue;
          }
          if (route.account && last) {
            // ответ уже у программы модели: вердикт «следующий аккаунт» исполнит её повтор — он выберет место по лестнице, где закрытие названо
            await o.seen({ account: route.account, kind: route.kind!, tail: route.tail!, ...(s?.project ? { project: s.project } : {}), who: whose }, { status: last.status, headers: last.headers, waited: true, ...(refused ? { refusal: refused } : {}), line: line(res.statusCode, o.now() - t1, refused) });
            if (res.statusCode < 400 && s) o.seats.touch(s.serial, route.account);
          } else o.log[res.statusCode < 400 ? "info" : "warn"]("call", { ...whose, ...line(res.statusCode, o.now() - t1, refused), key: route.name });
          return called(res.statusCode, refused);
        }
        const sent = out ? out.bytes : plain;
        // у прохода своего харнеса токен аккаунта идёт только в Authorization, каким бы полем маршрута он ни пришёл
        const token = route.token ?? (d.native ? route.key : undefined);
        const headers = headersOf(req, token !== undefined ? { token } : route);
        if (token !== undefined) d.sign?.(headers, token);
        if (packed) for (const name of Object.keys(headers)) if (name.toLowerCase() === "content-encoding") delete headers[name];
        let up: Awaited<ReturnType<typeof send>>;
        try {
          up = await send(`${(d.root?.(route.to) ?? route.to).replace(/\/+$/, "")}${path}`, { method: req.method ?? "GET", headers, body: sent.length ? sent : undefined, signal: route.fly ? AbortSignal.any([signal, route.fly.stop.signal]) : signal, proxy: route.proxy });
        } catch (e) {
          await hop(e);
          continue;
        }
        // время провайдера — до заголовков ответа: у потока это время до первого слова
        const ms = o.now() - t1;
        // отказ — короткое тело с причиной: читается целиком, причина встаёт в строку журнала; программа модели получает те же байты
        const refused = up.status >= 400 ? await bytesOf(up) : null;
        const why = refused ? refusalText(up.headers, refused) : undefined;
        let verdict: Verdict = { act: "pass" };
        if (route.account) verdict = await o.seen({ account: route.account, kind: route.kind!, tail: route.tail!, ...(s?.project ? { project: s.project } : {}), who: whose }, { status: up.status, headers: up.headers, waited, ...(why ? { refusal: why } : {}), line: line(up.status, ms, why) });
        else {
          o.log[up.status < 400 ? "info" : "warn"]("call", { ...whose, ...line(up.status, ms, why), key: route.name });
          // провайдер не принял ключ: значение забыто — следующий вызов спросит службу
          if (up.status === 401 && route.name) o.keys.refused(route.name, keyTail(route.key!));
        }
        // аккаунт ответил пробе: её окна уже у службы
        if (who.run?.account) o.probed(who.run.account);
        if (verdict.act === "pass") {
          // принятый вызов разговора продлевает тёплую сессию; итог уходит Host с заголовками ответа — раньше записи ответа в разговоре
          if (up.status < 400 && door.texts && s && route.account) o.seats.touch(s.serial, route.account);
          called(up.status, why);
          return await pass(up, res, refused, d.status?.(up.status));
        }
        if (verdict.act === "wait") {
          // короткая пауза провайдера: тот же вызов на том же аккаунте
          waited = true;
          await sleep(verdict.ms, signal);
          continue;
        }
        tried.add(route.account!);
        waited = false;
        o.seats.done(route.fly!);
        // следующий аккаунт: пока его нет, итог называет аккаунт, который отказал
        route = { ...route, fly: undefined };
        route = await routeOf(who, tried, door.texts, asked);
      }
    } catch (e) {
      if (e instanceof Refusal) return refuse(e.word, e.why);
      if (signal.aborted || route?.fly?.stop.signal.aborted) {
        res.destroy();
        return called(CUT, route?.fly?.stop.signal.aborted ? "вызов оборван при переводе сессии" : "вызов снят");
      }
      refuse("upstream", route?.account && route.proxy ? `${route.account}: ${say(e)}` : say(e));
    } finally {
      if (route?.fly) o.seats.done(route.fly);
    }
  };
}
