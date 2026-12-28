// Правка сессии, которая ещё поднимается, и отказ модели в правке нескольких ключей. Стенд — настоящее ядро и модули «модель», чат и непрерывный
// режим, поддельные SDK, agy и посредник.
// чьё: факт — разбор ядра 23 дек. 2026 (pmx6r0757-w1154): модель, названная за секунды подъёма, стояла в документе, а процесс работал на прежней.
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { REDIAL_MS } from "../src/core/proxy.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as persist } from "../src/modules/persist/persist.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand;
afterEach(() => st.stop());

const CS = "site@laptop", PULT = "pult~yuri@example.com", FABLE = "claude-fable-5-2", OPUS = "claude-opus-4-8", NEON = "gemini-4-neon-high";
const CLAUDE = { key: "claude", model: FABLE };
async function open(doc: Record<string, unknown>) {
  st = await stand({ home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model(), persist()], start: false });
  st.services.handlers["keys.list"] = () => ({ keys: [{ name: "a@example.com", protocol: "claude", at: 1, tail: "tail" }, { name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" }] });
  st.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "gemini" ? [{ id: NEON, window: 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }, { id: OPUS, window: 1_000_000 }] });
  await st.kernel.start();
  return (await st.open("site", doc)).s;
}
const ask = (type: string, fields: object = {}) => st.request(type, { to: CS, ...fields }, PULT);
const update = (patch: object) => ask("session.update", { patch });
/** Чем живёт процесс: с каким значением поднят либо на какое переключён командой. */
const runs = (option: string, command: string): string => {
  const q = st.sdk.last(CS)!;
  return [(q.options as Record<string, unknown>)[option], ...q.calls.filter((c) => c.name === command).map((c) => c.args[0])].at(-1) as string;
};
/** Сессия поднимается заново: части запуска собраны, а посредник снимка не подтверждает — процесса ещё нет. go — подтвердил. */
async function rising() {
  const s = await open(CLAUDE), had = st.sdk.queries.length;
  await ask("session.stop");
  let go!: () => void, asked = false;
  const held = new Promise<void>((r) => (go = r));
  st.proxy.handlers["proxy.sessions"] = async (f: any) => {
    if (f.sessions.length) (asked = true), await held;
    return { seats: f.sessions.map((x: any) => ({ serial: x.serial })) };
  };
  // не запросом: начатый запрос держал бы остановку Host сам
  const started = s.start(PULT).catch(() => {});
  await until(() => asked, "снимок у посредника");
  expect([s.state, st.sdk.queries.length]).toEqual(["starting", had]);
  return { s, go, started };
}

it("модель назвали, пока процесс молчит на готовности: он работает на ней", async () => {
  const s = await open(CLAUDE);
  await ask("session.stop");
  st.holders.failInitNext = 1;
  const started = ask("session.start");
  await until(() => st.proc(CS)?.failInit && st.proc(CS).initializes === 1 && s.state === "starting", "поднимается");
  const asked = update({ model: OPUS });
  st.proc(CS).init();
  await started;
  expect(await asked).toMatchObject({ ok: true, result: { now: ["model"], later: [] } });
  expect([s.rec.spec.model, runs("model", "setModel").replace("[1m]", "")]).toEqual([OPUS, OPUS]);
});

it("режим назвали, пока процесса ещё нет: он работает в этом режиме", async () => {
  const { s, go, started } = await rising(), asked = update({ mode: "ask" });
  go();
  await started;
  expect(await asked).toMatchObject({ ok: true });
  expect([s.rec.spec.mode, runs("permissionMode", "setPermissionMode"), s.row().later]).toEqual(["ask", "default", undefined]);
});

it("имя подъёма не ждёт", async () => {
  const { s, go, started } = await rising();
  expect(await update({ title: "Новое имя" })).toMatchObject({ ok: true });
  expect([s.state, s.rec.spec.title]).toEqual(["starting", "Новое имя"]);
  go();
  await started;
});

it("подъём затянулся дольше предела: отказ словом, документ прежний", async () => {
  const { s, go, started } = await rising(), asked = update({ model: OPUS });
  await st.clock.due(90_000);
  expect(await asked).toMatchObject({ ok: false, error: "timeout" });
  expect(s.rec.spec.model).toBe(FABLE);
  go();
  // молчавшего посредника Host за тот же срок бросил: подъём идёт дальше на новом канале
  st.clock.advance(REDIAL_MS);
  await started;
  expect(s.state).toBe("idle");
});

it("Host останавливается, пока правка ждёт подъёма: отказ, и остановку она не держит", async () => {
  await rising();
  const asked = update({ model: OPUS }), down = st.kernel.shutdown("подмена");
  expect(await asked).toMatchObject({ ok: false, error: "shutting_down" });
  await down;
});

it("Antigravity: режим вернули к тому, с которым процесс поднят, — ждать нечего", async () => {
  const s = await open({ key: "gemini", model: NEON, mode: "all" });
  expect(await update({ mode: "ask" })).toMatchObject({ ok: true, result: { later: ["mode"] } });
  expect(await update({ mode: "all" })).toMatchObject({ ok: true, result: { later: [] } });
  expect(s.row().later).toBeUndefined();
});

it("одной правкой назвали модель и сняли непрерывный режим, модель отказала: режим идёт, как шёл", async () => {
  const s = await open(CLAUDE), till = st.clock.now() + 3_600_000;
  expect((await update({ persist: till })).ok).toBe(true);
  const was = JSON.stringify(st.stored("host-persist").sessions);
  (st.sdk.last(CS)! as { setModel?: unknown }).setModel = async () => { throw new Error("модель недоступна"); };
  expect(await update({ model: OPUS, persist: null })).toMatchObject({ ok: false, error: "model_refused" });
  expect([s.rec.spec.persist, JSON.stringify(st.stored("host-persist").sessions)]).toEqual([till, was]);
});
