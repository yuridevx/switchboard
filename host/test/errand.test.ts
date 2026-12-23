// Эталоны поручений на машине: ход возвращается со словами мастерской, уход сессии — весть ей. Правила считает мастерская: здесь только
// когда её спрашивают, что делают с ответом и что она молчит.
// Источник — слово владельца 22 дек. («система не дает закончить ход без решения») и договор «Поручение», раздел «Правила машины».
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Refusal } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as points } from "../src/modules/points/points.ts";
import { make as work } from "../src/modules/work/work.ts";
import { FakeProxy, memoryDir, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop", PULT = "pult~yuri@example.com", WORDS = "Поручение site-w7 без решения: верни, передай или назови срок.";
const KEYS = [{ name: "claude/a@example.com", protocol: "claude" }, { name: "gemini/g@example.com", protocol: "gemini" }, { name: "chatgpt/c@example.com", protocol: "chatgpt" }];
const MODELS: Record<string, { id: string; window: number }> = { claude: { id: "claude-opus-5-5", window: 1_000_000 }, gemini: { id: "gemini-4-neon-high", window: 1_000_000 }, chatgpt: { id: "gpt-5.5", window: 258_400 } };

const CLAUDE = { key: "claude", model: MODELS.claude!.id };

/** Флот с проектом site; мастерская отвечает board.turn словами says(). */
async function fleet(says: () => string | undefined): Promise<Stand> {
  st = await stand({ modules: [chat(), model(), points(), work()], start: false });
  const h = st.services.handlers;
  h["keys.list"] = () => ({ keys: KEYS.map((k) => ({ ...k, at: 1, tail: "tail" })) });
  h["keys.models"] = (f: any) => ({ models: [MODELS[f.name]] });
  h["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
  h["points.put"] = () => ({ upload: {}, done: true });
  h["board.turn"] = () => { const words = says(); return words ? { words } : {}; };
  await st.kernel.start();
  return st;
}
const asked = () => st!.services.of("board.turn").map(({ project, serial, gone }: any) => ({ project, serial, ...(gone ? { gone } : {}) }));
const unsure = () => st!.journal().filter((l) => l.msg === "work" && l.kind === "errand_unsure");

/** Конец хода глазами харнеса: слова, с которыми он вернул ход; кончился — undefined. */
const HARNESS = {
  claude: async () => (await st!.proc(CS).point("Stop", { stop_hook_active: false })).back,
  gemini: async () => {
    const r = await door("agy/config/hooks.json", (h) => h.fleet.Stop[0].command, "agy-hook", { conversationId: st!.agy(CS).sid, rootConversationId: st!.agy(CS).sid, hookEventName: "Stop", continuationActive: false });
    return r.decision === "continue" ? r.reason : undefined;
  },
  chatgpt: async () => {
    const r = await door("codex/hooks.json", (h) => h.hooks.Stop[0].hooks[0].command, "agy-hook", { session_id: st!.codex(CS).sid, cwd: "/", model: "gpt-5.5", hook_event_name: "Stop", turn_id: "t", stop_hook_active: false, last_assistant_message: "готово" });
    return r.decision === "block" ? r.reason : undefined;
  },
};
async function door(file: string, command: (hooks: any) => string, secret: string, event: object): Promise<any> {
  const url = command(JSON.parse(readFileSync(join(st!.home, file), "utf8"))).split(" ").at(-1)!;
  return (await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${FakeProxy.secretOf(secret)}` }, body: JSON.stringify(event) })).json();
}

describe.each(["claude", "gemini", "chatgpt"] as const)("конец хода с поручением · %s", (key) => {
  const open = async () => {
    const { s } = await st!.open("site", { key, model: MODELS[key]!.id, project: "site" });
    await until(() => s.state === "idle", "сессия свободна");
    if (key === "gemini") await until(() => s.rec.sessionId === st!.agy(CS).sid, "номер разговора agy");
    if (key === "chatgpt") await until(() => s.rec.sessionId === st!.codex(CS).sid, "номер разговора Codex");
    return s;
  };

  it("мастерская ответила словами — ход вернулся с ними; слов нет — кончился", async () => {
    let words: string | undefined = WORDS;
    await fleet(() => words);
    const s = await open();
    expect(await HARNESS[key]()).toBe(WORDS);
    words = undefined;
    expect(await HARNESS[key]()).toBeUndefined();
    expect(asked()).toEqual([{ project: "site", serial: s.rec.serial }, { project: "site", serial: s.rec.serial }]);
  });

  it("во вводе ждёт сообщение, которого ход не взял, — мастерскую не спрашивают, ход кончается", async () => {
    await fleet(() => WORDS);
    const s = await open();
    expect((await st!.request("message", { to: CS, text: "работай" }, PULT)).ok).toBe(true);
    expect((await st!.request("message", { to: CS, text: "и ещё" }, PULT)).ok).toBe(true);
    await until(() => s.facade(st!.kernel.mods[0]!).queue().length > 0, "сообщение ждёт");
    expect(await HARNESS[key]()).toBeUndefined();
    expect(asked()).toEqual([]);
  });

  it("службы молчат — ход кончается, в журнале строка", async () => {
    await fleet(() => { throw new Refusal("offline", "службы не на связи"); });
    await open();
    expect(await HARNESS[key]()).toBeUndefined();
    expect(unsure()).toMatchObject([{ callsign: CS, word: "offline" }]);
  });
});

describe("сессия ушла", () => {
  const open = async () => {
    await fleet(() => undefined);
    const { s, proc } = await st!.open("site", { ...CLAUDE, project: "site" });
    return { s, proc, serial: s.rec.serial };
  };

  it("остановлена и убрана по просьбе — мастерской сказано, чем ушла; сессия без проекта — нет", async () => {
    const { serial } = await open();
    await st!.request("session.stop", { to: CS }, PULT);
    expect(asked()).toEqual([{ project: "site", serial, gone: "сессия остановлена" }]);
    const { s: other } = await st!.open("other", { ...CLAUDE, project: "site" });
    await st!.request("session.remove", { to: "other@laptop" }, PULT);
    expect(asked().at(-1)).toEqual({ project: "site", serial: other.rec.serial, gone: "сессия убрана" });
    await st!.open("free", CLAUDE);
    await st!.request("session.stop", { to: "free@laptop" }, PULT);
    expect(asked()).toHaveLength(2);
  });

  it("упала — с причиной; остановка ОС — не уход: сессия поднимется сама", async () => {
    const { s, serial, proc } = await open();
    proc.exit(0, "", null, true);
    await until(() => s.state === "stopped", "остановка ОС");
    expect(asked()).toEqual([]);
    s.fail("второй сбой до готовности");
    expect(asked()).toEqual([{ project: "site", serial, gone: "сессия упала: второй сбой до готовности" }]);
  });

  // чьё: стык дизайнов, проход 2 — перенос не уход: дела и поручения переезжают с сессией
  it("отпущена переносом и убрана здесь — ухода нет; перенос не удался, её запустили снова и остановили — уход", async () => {
    const { s, serial } = await open(), memory = memoryDir(st!.dir);
    mkdirSync(memory, { recursive: true });
    writeFileSync(join(memory, `${s.rec.sessionId}.jsonl`), "{}\n");
    expect((await st!.request("points.save", { to: CS, move: true }, PULT)).ok).toBe(true);
    expect([s.state, asked()]).toEqual(["stopped", []]);
    await st!.request("session.start", { to: CS }, PULT);
    await until(() => s.state === "idle", "запущена снова");
    await st!.request("points.save", { to: CS, move: true }, PULT);
    await st!.request("session.start", { to: CS }, PULT);
    await until(() => s.state === "idle", "и снова");
    await st!.request("session.stop", { to: CS }, PULT);
    expect(asked()).toEqual([{ project: "site", serial, gone: "сессия остановлена" }]);
    await st!.request("session.start", { to: CS }, PULT);
    await until(() => s.state === "idle", "запущена для переноса");
    await st!.request("points.save", { to: CS, move: true }, PULT);
    await st!.request("session.remove", { to: CS }, PULT);
    expect(asked()).toHaveLength(1);
  });
});
