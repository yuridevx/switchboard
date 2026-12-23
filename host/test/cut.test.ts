// Кто прервал ход. Программа модели всякое прерывание называет словом человека — «пользователь велел остановиться и ждать»; прервал сообщением
// сосед — сессия узнаёт это из самого сообщения. Остановку человеком эти слова не ослабляют.
// чьё: факт — 23 дек. 2026 срочное сообщение соседа прервало ход code-tests, и она ждала человека 70 минут; условие code-chief — «остановку
// человеком не ослаблять: различать по источнику, а не по догадке».
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { stand, until, type Stand } from "../stand/index.ts";

const PULT = "pult~yuri@example.com", CS = "site@laptop", NEAR = "near@laptop";
const NOTE = "человек тебя не останавливал";
let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const HARNESS = {
  claude: {
    doc: {},
    begin: async (s: Stand) => { const p = s.proc(CS); p.busy = true; p.send({ type: "system", subtype: "session_state_changed", state: "running" }); await until(() => s.kernel.sessions.get(CS)!.state === "busy", "ход идёт"); },
    /** Что получила программа, по порядку. */
    heard: (s: Stand) => s.proc(CS).inputs.map((x: any) => (typeof x.message.content === "string" ? x.message.content : JSON.stringify(x.message.content))),
    skip: 0,
  },
  agy: {
    doc: { key: "gemini", model: "gemini-4-neon-low" },
    begin: async (s: Stand) => { await s.request("message", { to: CS, text: "долгое дело" }, PULT); await until(() => s.agy(CS).busy, "ход идёт"); s.agy(CS).say("начинаю"); },
    heard: (s: Stand) => s.agy(CS).prompts.map((p) => p.prompt.map((b) => b.text ?? "").join("\n")),
    skip: 1,
  },
  codex: {
    doc: { key: "chatgpt", model: "gpt-6-luna" },
    begin: async (s: Stand) => { await s.request("message", { to: CS, text: "долгое дело" }, PULT); await until(() => s.codex(CS).busy, "ход идёт"); s.codex(CS).say("начинаю"); },
    heard: (s: Stand) => s.codex(CS).turns.map((t) => t.input.map((b) => b.text ?? "").join("\n")),
    skip: 1,
  },
} as const;

describe.each(["claude", "agy", "codex"] as const)("кто прервал ход · %s", (h) => {
  const H = HARNESS[h];
  /** Сессия посреди хода. */
  const busy = async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site", H.doc);
    await H.begin(st);
    return st;
  };
  const urgent = (text: string, from: string) => st!.request("message", { to: CS, text, priority: "now" }, from);
  /** Сообщение, которое программа взяла после прерванного хода. */
  const next = async (n = H.skip + 1) => (await until(() => H.heard(st!).length >= n, "сообщение взято"), H.heard(st!)[n - 1]!);

  it("прервал сосед: в том же теге перед его словами — кто прервал, и что человека ждать не нужно", async () => {
    await busy();
    await urgent("собери поезд", NEAR);
    const got = await next();
    expect(got).toContain(NOTE);
    expect(got).toMatch(new RegExp(`^<fleet from="${NEAR}" kind="message">\\nТвой ход прервало это сообщение от ${NEAR}[\\s\\S]*\\n\\nсобери поезд\\n</fleet>$`));
    // в разговоре — слова соседа, как он их написал. Claude записывает сообщение, когда подтвердит его взятие: подделка здесь его не подтверждает
    if (h === "claude") return;
    await until(() => st!.talk().some((r) => r.kind === "in" && r.from === NEAR), "запись сообщения");
    expect(st!.talk().filter((r) => r.kind === "in" && r.from === NEAR)).toMatchObject([{ text: "собери поезд" }]);
  });

  it("прервал человек своим сообщением: слова его, без приписки", async () => {
    await busy();
    await urgent("стоп", PULT);
    expect(await next()).toBe("стоп");
  });

  it("ход остановил человек, а сообщение соседа пришло следом: приписки нет", async () => {
    await busy();
    const stop = st!.request("session.call", { to: CS, method: "interrupt" }, PULT), msg = urgent("собери поезд", NEAR);
    await Promise.all([stop, msg]);
    const got = await next();
    expect([got.includes("собери поезд"), got.includes(NOTE)]).toEqual([true, false]);
  });

  it("сообщение соседа прервало ход, и до того, как программа его взяла, остановил и человек: приписки нет", async () => {
    await busy();
    const msg = urgent("собери поезд", NEAR), stop = st!.request("session.call", { to: CS, method: "interrupt" }, PULT);
    await Promise.all([stop, msg]);
    const got = await next();
    expect([got.includes("собери поезд"), got.includes(NOTE)]).toEqual([true, false]);
  });

  it("сессия свободна — прерывать было нечего: приписки нет", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site", H.doc);
    await urgent("собери поезд", NEAR);
    const got = await next(1);
    expect([got.includes("собери поезд"), got.includes(NOTE)]).toEqual([true, false]);
  });
});
