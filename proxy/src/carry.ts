// Провоз вызова модели: чей запрос и где в его теле тексты, знает диалект — дверь харнеса (dialect.ts); куда идти и чьим значением — место
// сессии (seats.ts) или ключ её пары. Посредник везёт вызов: применяет правила замены, ставит токен аккаунта или ключ провайдера, подставляет
// имя модели пары и по вердикту на ответ (answer.ts) отдаёт его, шлёт тот же вызов на следующий аккаунт или ждёт короткую паузу.
// Тела ответа он не читает; у отказа провайдера читает причину — она идёт в строку журнала и в итог вызова.
// Каждый вызов кончается кадром proxy.called: аккаунт в нём — тот, которым вызов действительно ушёл. Файлы и приложения учётки — не вызовы модели: у них свой путь, apart.
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { zstdDecompressSync } from "node:zlib";
import { BASE_OF, CHATGPT, CLAUDE, GEMINI, isAccount, KIMI, keyTail, proxyCalled, Refusal, say, versioned, within, type AccountKind, type Logger, type Protocol, type ProxyPair, type RuleHits, type Timer } from "@sb/protocol";
import type { Answered, Sent, Verdict } from "./answer.ts";
import type { Channel } from "./channel.ts";
import type { Aside, enter } from "./dialect.ts";
import type { Caller } from "./door.ts";
import type { Keys } from "./keys.ts";
import type { Ladders } from "./ladder.ts";
import { countTokens, isLong, messages, sendJson, tokensOf, tooLong } from "./responses/handle.ts";
import type { Rules } from "./rules.ts";
import type { Flying, Seats } from "./seats.ts";
import { bytesOf, HOP, refusalText, send, silence, SILENT_MS } from "./upstream.ts";

type Json = Record<string, any>;
export type Carry = (req: IncomingMessage, res: ServerResponse, who: Caller, door: ReturnType<typeof enter>, signal: AbortSignal) => Promise<void>;

/** Имена моделей Claude начинаются так: на пути Claude такие имена идут как есть — ими работают помощники сессии. */
const CLAUDE_NAME = `${CLAUDE}-`;
/** Сколько живёт адрес загрузки, мс: столько Codex кладёт файл вместе с повторами. */
const UPLOAD_MS = 300_000;
/** Статус итога у вызова, который снят до ответа: программа модели отключилась либо вызов оборван при переводе. */
const CUT = 499;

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
  return route.key === undefined ? out : { ...out, "x-api-key": route.key, authorization: `Bearer ${route.key}` };
}

