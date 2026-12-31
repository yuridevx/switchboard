// Глаза сессии: что получает браузер и что ему отвечают. Сам браузер — подделка с договором puppeteer; настоящий снимок — живая проверка карты.
import { contract, type Frame, ok, type SessionRow } from "@sb/protocol";
import { beforeEach, expect, it, vi } from "vitest";
import { stand } from "../../test/stand.ts";

/** Чего просят страница и рамка в ней и что им ответили; before — скрипт до первого своего, url — что открыто, leads — куда увело нажатие; stuck — браузер не поднимается. */
let asks: Frame[], /** чтение, которого снимок не дождётся */ slow: Frame | undefined, framed: Frame[], after: { url: string; method: string }[], got: Record<string, any>, seen: { url: string; home: string; before: string; closed: number; view: object; pressed: string[]; past: string[] }, found: boolean, leads: string | undefined, stuck: boolean, /** рамка листается сама; mute — молчит */ turns: boolean | "mute";
vi.mock("@cloudflare/puppeteer", () => ({
  launch: async () => {
    if (stuck) { seen.url = "поднимается"; await new Promise(() => {}); }
    return {
      newPage: async () => {
        const main = { url: () => seen.url, evaluateHandle: async () => ({ asElement: () => null }) }, never = () => new Promise<never>(() => {}), card = { evaluate: never, evaluateHandle: never }, inner = { evaluate: async (code: string) => turns && (seen.pressed.push(code), turns === "mute" ? never() : 4), evaluateHandle: async () => ({ asElement: () => (found ? { click: async () => go("мышью"), tap: async () => go("пальцем") } : null) }) };
        let on!: (r: object) => void, at = "";
        const go = async (how: string) => {
          seen.pressed.push(how);
          // переход внутри страницы запроса не шлёт; наружу — шлёт, и оборванный кончается страницей отказа браузера
          if (leads && new URL(leads, seen.url).origin !== new URL(seen.url).origin) { await send(leads, "GET", main, undefined, true); seen.url = seen.past.at(-1) === "GET оборван" ? "chrome-error://chromewebdata/" : leads; for (const f of asks) await send(new URL("/call", at).href, "POST", main, f); return; }
          if (leads) seen.url = new URL(leads, seen.url).href;
          for (const r of after) await send(r.url, r.method, inner); };
        const send = (url: string, method: string, frame: object, f?: Frame, nav = false) => new Promise<void>((done) => {
          const end = (x: any) => async (a?: any) => { if (f) got[f.type] = a ? JSON.parse(a.body) : x; else seen.past.push(`${method} ${x}`); done(); };
          on({ url: () => url, method: () => method, frame: () => frame, isNavigationRequest: () => nav, fetchPostData: async () => JSON.stringify(f), respond: end("ответ"), continue: end("ушёл"), abort: end("оборван") });
        });
        return {
          setRequestInterception: async () => {}, on: (_: string, fn: typeof on) => (on = fn), mainFrame: () => main, frames: () => [main, card, inner, card], $$: async (css: string) => (css === "iframe[name]" ? [inner] : [card, inner, card]).map((f) => ({ contentFrame: async () => f })), url: () => seen.url,
          setViewport: async (v: object) => void (seen.view = v), emulateMediaFeatures: async () => {}, evaluateOnNewDocument: async (s: string) => void (seen.before = s), waitForNetworkIdle: async () => {},
          goto: async (url: string) => { seen.url = seen.home = at = url; const api = new URL("/call", url).href; for (const f of asks) await send(api, "POST", main, f); if (slow) void send(api, "POST", main, slow); for (const f of framed) await send(api, "POST", inner, f); },
          evaluate: async () => 3, createCDPSession: async () => ({ send: async (_: string, o: object) => (Object.assign(seen.view, o), { data: "iVBORw==" }) }),
        };
      },
      close: async () => void seen.closed++,
    };
  },
}));
beforeEach(() => { slow = undefined; asks = []; framed = []; after = []; got = {}; found = true; leads = undefined; stuck = turns = false; seen = { url: "", home: "", before: "", closed: 0, view: {}, pressed: [], past: [] }; });

const row = (callsign: string, project?: string) => ({ callsign, state: "idle", since: 1, spec: { name: callsign.split("@")[0], cwd: "~", ...(project ? { project } : {}) } }) as unknown as SessionRow;
const yard = (env: object = { BROWSER: {} }) => {
  const s = stand(undefined, { env });
  s.state.projects = [{ id: "arena", name: "Арена", members: ["~yuri@example.com"] }, { id: "olegs", name: "Чужой", members: ["~oleg@example.com"] }] as never;
  s.state.sessions = [row("site@laptop", "arena"), row("his@oleg-mac", "olegs"), row("free@laptop")];
  s.state.fleetAnswer = (f, who) => ok(f.id!, f.type === "fleet.list" ? { machines: [{ name: who!.person }], sessions: [], people: [] } : {});
  return s;
};
const roster = () => JSON.parse(JSON.parse(/"pong" : (".*")/.exec(seen.before)![1]!)) as { machines: { name: string }[]; sessions: { callsign: string }[] };

