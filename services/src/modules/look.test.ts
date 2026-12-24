// Глаза сессии: что получает браузер и что ему отвечают. Сам браузер — подделка с договором puppeteer; настоящий снимок — живая проверка карты.
import { contract, type Frame, type SessionRow } from "@sb/protocol";
import { beforeEach, expect, it, vi } from "vitest";
import { stand } from "../../test/stand.ts";

type Paused = { requestId: string; request: { postDataEntries: { bytes: string }[] } };
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))), text = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
/** Чего просит страница и что ей ответили; before — скрипт до её первого, url — что открыто. */
let asks: Frame[], got: Record<string, any>, seen: { url?: string; before: string; closed: number; pressed: string[] }, found: boolean;
vi.mock("@cloudflare/puppeteer", () => ({
  launch: async () => ({
    newPage: async () => {
      let paused!: (e: Paused) => void;
      const waits = new Map<string, () => void>();
      return {
        createCDPSession: async () => ({ on: (_: string, fn: typeof paused) => (paused = fn), send: async (m: string, a: any) => { if (m === "Fetch.fulfillRequest") (got[a.requestId] = JSON.parse(text(a.body)), waits.get(a.requestId)!()); } }),
        setViewport: async () => {}, emulateMediaFeatures: async () => {}, evaluateOnNewDocument: async (s: string) => void (seen.before = s),
        goto: async (url: string) => { seen.url = url; await Promise.all(asks.map((f) => new Promise<void>((done) => { waits.set(f.type, done); paused({ requestId: f.type, request: { postDataEntries: [{ bytes: b64(JSON.stringify(f)) }] } }); }))); },
        evaluate: async () => 3, frames: () => [{ evaluateHandle: async () => ({ asElement: () => (found ? { click: async () => void seen.pressed.push("мышью"), tap: async () => void seen.pressed.push("пальцем") } : null) }) }],
        screenshot: async () => new Uint8Array([137, 80, 78, 71]),
      };
    },
    close: async () => void seen.closed++,
  }),
}));
beforeEach(() => { asks = []; got = {}; found = true; seen = { before: "", closed: 0, pressed: [] }; });

const row = (callsign: string, project?: string) => ({ callsign, state: "idle", since: 1, spec: { name: callsign.split("@")[0], cwd: "~", ...(project ? { project } : {}) } }) as unknown as SessionRow;
const yard = (env: object = { BROWSER: {} }) => {
  const s = stand(undefined, { env });
  s.state.projects = [{ id: "arena", name: "Арена", members: ["~yuri@example.com"] }, { id: "olegs", name: "Чужой", members: ["~oleg@example.com"] }] as never;
  s.state.sessions = [row("site@laptop", "arena"), row("his@oleg-mac", "olegs")];
  return s;
};
const roster = () => JSON.parse(JSON.parse(/"pong" : (".*")/.exec(seen.before)![1]!)) as { machines: { name: string }[]; sessions: { callsign: string }[] };

// чьё: слово владельца 24 дек. (w1480) — дать сессии глаза; границы: только чтение, только свой проект, пропуска она не видит
it("картинка страницы своего проекта: путь — внутри него; пропуска в браузере нет; экранов — сколько насчитала страница", async () => {
  const s = yard();
  for (const [path, url] of [[undefined, "/#/workshop/arena"], ["?at=system/a", "/#/workshop/arena?at=system/a"], ["deeds", "/#/workshop/arena/deeds"], ["docs/page/x", "/#/docs/arena/page/x"]] as const) {
    const r = await s.ask("page.look", { project: "arena", ...(path ? { path } : {}) });
    expect([r.ok, r.result, new URL(seen.url!).href.slice(new URL(seen.url!).origin.length)]).toEqual([true, { files: [{ name: "page.png", base64: "iVBORw==" }], screens: 3 }, url]);
  }
  expect([seen.before.includes("s".repeat(20)), seen.before.includes(`${s.fleet}:look0000:`)]).toEqual([false, true]);
  await vi.waitFor(() => expect(seen.closed).toBe(4));
});
it("страница читает с правами просящего, а писать не может ничего; свой вид человека ей не отдают", async () => {
  const s = yard();
  asks = [{ type: "board.do", id: "1", do: "post", project: "arena", board: "x", title: "нет" }, { type: "whoami", id: "2" }, { type: "prefs.get", id: "3" }, { type: "session.stop", id: "4", to: "site@laptop" }];
  expect((await s.ask("page.look", { project: "arena" })).ok).toBe(true);
  expect(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.ok ? "ок" : v.error]))).toEqual({ "board.do": "forbidden", whoami: "ок", "prefs.get": "ок", "session.stop": "forbidden" });
  expect([got["prefs.get"].result, s.seen.delivered, s.seen.fleetCalls.map((c) => c.frame.type)]).toEqual([{ values: {} }, [], ["whoami"]]);
});
it("картина — та, до которой человек достаёт; чужой проект — отказ, и браузер не поднят", async () => {
  const s = yard();
  await s.ask("page.look", { project: "olegs" }, "koleg1");
  expect([roster().machines.map((m) => m.name), roster().sessions.map((x) => x.callsign)]).toEqual([["oleg-mac"], ["his@oleg-mac"]]);
  seen.url = undefined;
  expect([(await s.ask("page.look", { project: "arena" }, "koleg1")).error, seen.url]).toEqual(["forbidden", undefined]);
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
  expect([(await s.ask("page.look", { project: "olegs" }, "klaptop", "site@laptop")).error, (await s.ask("page.look", {}, "klaptop", "site@laptop")).error]).toEqual(["forbidden", undefined]);
  expect((await yard({}).ask("page.look", { project: "arena" })).error).toBe("no_browser");
  expect(contract.request("page.look")!.reads).toBe(true);
});