export function carry(o: { seats: Seats; keys: Keys; ladder: Ladders; rules: Rules; seen(c: Sent, r: Answered): Promise<Verdict>; probed(account: string): void; send: Channel["send"]; clock: Timer; now(): number; log: Logger }): Carry {
  /** Начатые загрузки файлов: путь двери → адрес хранилища, аккаунт и его прокси. */
  const uploads = new Map<string, { url: string; account?: string; proxy?: string }>();
  /** Сессия → аккаунт, где лежит её файл: место сессии за это время может смениться. Знают о нём только файлы и приложения — прочее служебное идёт, как шло. */
  const homes = new Map<string, string>();
  /** Пауза по часам посредника с обрывом: вызов снят или посредник останавливается — ждать больше нечего. */
  const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((done, fail) => {
      const t = o.clock.setTimeout(done, ms);
      signal.addEventListener("abort", () => (o.clock.clearTimeout(t), fail(new Error("вызов снят во время паузы"))), { once: true });
    });

  /** Вызов ключом провайдера: значение — у службы ключей, адрес — поле ключа; любой вызов уходит на модель пары. */
  async function keyRoute(pair: ProxyPair): Promise<Route> {
    const v = await o.keys.take(pair.key);
    return { to: v.base ?? BASE_OF[CLAUDE], protocol: pair.protocol, key: v.value, name: pair.key, model: pair.model, ...(pair.window ? { window: pair.window } : {}) };
  }
  const accountRoute = async (name: string, kind: AccountKind): Promise<Omit<Route, "fly">> => {
    const v = await o.keys.take(name), egress = v.proxy ? { proxy: v.proxy } : {};
    return { to: v.base ?? BASE_OF[kind], protocol: kind, account: name, kind, token: v.value, tail: v.tail, ...egress };
  };

  /** Маршрут вызова. tried — аккаунты, которые этот вызов уже пробовал; paused — те из них, кто просил подождать; asked — имя модели из вызова; talks — вызов модели: он сажает сессию
   *  и ставит её ждать сброса, служебный запрос харнеса идёт аккаунтом проекта, места не трогая. */
  async function routeOf(who: Caller, tried: Set<string>, paused: Set<string>, talks: boolean, asked?: string, files?: string): Promise<Route> {
    // вызов пробы идёт названным аккаунтом и ни на какой другой не уходит
    if (who.run) {
      const name = who.run.account, kind = o.ladder.current()?.accounts.find((a) => a.name === name)?.kind;
      if (tried.has(name) || !kind) throw new Refusal("no_account", `проба ${name}: аккаунт отказал`);
      return { ...(await accountRoute(name, kind)), fly: o.seats.fly(name) };
    }
    const s = who.session!, pair = s.pair;
    if (!isAccount(pair.key)) return keyRoute(pair);
    for (;;) {
      const ladder = await o.ladder.ready();
      const d = talks ? o.seats.decide(s, tried, ladder, paused) : { account: o.seats.service(s, tried, ladder, files), commit: () => true };
      try {
        const route = await accountRoute(d.account, pair.key);
        // пока читалось значение ключа, сменилось место или лестница — «все сюда», второй вызов сессии, закрытый аккаунт: решение заново
        if (!d.commit()) continue;
        // у Antigravity модель называет сам вызов, у ChatGPT — пара; у Claude Code имена своего провайдера идут как есть, чужое (вызов, начатый до смены
        // модели, помощник процесса, запущенного до неё) — на модель пары: имя Claude Kimi принял бы молча и ответил бы неизвестно чем
        const named = pair.key === CHATGPT || (pair.key !== GEMINI && !!asked && asked.startsWith(CLAUDE_NAME) !== (pair.key === CLAUDE));
        return { ...route, fly: o.seats.fly(d.account, s.serial), ...(named ? { model: pair.model } : {}) };
      } catch (e) {
        // значение аккаунта не прочитано: в этом вызове он пропущен, место сессии не меняется
        o.log.warn("keys", { account: d.account, callsign: s.callsign, word: (e as Refusal).word ?? "offline", why: `значение ${d.account} не прочитано: ${say(e)}` });
        tried.add(d.account);
      }
    }
  }

  /** Ответ провайдера — программе модели как есть: заголовки, байты и статус — если диалект харнеса не назвал другой. read — тело отказа, уже прочитанное ради причины; ear — кто слушает, как идёт ответ. */
  async function pass(up: Awaited<ReturnType<typeof send>>, res: ServerResponse, read: Buffer | null, status = up.status, ear?: { heard(bytes: number): void; broke(why: string): void }): Promise<void> {
    res.writeHead(status, Object.fromEntries(Object.entries(up.headers).filter(([k]) => !HOP.has(k))) as Record<string, string | string[]>);
    if (read) return void res.end(read);
    await new Promise<void>((done) => {
      up.body.on("error", (e) => (ear?.broke(say(e)), res.destroy()));
      if (ear) up.body.on("data", (c: Buffer) => ear.heard(c.length));
      res.on("close", done);
      up.body.pipe(res);
    });
  }

  return async function serve(req, res, who, door, signal) {
    const d = door.dialect, path = door.path, t0 = o.now();
    const s = who.session;
    const whose = s ? { callsign: s.callsign } : { probe: true };
    let route: Route | null = null;
    /** имя модели из вызова и имя, которым он ушёл */
    let asked: string | undefined, model: string | undefined;
    /** Итог вызова — Host: один на вызов, с аккаунтом или ключом, которым вызов ушёл в последний раз. */
    const gate = d.gate?.(req.method ?? "GET", path) ?? {}, aside = "aside" in gate ? gate.aside : undefined;
    const called = (status: number, why?: string) =>
      void (aside || "why" in gate || o.send(proxyCalled, { ...(s ? { serial: s.serial } : { run: who.id }), ...(route?.account ? { account: route.account } : route?.name ? { key: route.name } : {}), status, ms: o.now() - t0, ...(model ? { model } : {}), ...(why ? { why } : {}) }));
    /** Слушает ответ с этой минуты. ended — он кончился: молчал дольше порога — одна строка журнала: сколько, после скольких байт и кто кончил. */
    const listen = () => {
      const quiet = silence(o.now);
      let cut: string | undefined;
      return {
        heard: quiet.heard,
        /** слова обрыва; программа модели отключилась раньше — это её обрыв, а не провайдера */
        broke: (why: string): void => void (signal.aborted || (cut = why)),
        ended(): void {
          const { ms, after } = quiet.most();
          if (ms <= SILENT_MS) return;
          const end = route?.fly?.stop.signal.aborted ? "вызов оборван при переводе сессии" : cut ? `оборвал провайдер: ${cut}` : res.writableEnded ? "ответ дошёл до конца" : "вызов снят: программа модели отключилась";
          o.log.info("call.silent", { ...whose, ...(route?.account ? { account: route.account } : route?.name ? { key: route.name } : {}), ...(model ? { model } : {}), path, ms, bytes: after, why: `ответ молчал ${Math.round(ms / 1000)} с ${after ? `после ${after} байт` : "с самого начала"}; ${end}` });
        },
      };
    };
    /** Отказ самого посредника — в форме ошибки провайдера этого харнеса: статус по слову выбирает диалект. */
    const refuse = (word: string, why?: string) => {
      const e = d.refuse(word, why ? `${word}: ${why}` : word);
      o.log.warn("door", { ...whose, word, why, path });
      if (!res.headersSent) sendJson(res, e.status, e.body);
      else res.destroy();
      called(e.status, why ? `${word}: ${why}` : word);
    };
    const tried = new Set<string>(), paused = new Set<string>();
    /** Файлы и приложения учётки. Отказ здесь — «нет права» или «подожди» этому запросу, а не аккаунту: вердикта нет, на другой аккаунт запрос не уходит — файла там
     *  нет, — и ответ идёт как есть; только 401 — как 403: по 401 Codex обновлял бы заглушку. Не дошёл или молчит — тоже 403: на нём Codex не повторяет, ход идёт без видео. */
    const apart = async (a: Aside, sent: Buffer): Promise<void> => {
      const said = a.read?.(sent) ?? { body: sent };
      if ("why" in said) return refuse("forbidden", said.why);
      const at = (route = await routeOf(who, tried, paused, false, undefined, s && homes.get(s.serial))), cut = new AbortController(), { ms } = said;
      // перевод сессии его не снимает: он не вызов модели, и ответ её от этого не оборван
      if (at.fly) o.seats.done(at.fly);
      if (s && at.account && a.upload) homes.set(s.serial, at.account);
      const headers = headersOf(req, at);
      if (at.token !== undefined) d.sign?.(headers, at.token);
      const ask = async () => {
        const up = await send(`${(d.root?.(at.to) ?? at.to).replace(/\/+$/, "")}${path}`, { method: "POST", headers, body: said.body, signal: AbortSignal.any([signal, cut.signal]), decode: true, proxy: at.proxy });
        return { up, whole: ms || a.upload || up.status >= 400 ? await bytesOf(up) : null };
      };
      const late = () => (cut.abort(), new Refusal("forbidden", `${path}: нет ответа за ${ms! / 1000} с`));
      const { up, whole } = await (ms ? within(ask(), ms, late, o.clock) : ask()).catch((e: unknown) => {
        throw e instanceof Refusal || signal.aborted ? e : new Refusal("forbidden", `${path}: ${say(e)}`);
      });
      const status = up.status === 401 ? 403 : up.status, why = up.status >= 400 ? refusalText(up.headers, whole!) : undefined;
      o.log[up.status < 400 ? "info" : "warn"]("call", { ...whose, account: at.account, path, status: up.status, ms: o.now() - t0, ...(why ? { why } : {}) });
      if (!a.upload || up.status >= 400) return pass(up, res, whole, status);
      const answer = JSON.parse(whole!.toString("utf8")) as Json, url = a.upload.to(answer), door = `/upload/${randomUUID()}`;
      if (!url) return refuse("upstream", `${path}: в ответе нет адреса загрузки`);
      uploads.set(door, { url, account: at.account, proxy: at.proxy });
      o.clock.setTimeout(() => uploads.delete(door), UPLOAD_MS);
      sendJson(res, status, a.upload.lead(answer, `http://${req.headers.host}${req.url!.slice(0, -path.length)}${door}`, String(req.headers.authorization)));
    };
    try {
      const put = req.method === "PUT" ? uploads.get(path) : undefined;
      if (put) {
        const long = req.headers["content-length"];
        const up = await send(put.url, { method: "PUT", headers: { ...headersOf(req, {}), ...(long ? { "content-length": long } : {}) }, body: req, signal, proxy: put.proxy });
        o.log[up.status < 400 ? "info" : "warn"]("call", { ...whose, account: put.account, path: "/upload", status: up.status, ms: o.now() - t0 });
        return await pass(up, res, null);
      }
      if ("why" in gate) {
        // тело не читается: в нём может быть целый файл; соединение после отказа закрывается
        res.setHeader("connection", "close");
        return refuse("forbidden", gate.why);
      }
      const body = await readBody(req);
      if (aside) return await apart(aside, body);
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
        // имя модели у всех харнесов — поле model тела с разговором
        asked = typeof anth?.model === "string" ? anth.model : undefined;
        model = asked;
      }
      // правила — раньше места: вызов, который не уйдёт, места сессии не меняет
      const set = await o.rules.get();
      route = await routeOf(who, tried, paused, door.texts, asked);
      // правила — по текстам тела, которые называет диалект; срабатывания идут в строку журнала вызова
      const hits: RuleHits = {};
      if (anth && !set.empty) d.walk(anth, (scope, text) => set.apply(scope, asked ?? "", text, hits));
      const fired = Object.values(hits).reduce((n, x) => n + x, 0);
      let waited = false;
      /** тело вызова, как его прочли правила */
      const plain = anth && fired ? Buffer.from(JSON.stringify(anth)) : raw;
      /** тело с именем модели маршрута: имя у вызова одно — модель пары; считается раз и уходит на каждом проходе — повтор и следующий аккаунт */
      let renamed: { anth: Json; bytes: Buffer } | undefined;
      /** Тот же вызов уходит снова: следующим аккаунтом — этот отказал — либо, same, на том же, чей вход служба сменила. Пока маршрута нет, итог называет аккаунт, который отказал. */
      const next = async (same = false): Promise<void> => {
        if (!same) tried.add(route!.account!);
        waited = same;
        o.seats.done(route!.fly!);
        route = { ...route!, fly: undefined };
        route = await routeOf(who, tried, paused, door.texts, asked);
      };
      /** Прокси аккаунта не довёл вызов до провайдера, программе модели ещё ничего не отдано: аккаунт для этого вызова отказал — тот же
       *  вызов уходит на следующий, как после отказа провайдера. Причина — строкой журнала уровня error: чинит агент. Не о прокси, вызов
       *  снят либо это проба названного аккаунта — ошибка идёт дальше как есть. Следующего аккаунта нет — отказ его словами и причиной прокси. */
      const hop = async (e: unknown): Promise<void> => {
        const from = route!;
        if (!from.account || !from.proxy || who.run || signal.aborted || from.fly?.stop.signal.aborted) throw e;
        const why = `${from.account}: ${say(e)}`;
        o.log.error("account.proxy", { account: from.account, ...whose, why: `${why} — вызов уходит на следующий аккаунт` });
        // место вызова разговора на этом аккаунте снято: сессия сядет на тот, которым вызов уйдёт, и следующий ход пойдёт сразу на него
        if (s && door.texts) o.seats.left(s, from.account, "прокси аккаунта не отвечает");
        await next().catch((x: unknown) => {
          throw x instanceof Refusal ? new Refusal(x.word, `${x.why} · ${why}`) : x;
        });
      };
      for (;;) {
        const want = anth && route.model && route.model !== asked ? route.model : undefined;
        if (want && !renamed) {
          const copy = { ...anth!, model: want };
          renamed = { anth: copy, bytes: Buffer.from(JSON.stringify(copy)) };
        }
        const out = want ? renamed! : null;
        model = want ?? asked;
        const call = out ? out.anth : anth;
        const line = (status: number, ms: number, why?: string) => ({ path, status, ms, hops: tried.size, ...(model ? { model } : {}), ...(fired ? { rules: fired } : {}), ...(status >= 400 ? { why: `вызов модели отклонён (${status})${why ? `: ${why}` : ""}` } : {}) });
        const t1 = o.now();
        // подсчёт токенов стороннему провайдеру не уходит: адрес есть не у каждого, а оценку посредник даёт сам — одну для любого стороннего пути
        if (route.kind !== CLAUDE && call && path.startsWith("/v1/messages/count_tokens")) {
          countTokens(res, call);
          return called(200);
        }
        // провайдер ключа говорит на OpenAI Responses — вызов переводится
        if (route.protocol === "openai") {
          const label = route.name!;
          if (!call) return refuse("not_supported", `${req.method} ${path}: у ${label} только /v1/messages`);
          const ear = listen(), refused = await messages(res, call, { key: route.key!, base: versioned(route.to), author: `${label}/${route.model}`, label, ...(route.window ? { window: route.window } : {}) }, signal, (why) => o.log.info("gap", { ...whose, why }), o.clock, ear.heard);
          if (refused) ear.broke(refused);
          ear.ended();
          o.log[res.statusCode < 400 ? "info" : "warn"]("call", { ...whose, ...line(res.statusCode, o.now() - t1, refused), key: label });
          return called(res.statusCode, refused);
        }
        const sent = out ? out.bytes : plain;
        const headers = headersOf(req, route);
        if (route.token !== undefined) d.sign?.(headers, route.token);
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
        let refused = up.status >= 400 ? await bytesOf(up) : null, why = refused ? refusalText(up.headers, refused) : undefined;
        // Claude Code сжимает разговор по словам Anthropic, а Kimi говорит своими
        if (route.kind === KIMI && call && why && isLong(up.status, why)) {
          const said = tooLong(tokensOf(call), s?.pair.window, why).body;
          refused = Buffer.from(JSON.stringify(said)), why = said.error.message;
          delete up.headers["content-encoding"];
        }
        const mends = !!why && !!d.mends?.(up.status, why);
        let verdict: Verdict = { act: "pass" };
        if (route.account) verdict = await o.seen({ account: route.account, kind: route.kind!, tail: route.tail!, ...(s?.project ? { project: s.project } : {}), who: whose }, { status: up.status, headers: up.headers, waited, ...(why ? { refusal: why, mends } : {}), line: line(up.status, ms, why) });
        else {
          if (model || up.status >= 400) o.log[up.status < 400 || mends ? "info" : "warn"]("call", { ...whose, ...line(up.status, ms, why), key: route.name });
          // провайдер не принял ключ: значение забыто — следующий вызов спросит службу
          if (up.status === 401 && route.name) o.keys.refused(route.name, keyTail(route.key!));
        }
        // аккаунт ответил пробе: её окна уже у службы
        if (who.run) o.probed(who.run.account);
        if (verdict.act === "pass") {
          // принятый вызов разговора продлевает тёплую сессию; итог уходит Host с заголовками ответа — раньше записи ответа в разговоре
          if (up.status < 400 && door.texts && s && route.account) o.seats.touch(s.serial, route.account);
          // без слов отказа Host о нём человеку не скажет
          called(up.status, mends ? undefined : why);
          const ear = listen();
          await pass(up, res, refused, d.status?.(up.status), ear);
          return ear.ended();
        }
        if (verdict.act === "wait" && verdict.ms) {
          // короткая пауза провайдера: тот же вызов на том же аккаунте — место не выбирается заново
          waited = true;
          await sleep(verdict.ms, signal);
          continue;
        }
        if (verdict.act === "next" && verdict.paused) paused.add(route.account!);
        await next(verdict.act === "wait");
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
