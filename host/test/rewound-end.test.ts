// Место, которым память разговора кончается после отката, едет вместе с ней; вид разговора у запуска один.
// чьё: тикет pmx6r0757-w1155, пробы code-think; факт — коробка 23 дек. 2026, настоящий Claude Code: до первого ответа после отката файл разговора хранит
// и откаченное, и копия без места обрезки показала модели команду, которой в разговоре уже нет.
import { createServer, type Server } from "node:http";
import { gzipSync } from "node:zlib";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HostApi, Module } from "../src/core/contract.ts";
import type { Session } from "../src/core/session.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { sha256 } from "../src/modules/files/contract.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as points } from "../src/modules/points/points.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
const servers: Server[] = [];
afterEach(async () => { await st?.stop(); st = undefined; for (const x of servers.splice(0)) (x.closeAllConnections(), x.close()); });
const CS = "site@laptop", PULT = "pult~yuri@example.com", FABLE = "claude-fable-5-2", NEON = "gemini-4-neon-high";
const CLAUDE = { key: "claude", model: FABLE }, GEMINI = { key: "gemini", model: NEON };
async function fleet(modules: Module[] = []) {
  st = await stand({ home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model(), ...modules], start: false });
  st.services.handlers["keys.list"] = () => ({ keys: [{ name: "a@example.com", protocol: "claude", at: 1, tail: "tail" }, { name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" }] });
  st.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "gemini" ? [{ id: NEON, window: 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }] });
  await st.kernel.start();
  return st;
}
const update = (patch: Record<string, unknown>) => st!.request("session.update", { to: CS, patch }, PULT);
const answer = (uuid: string, text: string) => ({ type: "assistant", uuid, user_message_uuids: st!.proc(CS).inputs.map((i) => i.uuid), message: { id: `msg_${uuid}`, model: FABLE, content: [{ type: "text", text }] } });
const told = async (text: string) => { const r = await st!.request("message", { to: CS, text }, PULT); expect(r.ok).toBe(true); await st!.settle(CS); return (r.result as { uuid: string }).uuid; };
const options = () => st!.sdk.last(CS)!.options as any;

describe("память кончается местом отката, и место едет с ней", () => {
  /** Сессия из двух ходов, откаченная ко второму: память харнеса кончается ответом a1, а файл ещё хранит ушедшее. */
  async function rewound() {
    await fleet([points()]);
    st!.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: [], cut: false });
    const { s } = await st!.open("site", CLAUDE);
    const ids: string[] = [];
    for (const [i, w] of ["раз", "два"].entries()) { ids.push(await told(w)); await st!.turn(CS, [answer(`a${i + 1}`, "ок")]); }
    const said = ids.flatMap((id, i) => [{ type: "user", uuid: id, message: { role: "user", content: "x" } }, { type: "assistant", uuid: `a${i + 1}`, message: { role: "assistant", content: [{ type: "text", text: "ок" }] } }]);
    (st!.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionMessages" ? said : {}) });
    expect((await st!.request("session.rewind", { to: CS, upto: ids[1] }, PULT)).ok).toBe(true);
    expect([s.rec.upto, options().resumeSessionAt]).toEqual(["a1", "a1"]);
    return s;
  }

  /** Точка сессии в архиве: её память и строки; upto — место, которым кончалась память в час точки. */
  async function pointed(s: Session, upto?: string) {
    const { upto: _now, ...rec } = s.rec, sid = rec.sessionId;
    const text = JSON.stringify({ session: { ...rec, ...(upto ? { upto } : {}) }, section: {}, input: [] }), mem = "{}\n";
    const bodies = new Map([[`/${sha256(Buffer.from(text))}`, text], [`/${sha256(Buffer.from(mem))}`, mem]]);
    const srv = createServer((q, r) => void r.writeHead(200).end(q.method === "GET" ? gzipSync(Buffer.from(bodies.get(q.url!) ?? "")) : "{}"));
    servers.push(srv);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const file = (path: string, body: string) => ({ path, size: Buffer.byteLength(body), blocks: [{ hash: sha256(Buffer.from(body)), url: `http://127.0.0.1:${(srv.address() as { port: number }).port}/${sha256(Buffer.from(body))}` }] });
    const spec = { name: "site", cwd: st!.dir, ...CLAUDE };
    st!.services.handlers["points.get"] = () => ({ session: { sid, machine: "laptop", callsign: CS, cwd: st!.dir, points: 2, last: 1, spec }, point: { point: "p1", at: 1, talk: s.rec.talk!, seq: 3 }, files: [file(`${sid}.jsonl`, mem), file("session.json", text)] });
  }

  it("копия: откаченного в ней нет", async () => {
    const s = await rewound();
    expect((await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    expect(st!.sdk.last("copy@laptop")!.options).toMatchObject({ resume: s.rec.sessionId, forkSession: true, resumeSessionAt: "a1" });
  });

  it("ушла на другую модель и вернулась: прежняя память — до места отката", async () => {
    const s = await rewound();
    expect((await update(GEMINI)).ok).toBe(true);
    await until(() => !!st!.agy(CS) && s.state === "idle", "Gemini");
    expect((await update(CLAUDE)).ok).toBe(true);
    await until(() => st!.sdk.queries.length === 3 && s.state === "idle", "снова Claude");
    expect(options()).toMatchObject({ resume: s.rec.sessionId, resumeSessionAt: "a1" });
  });

  it("убранную подняли из точки, снятой сразу после отката: место — то же", async () => {
    const s = await rewound();
    await pointed(s, "a1");
    expect((await st!.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    const r = await st!.request("session.open", { to: "@laptop", spec: { name: "back" }, source: { session: CS } }, PULT);
    expect(r).toMatchObject({ ok: true });
    expect(st!.sdk.last("back@laptop")!.options).toMatchObject({ resumeSessionAt: "a1" });
  });

  it("вернули к точке, снятой до отката: место отката к её памяти не относится", async () => {
    const s = await rewound();
    await pointed(s);
    expect((await st!.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    const r = await st!.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, point: "p1" } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { callsign: CS } });
    expect(options().resumeSessionAt).toBeUndefined();
  });

  it("вернули к точке, снятой сразу после отката: место — её", async () => {
    const s = await rewound();
    await pointed(s, "a1");
    await told("три");
    await st!.turn(CS, [answer("a3", "ок")]);
    expect(s.rec.upto).toBeUndefined();
    expect((await st!.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect((await st!.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, point: "p1" } }, PULT)).ok).toBe(true);
    expect(options().resumeSessionAt).toBe("a1");
  });
});

describe("вид разговора у запуска один", () => {
  it("вид ждал первого сообщения, а сессию вернули к точке: память точки полна, вида к ней нет", async () => {
    let host!: HostApi;
    await fleet([{ name: "asker", start: (h) => void (host = h) }]);
    const { s } = await st!.open("site", CLAUDE);
    await told("Слово: ГРАНАТ");
    await st!.turn(CS, [answer("a1", "Запомнила")]);
    s.edit(() => (s.rec.view = { after: 0 }));
    await s.restart(PULT);
    expect(s.rec.view).toEqual({ after: 0 });
    await s.stop({ why: "stop", by: PULT });
    await host.session(CS)!.start({ id: "11111111-1111-4111-8111-111111111111" });
    await told("Дальше");
    expect(JSON.stringify(st!.proc(CS).inputs)).not.toContain("ГРАНАТ");
  });

  it("новый харнес не встал: прежняя модель прошлого вторым разом не получает", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await told("Слово: ГРАНАТ");
    await st!.turn(CS, [answer("a1", "Запомнила")]);
    st!.holders.agyFailNew = "квота исчерпана";
    expect((await update(GEMINI)).ok).toBe(false);
    await until(() => s.state === "idle", "прежний харнес");
    await told("Дальше");
    expect(JSON.stringify(st!.proc(CS).inputs)).not.toContain("ГРАНАТ");
  });
});
