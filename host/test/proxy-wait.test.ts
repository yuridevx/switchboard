// Канал с посредником закрыт, пока сессия поднимается: подъём ждёт его, а не роняет её. И просьба, пришедшая раньше процесса, решает его исход.
// чьё: тикет pmx6r0757-w1141 и устав — «часть падает и перезапускается одна, остальные ждут и переподключаются»; пробы code-think, 23 дек. 2026.
import { afterEach, describe, expect, it } from "vitest";
import { READ_MS } from "@sb/protocol";
import type { Module } from "../src/core/contract.ts";
import { REDIAL_MS } from "../src/core/proxy.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand;
afterEach(() => st.stop());
const CS = "site@laptop", PULT = "pult~yuri@example.com";
const ask = (type: string, f: object = {}) => st.request(type, { to: CS, ...f }, PULT);
const tick = async () => { for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r)); };
/** Сессия стоит, и канал с посредником только что закрылся. */
async function cut() {
  st = await stand({ modules: [chat()] });
  const { s, proc } = await st.open("site"), n = st.sdk.queries.length;
  return { s, proc, risen: () => st.sdk.queries.length - n };
}
/** Посредник вернулся: канал открыт снова. */
const back = async () => { await tick(); await st.clock.due(REDIAL_MS); };
const lost = () => st.talk().filter((r) => r.kind === "mark" && r.what === "dropped").length;

describe("канал закрыт, пока сессия поднимается", () => {
  it("процесс умер: сессия ждёт посредника и встаёт, ждавшее сообщение дошло", async () => {
    const { s, proc, risen } = await cut();
    // процессу сообщение ещё не отдано: отданное и не взятое в ход уходит вместе с ним при любом сбое
    s.pause("rewind", true);
    expect((await ask("message", { text: "ЖДУ" })).ok).toBe(true);
    st.proxy.drop();
    proc.exit(137);
    await until(() => st.journal().some((l) => l.msg === "session_exited"), "выход");
    await back();
    await until(() => risen() === 1 && s.state !== "starting", "новый процесс");
    s.pause("rewind", false);
    await st.settle(CS);
    expect([s.state === "failed", lost(), JSON.stringify(st.proc(CS).inputs).includes("ЖДУ")]).toEqual([false, 0, true]);
  });

  it("перезапуск по просьбе: новый процесс встал, когда посредник вернулся", async () => {
    const { s, risen } = await cut();
    st.proxy.drop();
    expect((await ask("session.call", { method: "restart" })).ok).toBe(true);
    await until(() => s.state === "failed" || (s as unknown as { run?: { phase: string } }).run?.phase === "build", "прежний процесс снят");
    await back();
    await until(() => s.state === "failed" || (risen() === 1 && s.state === "idle"), "исход");
    expect(s.state).toBe("idle");
  });

  it("запуск остановленной: ответ пришёл с готовым процессом", async () => {
    const { s } = await cut();
    await ask("session.stop");
    st.proxy.drop();
    const asked = ask("session.start");
    await back();
    expect([(await asked).ok, s.state]).toEqual([true, "idle"]);
  });

  it("посредника нет дольше предела: просившему — отказ no_proxy, сессия не в сбое и встаёт сама, когда он вернулся", async () => {
    const { s, risen } = await cut();
    await ask("session.stop");
    st.proxy.up = false;
    st.proxy.drop();
    const asked = ask("session.start");
    await tick();
    st.clock.advance(READ_MS);
    expect(await asked).toMatchObject({ ok: false, error: "no_proxy" });
    expect((await ask("message", { text: "ЖДУ" })).ok).toBe(true);
    expect([s.state, risen()]).toEqual(["starting", 0]);
    st.proxy.up = true;
    await until(() => risen() === 1 || (st.clock.advance(REDIAL_MS), false), "новый процесс");
    await until(() => s.state === "idle" || s.state === "busy", "готов");
    await st.settle(CS);
    expect([lost(), JSON.stringify(st.proc(CS).inputs).includes("ЖДУ")]).toEqual([0, true]);
  });

  it("остановили, пока сессия ждёт посредника: он вернулся — процесса нет", async () => {
    const { s, risen } = await cut();
    await ask("session.stop");
    st.proxy.drop();
    const asked = ask("session.start");
    await tick();
    expect((await ask("session.stop")).ok).toBe(true);
    await back();
    await asked;
    await tick();
    expect([s.state, risen()]).toEqual(["stopped", 0]);
  });
});

describe("Host поднимается, а просьба пришла раньше процесса", () => {
  async function rising() {
    const old = await stand();
    await old.open("site");
    await old.kernel.shutdown("подмена");
    let go!: () => void, asked = false;
    const held = new Promise<void>((r) => (go = r));
    const slow: Module = { name: "slow", compose: async () => ((asked = true), await held, {}) };
    st = await stand({ home: old.home, holders: old.holders, modules: [slow], start: false });
    const started = st.kernel.start();
    await until(() => asked && st.link.state === "open", "части собираются, связь есть");
    return async (type: string) => {
      const r = ask(type);
      await tick();
      go();
      expect((await r).ok).toBe(true);
      await started;
      await tick();
    };
  }

  it("остановить: сессия остановлена, процесса нет", async () => {
    await (await rising())("session.stop");
    const s = st.kernel.sessions.get(CS)!;
    expect([s.state, s.rec.stopped, !!st.proc(CS)?.alive]).toEqual(["stopped", true, false]);
  });

  it("убрать: сессии нет, и процесса без хозяина не осталось", async () => {
    await (await rising())("session.remove");
    expect([st.kernel.sessions.has(CS), st.kernel.holders.records()]).toEqual([false, []]);
  });
});
