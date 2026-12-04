// Прокси модели на 127.0.0.1: через него идёт каждый запрос харнеса к модели. Чей запрос и где в его теле тексты, знает диалект — дверь харнеса
// (dialect.ts); куда идти и чьим секретом — маршрут модуля аккаунтов на каждом вызове. Прокси только везёт вызов: ставит токен аккаунта или ключ провайдера и по слову соседа отдаёт ответ,
// шлёт тот же вызов на следующий аккаунт или ждёт короткую паузу. Правила флота — у службы rewrite (rewrite.get).
// Тела ответа не читает и переписку не пишет: её пишет сам claude в файл сессии; у отказа провайдера читает причину — она идёт в строку журнала вызова.
// Недоступный прокси и оборванный поток claude повторяет сам.
// Пускает прокси только с секретом названного (host.secret): адрес местный, и без секрета вызов модели на аккаунте флота получил бы любой процесс компьютера.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { join } from "node:path";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { READ_MS, Refusal, rewriteGet, within } from "@sb/protocol";
import type { Clock } from "../../core/clock.ts";
import type { HostApi, Module } from "../../core/contract.ts";
import type { AccountsApi, Answered, Route } from "../accounts/contract.ts";
import { enter, HOOK_SECRET, type Entered } from "./dialect.ts";
import { compile, type Hits, type Rule, type Scope } from "./rules.ts";
import { countTokens, messages, sendJson } from "./muse/handle.ts";
import { museVersion } from "./muse/headers.ts";
import { bytesOf, refusalText, send } from "./upstream.ts";

type Json = Record<string, any>;
const refuse = (word: string, why?: string) => new Refusal(word, why);

/** вид кадра «изменилось» о правилах: его шлёт хозяин правил — служба rewrite */
const RULES = "rewrite";
const NAME = /^[A-Za-z0-9_-]+$/;
/** Незаконченным вызовам при остановке: потом обрыв — claude повторит их на новом Host. */
const STOP_MS = 5_000;
/** Запрос и ответ провайдера, которые прокси передаёт: заголовки соединения — своё у каждой стороны. */
const HOP = new Set(["host", "connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "content-length", "te", "trailer"]);
const CHECK_PROMPT = "Ответь одним словом: ok";
/** Путь двери харнеса: сюда шлёт события хук-команда agy. */
const HOOK_PATH = "/agy/hook";

/** Перевод протокола нужен провайдеру Meta: у него Responses API, а не Messages. */
/** Протоколы, которые прокси переводит в OpenAI Responses: Meta и ChatGPT — тот же перевод со своим диалектом. */
const TRANSLATED = new Set(["openai", "meta", "chatgpt"]);
/** Адрес провайдера с версией API: назван с ней — как есть, без неё — /v1. */
const versioned = (to: string) => { const root = to.replace(/\/+$/, ""); return /\/v\d+$/.test(root) ? root : `${root}/v1`; };

/** Ответ разового запуска: модель и время или причина словами самого claude. */
function checked(code: number | null, out: string): { ok: boolean; word: string } {
  const line = out.trim().split("\n").at(-1) ?? "";
  try {
    const r = JSON.parse(line) as { is_error?: boolean; result?: string; duration_ms?: number; modelUsage?: Record<string, unknown> };
    if (code !== 0 || r.is_error) return { ok: false, word: r.result ?? `claude вышел с кодом ${code}` };
    return { ok: true, word: `ключ принят, отвечает ${Object.keys(r.modelUsage ?? {})[0] ?? "модель"}, ${r.duration_ms} мс` };
  } catch {
    return { ok: false, word: out.trim().slice(-300) || `claude вышел с кодом ${code}` };
  }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => done(Buffer.concat(chunks)));
    req.on("error", fail);
  });
}

/** Заголовки claude к провайдеру: слово-заглушку заменяет настоящий секрет. Токен аккаунта Claude идёт только в Authorization;
 *  ключ провайдера — и в x-api-key, и в Authorization. */