// чьё: слово владельца 24 дек. (w1480) — дать сессии глаза; границы: только чтение, только свой проект, пропуска она не видит
it("картинка страницы своего проекта: путь — внутри него; пропуска в браузере нет; экранов — сколько насчитала страница", async () => {
  const s = yard();
  for (const [path, url] of [[undefined, "/#/workshop/arena"], ["?at=system/a", "/#/workshop/arena?at=system/a"], ["deeds", "/#/workshop/arena/deeds"], ["docs/page/x", "/#/docs/arena/page/x"]] as const) {
    const r = await s.ask("page.look", { project: "arena", ...(path ? { path } : {}) });
    expect([r.ok, r.result, new URL(seen.url).href.slice(new URL(seen.url).origin.length)]).toEqual([true, { files: [{ name: "page.png", base64: "iVBORw==" }], screens: 3 }, url]);
  }
  expect([seen.before.includes("s".repeat(20)), seen.before.includes(`${s.fleet}:look0000:`)]).toEqual([false, true]);
  await vi.waitFor(() => expect(seen.closed).toBe(4));
});
it("страница читает с правами просящего, а писать не может ничего; свой вид человека ей не отдают", async () => {
  const s = yard();
  asks = [{ type: "board.do", id: "1", do: "post", project: "arena", board: "x", title: "нет" }, { type: "whoami", id: "2" }, { type: "prefs.get", id: "3" }, { type: "session.stop", id: "4", to: "site@laptop" }, { type: "session.watch", id: "5", to: "site@laptop" }];
  expect((await s.ask("page.look", { project: "arena" })).ok).toBe(true);
  expect(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.ok ? "ок" : v.error]))).toEqual({ "board.do": "forbidden", whoami: "ок", "prefs.get": "ок", "session.stop": "forbidden", "session.watch": "ок" });
  expect([got["prefs.get"].result, s.seen.delivered, s.seen.fleetCalls.map((c) => c.frame.type)]).toEqual([{ values: {} }, [], ["fleet.list", "whoami"]]);
  expect(contract.request("session.watch")!.reads).toBeUndefined();
});
// чьё: факт 31 дек. (w1670) — карта ждала записи памяти дольше снимка, и пустой лист сошёл за настоящий
it("чтение, которого страница не дождалась, ответ называет; отвеченного в нём нет", async () => {
  const s = yard(), was = s.state.fleetAnswer!;
  asks = [{ type: "prefs.get", id: "1" }];
  slow = { type: "whoami", id: "2" };
  s.state.fleetAnswer = (f, who) => (f.type === "whoami" ? (new Promise(() => {}) as never) : was(f, who));
  expect((await s.ask("page.look", { project: "arena" })).result).toMatchObject({ screens: 3, unread: ["whoami"] });
});
// чьё: код — сессии доски идут одним списком, а страница и на её снимке рисует сами доски
it("доски на снимке сессии — досками, а не её коротким списком", async () => {
  const s = yard();
  asks = [{ type: "board.get", id: "1", project: "arena" }];
  expect((await s.ask("page.look", {}, "klaptop", "site@laptop")).ok).toBe(true);
  expect(got["board.get"].result).toMatchObject({ boards: [{ name: "human", tickets: [] }] });
});
it("картина — та, что объект флота отдал просящему; чужой проект — отказ, и браузер не поднят", async () => {
  const s = yard();
  await s.ask("page.look", { project: "olegs" }, "koleg1");
  expect([roster().machines, s.seen.fleetCalls[0]]).toMatchObject([[{ name: "~oleg@example.com" }], { who: { person: "~oleg@example.com" }, frame: { type: "fleet.list", full: true } }]);
  seen.url = "";
  expect([(await s.ask("page.look", { project: "arena" }, "koleg1")).error, seen.url]).toEqual(["forbidden", ""]);
});
// чьё: проход архитектора 24 дек. — в рамке стоит страница записи, у неё свой код
it("рамке в странице не отвечают и картины в ней нет; после нажатия мимо служб не уходит ничего, кроме чтений", async () => {
  const s = yard();
  framed = [{ type: "whoami", id: "1" }];
  after = [{ url: "https://site.example/_sb/db", method: "POST" }, { url: "https://site.example/page.html", method: "GET" }];
  expect((await s.ask("page.look", { project: "arena", press: "Склад" })).ok).toBe(true);
  expect([got.whoami.error, seen.past, seen.before.startsWith("if (window === top && ")]).toEqual(["forbidden", ["POST оборван", "GET ушёл"], true]);
});
it("нажатие увело со страниц проекта — отказ вместо снимка; внутри проекта — снимок", async () => {
  const s = yard(), at = async (to: string) => { leads = to; return (await s.ask("page.look", { project: "arena", press: "Склад" })).error; };
  expect([await at("/#/work/his@oleg-mac"), await at("/#/workshop/arena2"), await at("/#/fleet"), await at("/#/docs/arena/page/x"), await at("/#/workshop/arena?at=a")]).toEqual(["forbidden", "forbidden", "forbidden", undefined, undefined]);
});
// чьё: совет prod90, 24 дек. (w1487) — ссылка с target=_top открывала чужой сайт, и он получал картину раньше отказа
it("нажатие ведёт на чужой сайт — переход оборван до загрузки, картины и ответов служб он не получает, снимка нет", async () => {
  const s = yard();
  asks = [{ type: "whoami", id: "1" }];
  leads = "https://evil.example/";
  const r = await s.ask("page.look", { project: "arena", press: "Склад" });
  expect([r.error, seen.past, got.whoami.error]).toEqual(["forbidden", ["GET оборван"], "forbidden"]);
  /** Что получит документ с таким адресом: картину — только сама страница. */
  const given = (origin: string, framed = false) => { const w: Record<string, unknown> = {}; new Function("window", "top", "location", "localStorage", "EventTarget", seen.before)(w, framed ? {} : w, { origin }, { setItem: () => {} }, class {}); return !!w.WebSocket; };
  const { origin } = new URL(seen.home);
  expect([given(origin), given(origin, true), given("https://evil.example")]).toEqual([true, false, false]);
});
it("запросы к службе машины и снимок в снимке со страницы не идут, хотя и читают", async () => {
  const s = yard();
  asks = [{ type: "shell.wait", id: "1", to: "@laptop", run: "r1" }, { type: "page.look", id: "2" }];
  expect((await s.ask("page.look", { project: "arena" })).ok).toBe(true);
  expect([got["shell.wait"].error, got["page.look"].error]).toEqual(["forbidden", "forbidden"]);
});
it("браузер не поднялся за минуту — отказ, а не вечное ожидание", async () => {
  stuck = true;
  const s = yard();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const r = s.ask("page.look", { project: "arena" });
    await vi.waitFor(() => expect(seen.url).toBe("поднимается"), { interval: 1 });
    // минута на снимок и десять секунд на закрытие
    await vi.advanceTimersByTimeAsync(70_000);
    expect(await r).toMatchObject({ ok: false, error: "timeout" });
  } finally { vi.useRealTimers(); }
});
// чьё: пробы на дев-флоте 24 и 25 дек. — при удвоенной плотности лист карты стоял на снимке вполовину места, а при съёмке за краем окна терял свой экран
it("телефон снят вдвое крупнее, а плотность экрана и размер рамок не тронуты: лист стоит в полный рост и там, где его поставили", async () => {
  await yard().ask("page.look", { project: "arena", phone: true });
  expect(seen.view).toEqual({ width: 390, height: 844, isMobile: true, hasTouch: true, format: "png", clip: { x: 0, y: 0, width: 390, height: 844, scale: 2 } });
});
// чьё: проба poe2-act на рабочем флоте 24 дек. — на телефоне лист карты возят, и до правого края и низа снимок не доставал
it("рамка, которую возят, листается сама и называет, сколько в ней экранов", async () => {
  turns = true;
  expect([(await yard().ask("page.look", { project: "arena", phone: true, screen: 3 })).result, seen.pressed]).toMatchObject([{ screens: 4 }, ["window.sb?.turn?.(3)"]]);
});
// чьё: совет о 94-м поезде, 25 дек. — 64 карточки «Документов» на телефоне отказывали через минуту
it("спящую карточку ни о чём не спрашивают, а лист, который молчит, снят как стоит", async () => {
  turns = "mute";
  const s = yard();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const r = s.ask("page.look", { project: "arena", press: "Склад" });
    await vi.waitFor(() => expect(seen.pressed).toHaveLength(1), { interval: 1 });
    await vi.advanceTimersByTimeAsync(15_000);
    expect([(await r).result, seen.pressed[1]]).toMatchObject([{ screens: 3 }, "мышью"]);
  } finally { vi.useRealTimers(); }
});
it("нажимает мышью, на телефоне — пальцем", async () => {
  const s = yard();
  for (const phone of [false, true]) expect((await s.ask("page.look", { project: "arena", press: "Склад", phone })).ok).toBe(true);
  expect(seen.pressed).toEqual(["мышью", "пальцем"]);
});
it("нажать негде — отказ называет слова; «..» в пути и флот без браузера — отказ", async () => {
  found = false;
  const s = yard();
  expect(await s.ask("page.look", { project: "arena", press: "Склад" })).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("«Склад»") });
  await vi.waitFor(() => expect(seen.closed).toBe(1));
  expect((await s.ask("page.look", { project: "arena", path: "../olegs" })).error).toBe("bad_input");
  // сессия — только в своём, даже когда человек участник и другого
  expect([(await s.ask("page.look", { project: "olegs" }, "klaptop", "site@laptop")).error, (await s.ask("page.look", {}, "klaptop", "site@laptop")).error, (await s.ask("page.look", { project: "arena" }, "klaptop", "free@laptop")).error]).toEqual(["forbidden", undefined, "forbidden"]);
  expect((await yard({}).ask("page.look", { project: "arena" })).error).toBe("no_browser");
  expect(contract.request("page.look")!.reads).toBe(true);
});
