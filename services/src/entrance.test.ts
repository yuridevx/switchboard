import { describe, expect, it, vi } from "vitest";
import { CALL_MS, fail, MAX_FRAME, type ObsRow, type Reply } from "@sb/protocol";
import type { Env } from "./env.ts";
import { env, newFleet, stand } from "../test/stand.ts";
import { RECORDS_MS } from "./records.ts";

describe("вход служб", () => {
  it("не кадр и кадр без id — 400 bad_frame", async () => {
    const s = stand();
    for (const body of ["не json", '{"id":"1"}', '{"type":"prefs.get"}']) {
      const res = await s.http("/call", { method: "POST", body });
      expect(res.status).toBe(400);
      expect((await res.json<Reply>()).error).toBe("bad_frame");
    }
  });

  it("запроса нет в договоре — unknown_request словом", async () => {
    const s = stand();
    expect(await s.ask("no.such")).toMatchObject({ ok: false, error: "unknown_request" });
    // запрос посреднику машины идёт местным каналом Host: вход служб его не обслуживает и на машину не доставляет
    expect(await s.ask("proxy.secret", { id: "agy" })).toMatchObject({ ok: false, error: "unknown_request" });
    expect(s.seen.delivered).toHaveLength(0);
  });

  it("без пропуска и с чужим пропуском — bad_key", async () => {
    const s = stand();
    expect(await s.ask("prefs.get", {}, null)).toMatchObject({ ok: false, error: "bad_key" });
    expect(await s.ask("prefs.get", {}, "knobody")).toMatchObject({ ok: false, error: "bad_key" });
  });

  it("не админ зовёт выкладку сборки — forbidden, обработчик не вызван", async () => {
    const s = stand();
    expect(await s.ask("builds.deploy", { build: 7 }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    // обработчик на несуществующую сборку ответил бы not_found и ничего бы не разослал
    expect(s.seen.broadcasts).toHaveLength(0);
    expect(((await s.ask("builds.list")).result as { stable: number | null }).stable).toBeNull();
  });

  it("запрос только для машины от устройства — forbidden", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-secret-1234" });
    expect(await s.ask("keys.value", { name: "orca" }, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("keys.value", { name: "orca" }, "klaptop")).toMatchObject({ ok: true, result: { value: "sk-secret-1234" } });
  });

  it("запрос только с устройства: пропуск машины и сессия админа от её имени — forbidden; устройство не админа — forbidden; устройство админа проходит права", async () => {
    const s = stand();
    const repos = { repos: ["yuridevx/switchboard"] };
    expect(await s.ask("repos.set", repos, "klaptop")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("repos.set", repos, "klaptop", "site@laptop")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("repos.set", repos, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("repos.set", repos, "kyura1")).toMatchObject({ ok: true });
  });

  it("запрос сессии на чужой машине — forbidden, кадр не доставлен", async () => {
    const s = stand();
    expect(await s.ask("message", { to: "site@oleg-mac", text: "привет" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(s.seen.delivered).toHaveLength(0);
  });

  it("запрос сессии на своей машине доставлен с отправителем и trace; отрезки пути сложены", async () => {
    const s = stand();
    const r = await s.ask("message", { to: "site@laptop", text: "привет", лишнее: 1 }, "kanya1");
    expect(r.ok).toBe(true);
    expect(s.seen.delivered).toHaveLength(1);
    const f = s.seen.delivered[0]!;
    expect(f).toMatchObject({ type: "message", to: "site@laptop", text: "привет", from: "pult~anya@example.com" });
    expect(f.trace).toBe(r.trace);
    // поля вне схемы до машины не доходят
    expect(f).not.toHaveProperty("лишнее");
    expect(r.spans?.map((x) => x.part)).toEqual(["host", "services"]);
  });

  it("машина говорит за свою сессию: отправитель — позывной; чужой позывной — отказ", async () => {
    const s = stand();
    await s.ask("message", { to: "docs@server", text: "обнови" }, "klaptop", "site@laptop");
    expect(s.seen.delivered[0]!.from).toBe("site@laptop");
    expect(await s.ask("message", { to: "docs@server", text: "обнови" }, "klaptop", "site@server")).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("ввод не по схеме — bad_input с причиной, обработчик не вызван", async () => {
    const s = stand();
    const r = await s.ask("session.open", { to: "@laptop", spec: { name: "site", cwd: 5 } });
    expect(r).toMatchObject({ ok: false, error: "bad_input" });
    expect(r.why).toContain("spec.cwd");
    expect(s.seen.delivered).toHaveLength(0);
  });

  it("запрос объекту флота уходит платформе с тем, кто пришёл; приём приглашения — без пропуска, флот из приглашения", async () => {
    const s = stand();
    expect(await s.ask("passes", {}, "kanya1")).toMatchObject({ ok: true, result: { called: "passes" } });
    expect(s.seen.fleetCalls[0]).toMatchObject({ fleet: s.fleet, who: { person: "~anya@example.com" } });
    expect(await s.ask("redeem", { invite: `${s.fleet}:kinvite1:${"x".repeat(20)}` }, null)).toMatchObject({ ok: true });
    expect(s.seen.fleetCalls[1]).toMatchObject({ fleet: s.fleet, who: null, frame: { type: "redeem" } });
  });

  it("обработчик бросил ошибку — module_failed; следующий запрос модуля обслужен", async () => {
    const s = stand();
    s.state.broadcastFails = true;
    expect(await s.ask("rewrite.set", { rules: [] })).toMatchObject({ ok: false, error: "module_failed" });
    s.state.broadcastFails = false;
    expect(await s.ask("rewrite.get")).toMatchObject({ ok: true });
  });

  it("строка наблюдения — только об отказе, со словом и отрезками; удачный запрос и сами запросы наблюдения не пишутся", async () => {
    const s = stand();
    await s.ask("message", { to: "site@laptop", text: "привет" });
    s.state.answer = (f) => ({ ...fail(f.id!, "busy", "сессия занята"), spans: [{ part: "host", ms: 3 }] });
    const sent = await s.ask("message", { to: "site@laptop", text: "ещё" });
    const rows = ((await s.ask("obs.recent", {})).result as { rows: ObsRow[] }).rows;
    expect(rows.map((r) => [r.type, r.word])).toEqual([["message", "busy"]]);
    expect(rows[0]).toMatchObject({ trace: sent.trace, from: "pult~yuri@example.com", to: "site@laptop", why: "сессия занята" });
    expect(rows[0]!.spans?.map((x) => x.part)).toEqual(["host", "services"]);
    expect(((await s.ask("obs.recent", {})).result as { rows: ObsRow[] }).rows).toHaveLength(1);
  });

  it("два флота в одной выкладке не видят записей друг друга", async () => {
    const a = stand(newFleet()), b = stand(newFleet());
    await a.ask("repos.set", { repos: ["team/site"] });
    expect((await a.ask("repos.get")).result).toEqual({ repos: ["team/site"] });
    expect((await b.ask("repos.get")).result).toEqual({ repos: [] });
  });

  it("соединения /f и /m уходят в платформу как есть; /health отвечает", async () => {
    const s = stand();
    expect(await (await s.http(`/f/${s.fleet}`)).text()).toBe("platform");
    expect(await (await s.http(`/m/${s.fleet}/laptop`)).text()).toBe("platform");
    expect(s.seen.fetched.map((r) => new URL(r.url).pathname)).toEqual([`/f/${s.fleet}`, `/m/${s.fleet}/laptop`]);
    expect(await (await s.http("/health")).json()).toMatchObject({ ok: true, part: "services", digest: "d1" });
    // здоровье платформы — проход в неё по её адресу /health
    expect(await (await s.http("/health/platform")).text()).toBe("platform");
    expect(new URL(s.seen.fetched.at(-1)!.url).pathname).toBe("/health");
  });
});

describe("вход: только владелец машины", () => {
  it("перезапуск Host: владелец и админ — доставлено Keeper; достающий до машины, но не владелец — forbidden", async () => {
    const s = stand();
    // Аня достаёт до laptop (общий проект с Юрой), но владелец — Юра
    expect(await s.ask("part.restart", { to: ".keeper@laptop", part: "host" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(s.seen.delivered).toHaveLength(0);
    expect((await s.ask("part.restart", { to: ".keeper@laptop", part: "host" }, "kyura1")).ok).toBe(true);
    expect(s.seen.delivered.at(-1)).toMatchObject({ type: "part.restart", part: "host", to: ".keeper@laptop" });
    // своя машина — можно и не админу
    expect((await s.ask("part.restart", { to: ".keeper@oleg-mac", part: "host" }, "koleg1")).ok).toBe(true);
  });

  // источник: дизайн «Машина для скриптов», слово владельца 5 дек. — скрипты на любой машине исполняет Keeper; запускает тот, кто достаёт
  it("скрипт: вызывающий называет машину, вход ставит адрес её Keeper — на обычной машине и на машине для скриптов; без общего проекта — forbidden", async () => {
    const s = stand();
    s.machines.find((m) => m.name === "server")!.kind = "scripts";
    // Аня достаёт до машин Юры через общий проект: пометки «только владельцу» у скриптов нет
    expect((await s.ask("shell.run", { to: "@laptop", script: "date" }, "kanya1")).ok).toBe(true);
    expect((await s.ask("shell.run", { to: "@server", script: "date" }, "kanya1")).ok).toBe(true);
    expect((await s.ask("shell.wait", { to: "@server", run: "r1" }, "klaptop", "site@laptop")).ok).toBe(true);
    expect(s.seen.delivered.map((f) => [f.type, f.to, f.from])).toEqual([
      ["shell.run", ".keeper@laptop", "pult~anya@example.com"], ["shell.run", ".keeper@server", "pult~anya@example.com"], ["shell.wait", ".keeper@server", "site@laptop"],
    ]);
    // Олег с Юрой проектов не делит
    expect(await s.ask("shell.run", { to: "@server", script: "date" }, "koleg1")).toMatchObject({ ok: false, error: "forbidden", why: "до машины server вы не достаёте" });
    expect(s.seen.delivered).toHaveLength(3);
  });

  // источник: тикет w1299, проба в коробке 24 дек. — с проектом сессия получает его память, а машина сверяла только то, что проект есть
  it("сессия в проекте: открыть её в нём и перевести в него может участник и админ; остальным — forbidden, кадр не доставлен", async () => {
    const s = stand(), spec = { name: "site", cwd: "~/p" }, no = { ok: false, error: "forbidden", why: "проект docs — не ваш" };
    s.state.projects = [{ id: "site", name: "Сайт", members: ["~oleg@example.com", "~anya@example.com"] }, { id: "docs", name: "Документы", members: ["~yuri@example.com"] }];
    for (const [key, as] of [["koleg1"], ["kolegm", "site@oleg-mac"]] as const) {
      expect(await s.ask("session.open", { to: "@oleg-mac", spec: { ...spec, project: "docs" } }, key, as)).toMatchObject(no);
      expect(await s.ask("session.update", { to: "site@oleg-mac", patch: { project: "docs" } }, key, as)).toMatchObject(no);
    }
    // общий проект открывает машину, но не остальные проекты её хозяина
    expect(await s.ask("session.open", { to: "@laptop", spec: { ...spec, project: "docs" } }, "kanya1")).toMatchObject(no);
    expect(s.seen.delivered).toHaveLength(0);
    for (const [key, to, project] of [["koleg1", "oleg-mac", "site"], ["kanya1", "laptop", "site"], ["kyura1", "laptop", "site"]] as const) {
      expect((await s.ask("session.open", { to: `@${to}`, spec: { ...spec, project } }, key)).ok).toBe(true);
      expect((await s.ask("session.update", { to: `site@${to}`, patch: { project } }, key)).ok).toBe(true);
    }
    expect((await s.ask("session.update", { to: "site@oleg-mac", patch: { project: null } }, "koleg1")).ok).toBe(true);
    expect(s.seen.delivered).toHaveLength(7);
  });

  // чьё: приёмка code-triage 24 дек. — отказ перечислял любому вошедшему все проекты флота, и чужие тоже
  it.each([
    ["человек", "koleg1", undefined, "проекта нет-такого нет"],
    ["сессия участника", "kolegm", "site@oleg-mac", "проекта нет-такого нет; ваши: site — Сайт"],
    ["сессия админа", "klaptop", "site@laptop", "проекта нет-такого нет; ваши: site — Сайт, docs — Документы"],
  ])("проекта нет: %s — в отказе только то, что ему видно", async (_, key, as, why) => {
    const s = stand();
    s.state.projects = [{ id: "site", name: "Сайт", members: ["~oleg@example.com"] }, { id: "docs", name: "Документы", members: ["~anya@example.com"] }];
    expect(await s.ask("board.get", { project: "нет-такого" }, key, as)).toMatchObject({ ok: false, error: "no_project", why });
  });

  it("машина для скриптов: запрос сессии и запрос Host — scripts_only, кадр не доставлен; на обычной машине те же запросы доставлены", async () => {
    const s = stand();
    s.machines.find((m) => m.name === "server")!.kind = "scripts";
    const no = { ok: false, error: "scripts_only", why: "машина server — для скриптов: сессий не держит" };
    expect(await s.ask("session.open", { to: "@server", spec: { name: "site", cwd: "~/p" } }, "kyura1")).toMatchObject(no);
    expect(await s.ask("message", { to: "site@server", text: "привет" }, "kyura1")).toMatchObject(no);
    expect(await s.ask("machine.dirs", { to: "@server" }, "kyura1")).toMatchObject(no);
    expect(s.seen.delivered).toHaveLength(0);
    expect((await s.ask("session.open", { to: "@laptop", spec: { name: "site", cwd: "~/p" } }, "kyura1")).ok).toBe(true);
    expect(s.seen.delivered.at(-1)).toMatchObject({ type: "session.open", to: "@laptop" });
  });

  // чьё: слово приёмки PR (5 дек.) — обычный запрос сессии и машине не платит вторым обращением к объекту флота
  it("право запроса спрашивается у объекта флота только там, где он может отказать: машина для скриптов или запрос «только владельцу»", async () => {
    const s = stand();
    s.machines.find((m) => m.name === "server")!.kind = "scripts";
    expect((await s.ask("message", { to: "site@laptop", text: "привет" }, "kyura1")).ok).toBe(true);
    expect((await s.ask("machine.journal", { to: "@laptop" }, "kyura1")).ok).toBe(true);
    expect(s.seen.gates).toEqual([]);
    await s.ask("message", { to: "site@server", text: "привет" }, "kyura1");
    await s.ask("part.restart", { to: ".keeper@laptop", part: "host" }, "kyura1");
    expect(s.seen.gates).toEqual([{ name: "message", machine: "server" }, { name: "part.restart", machine: "laptop" }]);
  });
});

describe("вход: сообщение человеку", () => {
  // чьё: дизайн «Единый API» (23 дек. 2026) — написать сессии и человеку: одно имя, кому — говорит адрес
  it("message на адрес человека исполняет хозяин людей: ответ — принявшие устройства; машину не спрашивают; файл и адрес устройства — отказ словом", async () => {
    const s = stand();
    const say = (fields: Record<string, unknown>) => s.ask("message", { to: "~anya@example.com", text: "какой адрес стенда?", ...fields }, "klaptop", "site@laptop");
    expect(await say({})).toMatchObject({ ok: true, result: { online: false, devices: [] } });
    expect(s.seen.delivered).toEqual([]);
    expect(await say({ files: [{ name: "a.txt", hash: "a".repeat(64), size: 1 }] })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("file_send") });
    expect(await say({ to: "phone~anya@example.com" })).toMatchObject({ ok: false, error: "bad_input", why: "to: позывной вида site@laptop или человек вида ~a@b.c" });
  });
});

describe("вход: предел ответа", () => {
  // слово пользователя 2 нояб.: «у всех операций должен быть лимит»
  it("машина не ответила за предел — timeout с причиной словами; отказ записан строкой наблюдения", async () => {
    const s = stand();
    // платформа приняла кадр и молчит
    s.platform.deliver = () => new Promise(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const waiting = s.ask("message", { to: "site@laptop", text: "привет" });
      await vi.advanceTimersByTimeAsync(CALL_MS + 1000);
      const r = await waiting;
      expect(r).toMatchObject({ ok: false, error: "timeout" });
      expect(r.why).toContain("машина не ответила");
    } finally {
      vi.useRealTimers();
    }
    const rows = ((await s.ask("obs.recent", {})).result as { rows: ObsRow[] }).rows;
    expect(rows.map((x) => [x.type, x.word])).toEqual([["message", "timeout"]]);
  });
});

describe("вход: предел записей", () => {
  // чьё: факт — дев-флот, 23 дек. 2026 (pmx6r0757-w1013): настройки человека и архив молчали по минуте-две, спросивший уходил раньше отказа, и в журнале
  // не оставалось ни строки; слово пользователя 2 нояб. — «у всех операций должен быть лимит»
  it("записи модуля молчат — отказ timeout через тридцать секунд называет, чьи; соседний модуль отвечает", async () => {
    const s = stand(), real = s.env.RECORDS, mute = real.idFromName(`${s.fleet}/prefs`).toString();
    let asked = 0;
    s.env.RECORDS = new Proxy(real, { get: (t, p) => (p === "get" ? (id: DurableObjectId) => (id.toString() === mute ? { run: () => (asked++, new Promise(() => {})) } : t.get(id)) : (Reflect.get(t, p) as (...a: unknown[]) => unknown).bind(t)) });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const got = s.ask("prefs.get", {});
      await vi.waitFor(() => expect(asked).toBe(1));
      expect(await s.ask("points.list", {})).toMatchObject({ ok: true });
      await vi.advanceTimersByTimeAsync(RECORDS_MS);
      expect(await got).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining(`записи ${s.fleet}/prefs не ответили за 30 с`) });
    } finally {
      vi.useRealTimers();
      s.env.RECORDS = real;
    }
  });
});

describe("файлы страницы", () => {
  // эталон 18 дизайна «Расход Cloudflare и список документов» — факт: треть обращений браузеров к Worker'у служб шла за файлами с хэшем в имени
  it("18 · файл с хэшем в имени хранится год и не перепроверяется; главная — как отдала платформа; файла под /assets/ нет — 404", async () => {
    const KEEP = "public, max-age=0, must-revalidate";
    const ASSETS = {
      fetch: async (req: Request) => {
        const { pathname } = new URL(req.url);
        const type = pathname === "/assets/index-abc123.js" ? "text/javascript" : "text/html; charset=utf-8";
        return new Response("x", { headers: { "content-type": type, "cache-control": KEEP } });
      },
    } as unknown as Fetcher;
    const s = stand(undefined, { env: { ASSETS } });
    const cache = async (path: string) => (await s.http(path)).headers.get("cache-control");
    expect(await cache("/assets/index-abc123.js")).toBe("public, max-age=31536000, immutable");
    expect(await cache("/")).toBe(KEEP);
    // слово владельца 5 дек.: файла нет — платформа отдаёт главную страницу, службы отвечают 404, а не HTML вместо скрипта
    const gone = await s.http("/assets/gone-000000.js");
    expect([gone.status, gone.headers.get("content-type")?.startsWith("text/html") ?? false]).toEqual([404, false]);
  });
});

describe("расход базы в строке запроса", () => {
  // эталон 20 дизайна «Расход Cloudflare и список документов» — факт: расход базы был виден только в счёте Cloudflare
  it("20 · строка запроса несёт счёт строк базы, прочитанных и записанных за запрос — вместе с работой после ответа", async () => {
    // что объекты базы сами назвали в ответах
    const told = { read: 0, written: 0 };
    const RECORDS = {
      idFromName: (name: string) => env.RECORDS.idFromName(name),
      get(id: DurableObjectId) {
        const stub = env.RECORDS.get(id);
        return {
          run: async (schema: string[], ops: never[]) => {
            const r = await stub.run(schema, ops);
            told.read += r.read;
            told.written += r.written;
            return r;
          },
        };
      },
    } as unknown as Env["RECORDS"];
    const s = stand(undefined, { env: { RECORDS } });
    for (let i = 0; i < 40; i++) await s.ask("prefs.set", { name: "k" + i, value: i });
    const lineOf = async (level: "log" | "warn", type: string, ask: () => Promise<unknown>) => {
      told.read = told.written = 0;
      const said = vi.spyOn(console, level).mockImplementation(() => {});
      try {
        await ask();
        return said.mock.calls.map(([l]) => JSON.parse(String(l))).find((l) => l.type === type);
      } finally {
        said.mockRestore();
      }
    };
    const read = await lineOf("log", "prefs.get", () => s.ask("prefs.get", {}));
    expect(read).toMatchObject({ msg: "запрос", ok: true, read: told.read, written: 0 });
    expect(read.read).toBeGreaterThanOrEqual(40);
    const wrote = await lineOf("log", "prefs.set", () => s.ask("prefs.set", { name: "k0", value: "новое" }));
    expect(wrote).toMatchObject({ msg: "запрос", written: told.written });
    expect(wrote.written).toBeGreaterThanOrEqual(1);
    // отказ: его строка наблюдения пишется после ответа и входит в счёт
    const refused = await lineOf("log", "message", () => s.ask("message", { to: "site@oleg-mac", text: "нет" }, "kanya1"));
    expect(refused).toMatchObject({ msg: "отказ", word: "forbidden", read: told.read, written: told.written });
    expect(refused.written).toBeGreaterThanOrEqual(1);
  });
});

describe("вход OAuth: платформа не ответила", () => {
  // устав: «прямой запрос … не прошёл — отказ словом»
  it("/token при молчащей платформе — 503 server_error, пропуск не выдан", async () => {
    const s = stand();
    s.platform.fleetCall = async () => { throw new Error("платформа упала"); };
    const res = await s.http("/token", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: `${s.fleet}:kinvite1:${"s".repeat(20)}`, code_verifier: "good", client_id: "https://c.example/c.json", redirect_uri: "https://c.example/cb" }).toString(),
    });
    expect(res.status).toBe(503);
    const body = await res.json<Record<string, unknown>>();
    expect(body).toMatchObject({ error: "server_error", error_description: "платформа не ответила" });
    expect(body.access_token).toBeUndefined();
  });
});

describe("адрес установки приложения", () => {
  /** Файлы страницы: разметка со ссылкой на манифест и сам манифест. */
  const ASSETS = {
    fetch: async (req: Request) => {
      const { pathname } = new URL(req.url);
      if (pathname === "/manifest.webmanifest") return Response.json({ name: "Switchboard", start_url: "/" });
      return new Response('<html><head><link rel="manifest" href="/manifest.webmanifest"></head><body></body></html>', { headers: { "content-type": "text/html" } });
    },
  } as unknown as Fetcher;
  const INVITE = "home:kinvite1:" + "s".repeat(20);

  // факт: проверено пользователем на iPhone — приложение с экрана «Домой» входит без вставки приглашения
  it("с приглашением: страница ссылается на манифест с приглашением, а его адрес запуска несёт приглашение", async () => {
    const s = stand(undefined, { env: { ASSETS } });
    const page = await (await s.http("/i?invite=" + encodeURIComponent(INVITE))).text();
    expect(page).toContain('href="/manifest.webmanifest?invite=' + encodeURIComponent(INVITE) + '"');
    const manifest = await (await s.http("/manifest.webmanifest?invite=" + encodeURIComponent(INVITE))).json<{ name: string; start_url: string }>();
    expect(manifest).toEqual({ name: "Switchboard", start_url: "/i?invite=" + encodeURIComponent(INVITE) });
  });

  // чьё: код
  it("без приглашения — страница и манифест как в файлах страницы", async () => {
    const s = stand(undefined, { env: { ASSETS } });
    expect(await (await s.http("/i")).text()).toContain('href="/manifest.webmanifest"');
    expect(await (await s.http("/manifest.webmanifest")).json()).toEqual({ name: "Switchboard", start_url: "/" });
  });
});

describe("вход: предел кадра", () => {
  // устав: «система ловит» — отказ словом; чьё: код
  it("кадр больше предела — 413 too_large, обработчик не вызван", async () => {
    const s = stand();
    const res = await s.http("/call", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + s.key("kyura1") }, body: JSON.stringify({ type: "prefs.set", id: "r1", name: "big", value: "x".repeat(MAX_FRAME) }) });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ ok: false, error: "too_large" });
    expect((await s.ask("prefs.get", {})).result).toEqual({ values: {} });
  });
});