export function headersOf(req: IncomingMessage, route: Pick<Route, "token" | "key">): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i]!;
    const low = name.toLowerCase();
    if (HOP.has(low) || low === "x-api-key" || low === "authorization") continue;
    out[name] = req.rawHeaders[i + 1]!;
  }
  if (route.token !== undefined) return { ...out, authorization: `Bearer ${route.token}` };
  return { ...out, "x-api-key": route.key ?? "", authorization: `Bearer ${route.key ?? ""}` };
}

/** Пауза по часам ядра с обрывом: вызов снят или Host останавливается — ждать больше нечего. */
const sleep = (clock: Clock, ms: number, signal: AbortSignal) =>
  new Promise<void>((done, fail) => {
    const t = clock.setTimeout(done, ms);
    signal.addEventListener("abort", () => (clock.clearTimeout(t), fail(new Error("вызов снят во время паузы"))), { once: true });
  });

/** Что предъявлено у двери: программа модели шлёт слово своего ключа в Authorization или в x-api-key. */
function presented(req: IncomingMessage): string[] {
  const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1];
  const key = req.headers["x-api-key"];
  return [bearer, typeof key === "string" ? key : undefined].filter((x): x is string => !!x);
}

export function make(): Module {
  let host: HostApi;
  /** Чей секрет ждать у двери: сессии — по её позывному (разговор харнес может начать заново, позывной тот же); разового запуска Host
   *  (проба аккаунта, проверка ключа) — по его номеру; у двери с общим входом — секрет харнеса, и только для его сессий. null — пускать некого. */
  const holder = (door: Entered): string | null => {
    if (!door.session) return null;
    if (!door.shared) return host.sessions().find((x) => x.info.sessionId === door.session)?.callsign ?? door.session;
    const s = host.session(door.session);
    return s && host.harness(s.spec.key) === door.shared ? door.shared : null;
  };
  /** Предъявлен ли секрет названного. Сравнение — одно на все двери. */
  const admits = (req: IncomingMessage, name: string | null): boolean => {
    if (!name) return false;
    const want = Buffer.from(host.secret(name));
    return presented(req).some((given) => { const got = Buffer.from(given); return got.length === want.length && timingSafeEqual(got, want); });
  };
  const accounts = () => {
    const api = host.module<AccountsApi>("host-accounts");
    if (!api) throw refuse("no_accounts", "модуля аккаунтов нет в этом Host");
    return api;
  };
  let server: Server;
  let port = 0;
  /** правила флота; null — ещё не прочитаны */
  let rules: ReturnType<typeof compile> | null = null;
  /** список правил флота, как он записан: для проверки на тексте */
  let listed: Rule[] = [];
  let loading: Promise<ReturnType<typeof compile>> | null = null;
  /** Версия Muse по серверу Meta: сервер — из адреса ключа. */
  const versions = new Map<string, Promise<string>>();
  /** идущие проверки ключа: id сессии проверки → маршрут */
  const checks = new Map<string, Route>();
  const sockets = new Set<Socket>();
  const calls = new Set<AbortController>();

  /** Правила флота: один запрос на всех, кто ждёт; ответа нет — отказ, правила прежние. */
  function loadRules(): Promise<ReturnType<typeof compile>> {
    loading ??= (async () => {
      try {
        const r = await within(host.call(rewriteGet, {}), READ_MS, "нет ответа", host.clock).catch((e: unknown) => {
          const x = e as Refusal;
          throw refuse("rules_unavailable", `rewrite.get: ${x.word ?? "offline"}${x.why ? ` — ${x.why}` : ""}`);
        });
        const list = r.rules as Rule[];
        const next = compile(list);
        listed = list;
        for (const [name, why] of Object.entries(next.flaws)) host.log.warn("rule", { word: "bad_rule", why: `${name}: ${why} — правило не применяется` });
        rules = next;
        return next;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  /** Перечитать правила вне вызова модели: не ответили — правила прежние, причина в журнале. */
  function reread(): void {
    void loadRules().catch((e) => host.log.warn("rule", { word: (e as { word?: string }).word ?? "rules_unavailable", why: `${(e as { why?: string }).why ?? e}: правила прежние` }));
  }

  /** Версия Muse: один запрос к каналу сервера из адреса ключа; не ответил — следующий вызов Meta спросит снова. */
  function muse(base: string): Promise<string> {
    const server = new URL(base).origin;
    const asked = versions.get(server) ?? museVersion(server, AbortSignal.timeout(READ_MS)).catch((e) => {
      versions.delete(server);
      throw refuse("muse_version", String((e as Error).message ?? e));
    });
    versions.set(server, asked);
    return asked;
  }

  /** Вызов проверки ключа идёт своим маршрутом; вызов сессии — маршрутом модуля аккаунтов. */
  async function routeOf(sid: string, tried: string[], asked?: string): Promise<Route> {
    return checks.get(sid) ?? accounts().route(sid, tried, asked);
  }

  /** Ответ провайдера — claude как есть: статус, заголовки, байты. read — тело отказа, уже прочитанное ради причины. */
  async function pass(up: Awaited<ReturnType<typeof send>>, res: ServerResponse, read: Buffer | null): Promise<void> {
    const headers = Object.fromEntries(Object.entries(up.headers).filter(([k]) => !HOP.has(k)));
    res.writeHead(up.status, headers as Record<string, string | string[]>);
    if (read) return void res.end(read);
    await new Promise<void>((done) => {
      up.body.on("error", () => res.destroy());
      res.on("close", done);
      up.body.pipe(res);
    });
  }

  /** Дверь харнеса: хук-команда agy зовёт Host по адресу прокси — второго местного адреса у Host нет. Событие называет свой разговор;
   *  что оно значит и что ответить, знает движок сессии: прокси только передаёт. Сессии разговора нет — пустой ответ: хук ничего не меняет. */
  async function hook(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!admits(req, HOOK_SECRET)) {
      host.log.warn("proxy", { word: "unknown_session", why: "хук харнеса без секрета: событие не принято" });
      return sendJson(res, 403, {});
    }
    let answer: unknown = {};
    try {
      const event = JSON.parse((await readBody(req)).toString("utf8")) as Record<string, unknown>;
      const s = host.sessions().find((x) => x.info.sessionId === event.conversationId);
      if (s) answer = await s.hook(event);
    } catch (e) {
      host.log.warn("proxy", { word: "hook", why: `хук харнеса не обработан: ${(e as Error).message}` });
    }
    sendJson(res, 200, answer ?? {});
  }

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "POST" && req.url === HOOK_PATH) return hook(req, res);
    const ac = new AbortController();
    calls.add(ac);
    res.on("close", () => {
      if (!res.writableFinished) ac.abort();
      calls.delete(ac);
    });
    // дверь диалекта: чья сессия, путь у провайдера, несёт ли тело разговор
    const door = enter(req), d = door.dialect;
    /** Отказ самого прокси — в форме ошибки провайдера этого харнеса: статус по слову выбирает диалект. */
    const say = (word: string, why?: string) => {
      const e = d.refuse(word, why ? `${word}: ${why}` : word);
      if (!res.headersSent) sendJson(res, e.status, e.body);
      else res.destroy();
    };
    const sid = door.session;
    // секрет — первым: без него нет ни чтения тела, ни маршрута, ни выбора аккаунта
    if (!admits(req, holder(door))) {
      host.log.warn("proxy", { word: "unknown_session", why: `${sid || "без имени"}: секрет не предъявлен или чужой` });
      return say("unknown_session", "секрет сессии не предъявлен");
    }
    const acc = checks.has(sid) ? null : accounts();
    /** аккаунты, которые этот вызов уже пробовал: не больше, чем их есть — у соседа кончатся годные */
    const tried: string[] = [];
    /** имя модели из вызова: по нему хозяин пары решает, какое имя слать */
    let asked: string | undefined;
    /** Маршрут вызова; отказ — ответ сессии словом. */
    const routed = async (): Promise<Route | null> => {
      try {
        return await routeOf(sid, tried, asked);
      } catch (e) {
        const { word, why } = e as { word: string; why?: string };
        host.log.warn("proxy", { word, why: `${sid || "без id сессии"}: ${why ?? word}` });
        say(word, why);
        return null;
      }
    };
    let route: Route | null = null;
    try {
      const path = door.path;
      const body = await readBody(req);
      /** тело с разговором; у остальных запросов харнеса тело идёт как есть */
      let anth: Json | null = null;
      if (door.texts) {
        try {
          anth = JSON.parse(body.toString("utf8"));
        } catch {
          return say("bad_json", "тело запроса — не JSON");
        }
        asked = anth ? d.model(anth) : undefined;
      }
      route = await routed();
      if (!route) return;
      const set = rules ?? (await loadRules().catch((e) => e as Error));
      if (set instanceof Error) {
        const { word, why } = set as unknown as { word: string; why?: string };
        host.log.warn("proxy", { word, why });
        return say(word, why);
      }
      // правила — по текстам тела, которые называет диалект; срабатывания идут в строку журнала вызова
      const hits: Hits = {};
      if (anth && !set.empty) d.walk(anth, (scope, text) => set.apply(scope, asked ?? "", text, hits));
      const fired = Object.values(hits).reduce((n, x) => n + x, 0);
      const edited = fired > 0;
      let waited = false;
      /** тело вызова, как его прочли правила */
      const plain = anth && edited ? Buffer.from(JSON.stringify(anth)) : body;
      /** тело с именем модели маршрута: считается раз на имя и уходит на каждом проходе — повтор и следующий аккаунт; исходное тело не меняется */
      const renamed = new Map<string, { anth: Json; bytes: Buffer }>();
      for (;;) {
        // какое имя модели слать, решил хозяин пары: прокси только подставляет
        const want = anth && route.model && route.model !== asked ? route.model : undefined;
        if (want && !renamed.has(want)) {
          const copy = { ...anth! };
          d.rename(copy, want);
          renamed.set(want, { anth: copy, bytes: Buffer.from(JSON.stringify(copy)) });
        }
        const out = want ? renamed.get(want)! : null;
        const model = want ?? asked;
        const sent = out ? out.bytes : plain;
        const call = out ? out.anth : anth;
        const seen = (status: number, headers: Answered["headers"], ms: number, why?: string) => acc?.answer(route!, { status, headers, path, ms, hops: tried.length, waited, ...(model ? { model } : {}), ...(fired ? { rules: fired } : {}), ...(why ? { why } : {}) }) ?? ({ act: "pass" } as const);
        const t0 = Date.now();
        // подсчёт токенов стороннему провайдеру не уходит: адрес есть не у каждого (OpenRouter отвечает 404), а оценку прокси даёт сам — одну для любого стороннего пути
        if (route.key && call && path.startsWith("/v1/messages/count_tokens")) return countTokens(res, call, { key: "", base: "", version: "", dialect: "openai", author: "", label: route.name ?? "" });
        if (TRANSLATED.has(route.protocol)) {
          const meta = route.protocol === "meta";
          const chatgpt = route.protocol === "chatgpt";
          const label = meta ? "Meta" : (route.name ?? "провайдер");
          if (!call) return say("not_supported", `${req.method} ${path}: у ${label} только /v1/messages`);
          const creds = { key: route.key ?? "", base: chatgpt ? route.to.replace(/\/+$/, "") : versioned(route.to), version: meta ? await muse(route.to) : "", dialect: meta ? ("meta" as const) : chatgpt ? ("chatgpt" as const) : ("openai" as const), author: `${route.name ?? ""}/${route.model ?? ""}`, label, ...(route.window ? { window: route.window } : {}) };
          const refused = await messages(res, call, creds, ac.signal, (why) => host.log.info("gap", { why: `${sid}: ${why}` }), host.clock);
          seen(res.statusCode, {}, Date.now() - t0, refused);
          return;
        }
        const up = await send(`${route.to.replace(/\/+$/, "")}${path}`, { method: req.method ?? "GET", headers: headersOf(req, route), body: sent.length ? sent : undefined, signal: route.signal ? AbortSignal.any([ac.signal, route.signal]) : ac.signal });
        // время провайдера — до заголовков ответа: у потока это время до первого слова.
        // Вызов рвёт и claude (закрыл соединение), и модуль аккаунтов — сигналом маршрута: аккаунт сессии ей закрыли или её перевели.
        // По сигналу соединение с claude закрывается, и claude повторяет вызов сам: повтор получит новый маршрут.
        const ms = Date.now() - t0;
        host.meter.time("provider", ms);
        if (up.status >= 500 || up.status === 429) host.meter.count("provider.failed");
        // отказ — короткое тело с причиной: читается целиком, причина встаёт в строку журнала вызова; claude получает те же байты
        const refused = up.status >= 400 ? await bytesOf(up) : null;
        const verdict = seen(up.status, up.headers, ms, refused ? refusalText(up.headers, refused) : undefined);
        if (verdict.act === "pass") return await pass(up, res, refused);
        if (verdict.act === "wait") {
          // короткая пауза Claude: тот же вызов на том же аккаунте
          waited = true;
          await sleep(host.clock, verdict.ms, ac.signal);
          continue;
        }
        tried.push(route.account!);
        waited = false;
        acc?.done(route);
        route = null;
        route = await routed();
        if (!route) return;
      }
    } catch (e) {
      const { word, why } = e as { word?: string; why?: string };
      if (word) return say(word, why);
      if (ac.signal.aborted || route?.signal?.aborted) return void res.destroy();
      host.meter.count("provider.failed");
      host.log.warn("proxy", { word: "upstream", why: String((e as Error).message ?? e) });
      say("upstream", String((e as Error).message ?? e));
    } finally {
      if (route) acc?.done(route);
    }
  }

  /** Проверка ключа: разовый запуск claude через прокси, как у сессии на этом ключе; значение ключа не попадает ни в аргументы, ни в окружение: в окружении — секрет этого запуска. */
  async function keyCheck(name: string): Promise<{ ok: boolean; word: string }> {
      if (!NAME.test(name)) throw refuse("bad_input", "имя ключа — латиница, цифры, - и _");
    const route = await accounts().keyRoute(name);
    const sid = randomUUID();
    const dir = mkdtempSync(join(host.dataDir, "keycheck-"));
    checks.set(sid, route);
    try {
      const args = ["-p", CHECK_PROMPT, "--output-format", "json", "--no-session-persistence", "--session-id", sid];
      const env = { ...route.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, CLAUDE_CODE_OAUTH_TOKEN: host.secret(sid), CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_MAX_RETRIES: "0" };
      const { code, out } = await host.cli(args, { env });
      return checked(code, out);
    } finally {
      checks.delete(sid);
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  return {
    // прокси машины — у каждой сессии: адрес провайдера знает route
    name: "host-proxy",
    compose: () => ({ proxy: `http://127.0.0.1:${port}` }),
    requests: {
      "key.check": ({ name }: { name: string }) => keyCheck(name),
      /** Проверка правил на тексте: тот же движок, что у запросов к модели. Без rules — правила флота как есть. */
      async "rules.test"({ text, scope = "user", model = "", rules: given }: { text: string; scope?: Scope; model?: string; rules?: Rule[] }) {
        if (!given && !rules) await loadRules();
        const set = compile(given ?? listed);
        const hits: Record<string, number> = {};
        return { after: set.apply(scope, model, text, hits), hits, flaws: set.flaws };
      },
    },
    on: {
      changed(c) {
        if (c.kind === RULES) reread();
      },
      // кадры «изменилось» за время обрыва не догоняются: правила читаются заново с каждой принятой связью
      linked: reread,
    },
    /** Порт свой и тот же после перезапуска: процессы claude, которых держатели пережили, идут на прежний адрес. */
    async start(h) {
      host = h;
      const saved = h.store<{ port: number }>();
      server = createServer((req, res) => void serve(req, res));
      server.on("connection", (s) => {
        sockets.add(s);
        s.on("close", () => sockets.delete(s));
      });
      await new Promise<void>((done, fail) => {
        server.once("error", fail);
        server.listen(saved.get()?.port ?? 0, "127.0.0.1", () => done());
      });
      port = (server.address() as { port: number }).port;
      // пробы аккаунтов идут через этот же прокси
      host.module<AccountsApi>("host-accounts")?.proxied(`http://127.0.0.1:${port}`);
      saved.set({ port });
    },
    async stop() {
      server.close();
      server.closeIdleConnections();
      const idle = new Promise<void>((done) => server.once("close", () => done()));
      await within(idle, STOP_MS, "вызовы не кончились", host.clock).catch(() => {
        host.log.info("proxy_stop", { why: `незаконченных вызовов ${calls.size}: оборваны — claude повторит их` });
      });
      for (const c of calls) c.abort();
      for (const s of sockets) s.destroy();
    },
  };
}
