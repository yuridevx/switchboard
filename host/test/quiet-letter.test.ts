// Письмо «к сведению» (priority: quiet): адресату после него делать нечего, и хода оно ему не начинает — ляжет в ближайший. Чьё: просьба code-think-process
// и дизайн «Единый API», секция «Письмо „к сведению“ не будит» (23 дек. 2026) — 31 ход из 100, начатых письмом, проходил впустую. Письмо — вложение
// очереди ввода с записью разговора: видно в очереди сразу, записью становится, когда его взял ход.
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as work } from "../src/modules/work/work.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop", MATE = "docs@laptop", PULT = "pult~yuri@example.com", WORDS = "Поручение site-w7 без решения.";
const KEYS = [{ name: "claude/a@example.com", protocol: "claude" }, { name: "gemini/g@example.com", protocol: "gemini" }, { name: "chatgpt/c@example.com", protocol: "chatgpt" }];
const MODELS: Record<string, { id: string; window: number }> = { claude: { id: "claude-opus-5-5", window: 1_000_000 }, gemini: { id: "gemini-4-neon-high", window: 1_000_000 }, chatgpt: { id: "gpt-5.5", window: 258_400 } };

async function fleet(home?: Pick<Stand, "home" | "holders">): Promise<Stand> {
  st = await stand({ ...(home ? { home: home.home, holders: home.holders } : {}), modules: [chat(), model(), work()], start: false });
  const h = st.services.handlers;
  h["keys.list"] = () => ({ keys: KEYS.map((k) => ({ ...k, at: 1, tail: "tail" })) });
  h["keys.models"] = (f: any) => ({ models: [MODELS[f.name]] });
  h["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
  h["board.turn"] = () => ({ words: WORDS });
  await st.kernel.start();
  return st;
}
const session = () => st!.kernel.sessions.get(CS)!;
const send = (text: string, priority?: string, from = MATE, uuid?: string) => st!.request("message", { to: CS, text, ...(priority ? { priority } : {}), ...(uuid ? { uuid } : {}) }, from);
const queue = () => session().facade(st!.kernel.mods[0]!).queue().map((q) => (q.t === "queue" ? [q.text, !!q.quiet] : []));
const ins = () => st!.talk().flatMap((r) => (r.kind === "in" ? [r.text] : []));
const N1 = "11111111-1111-4111-8111-111111111111";

/** Харнес на стенде: что процесс получил вводами, начинающими ход, и как ход идёт и кончается. */
const HARNESS = {
  claude: { got: () => st!.proc(CS).inputs.map((i) => JSON.stringify(i.message.content)), end: () => st!.turn(CS) },
  gemini: { got: () => st!.agy(CS).prompts.map((p) => JSON.stringify(p.prompt)), end: async () => (st!.agy(CS).say("ок"), st!.agy(CS).end()) },
  chatgpt: { got: () => st!.codex(CS).turns.map((t) => JSON.stringify(t.input)), end: async () => (st!.codex(CS).say("ок"), st!.codex(CS).end()) },
};

describe.each(["claude", "gemini", "chatgpt"] as const)("письмо свободной сессии · %s", (key) => {
  const h = HARNESS[key];
  const open = async () => {
    await fleet();
    await st!.open("site", { key, model: MODELS[key]!.id, project: "site" });
    await until(() => session().state === "idle", "сессия свободна");
  };

  it("хода не начинает и видно в очереди; уходит с сообщением, начавшим ход, перед его словами, по порядку; записи — за сообщением, начало хода — его", async () => {
    await open();
    expect(await send("Итог: ветка слита.", "quiet", MATE, N1)).toMatchObject({ ok: true, result: { queued: true, uuid: N1 } });
    await send("Принято.", "quiet");
    await st!.kernel.disk.inputs(session().rec.serial);
    expect([h.got(), session().state, ins(), queue()]).toEqual([[], "idle", [], [["Итог: ветка слита.", true], ["Принято.", true]]]);
    await send("Что с веткой?", undefined, PULT);
    await until(() => h.got().length === 1, "сообщение у харнеса");
    const text = h.got()[0]!, at = ["Итог: ветка слита.", "Принято.", "Что с веткой?"].map((x) => text.indexOf(x));
    expect(at.every((n, i) => n >= 0 && (!i || n > at[i - 1]!)), text).toBe(true);
    // повтор того же письма, пока оно ушло с сообщением, второго не кладёт
    expect(await send("Итог: ветка слита.", "quiet", MATE, N1)).toMatchObject({ ok: true, result: { uuid: N1 } });
    await h.end();
    await until(() => st!.talk().some((r) => r.kind === "end"), "ход кончен");
    expect([ins(), queue(), h.got().length]).toEqual([["Что с веткой?", "Итог: ветка слита.", "Принято."], [], 1]);
  });

  it("отменяется, пока не ушло; вопросы «ждёт ли что-то во вводе» его не считают", async () => {
    await open();
    await send("Принято.", "quiet", MATE, N1);
    expect([session().facade(st!.kernel.mods[0]!).info.queue, session().occupied]).toEqual([0, null]);
    expect(await st!.request("message.cancel", { to: CS, uuid: N1 }, MATE)).toMatchObject({ ok: true, result: { cancelled: true } });
    expect(queue()).toEqual([]);
  });
});

describe("письмо и идущий ход", () => {
  it("Claude Code: посреди хода берётся на границе шага и хода не начинает; сверку поручений в конце хода не откладывает, а сообщение — откладывает", async () => {
    await fleet();
    await st!.open("site", { key: "claude", model: MODELS.claude!.id, project: "site" });
    const proc = st!.proc(CS), stop = async () => (await proc.point("Stop", { stop_hook_active: false })).back;
    await send("Работай.", undefined, PULT);
    await st!.settle(CS);
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => session().state === "busy", "ход идёт");
    await st!.turn(CS);
    session().pause("rewind", true);
    await send("К сведению.", "quiet");
    expect(await stop()).toBe(WORDS);
    await send("Новая просьба.");
    expect(await stop()).toBeUndefined();
    session().pause("rewind", false);
    await until(() => proc.inputs.length === 2, "просьба у процесса");
    expect(JSON.stringify(proc.inputs[1]!.message.content)).toMatch(/К сведению\.[^]*Новая просьба\./);
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => session().state === "busy", "второй ход идёт");
    await send("Ещё к сведению.", "quiet");
    await until(() => proc.inputs.length === 3, "письмо у процесса");
    expect(proc.inputs[2]).toMatchObject({ priority: "next", shouldQuery: false });
  });

  it("Codex ввода посреди хода не взял: письмо хода не начинает и ждёт в очереди, а не числится прочитанным; снять его ещё можно", async () => {
    await fleet();
    await st!.open("site", { key: "chatgpt", model: MODELS.chatgpt!.id });
    await send("первое", undefined, PULT);
    const cx = await until(() => (st!.codex(CS)?.turns.length ? st!.codex(CS) : undefined), "ход Codex");
    cx.noSteer = true;
    await send("Принято.", "quiet", MATE, N1);
    await send("К сведению.", "quiet");
    // первое не взято — второе ждёт за ним: запрос к ходу один
    await until(() => cx.of("turn/steer").length === 1, "письмо предложено ходу");
    cx.say("ок");
    cx.end();
    await until(() => session().state === "idle", "ход кончен");
    await cx.settle();
    expect([cx.turns.length, ins(), queue()]).toEqual([1, ["первое"], [["Принято.", true], ["К сведению.", true]]]);
    expect(await st!.request("message.cancel", { to: CS, uuid: N1 }, MATE)).toMatchObject({ ok: true, result: { cancelled: true } });
    await send("второе", undefined, PULT);
    await until(() => cx.turns.length === 2, "второй ход");
    expect(JSON.stringify(cx.turns[1]!.input)).toMatch(/^(?!.*Принято).*К сведению\..*второе/);
    await until(() => ins().length === 3, "письмо взято");
    expect(ins()).toEqual(["первое", "второе", "К сведению."]);
  });

  it("сообщение, с которым ушло письмо, отменено — письмо снова в очереди и уходит со следующим; остановка и подмена Host его не теряют", async () => {
    await fleet();
    await st!.open("site", { key: "claude", model: MODELS.claude!.id });
    await send("Итог.", "quiet");
    await send("первое", undefined, PULT, N1);
    await until(() => st!.proc(CS).inputs.length === 1, "сообщение у процесса");
    await st!.request("session.stop", { to: CS }, PULT);
    expect(await st!.request("message.cancel", { to: CS, uuid: N1 }, PULT)).toMatchObject({ ok: true, result: { cancelled: true } });
    expect(queue()).toEqual([["Итог.", true]]);
    await st!.request("session.start", { to: CS }, PULT);
    await until(() => session().state === "idle", "сессия поднята");
    const was = st!;
    await was.kernel.shutdown("подмена");
    await fleet(was);
    await until(() => session()?.state === "idle", "подключение");
    await send("второе", undefined, PULT);
    await until(() => st!.proc(CS).inputs.length === 1, "второе у процесса");
    expect(JSON.stringify(st!.proc(CS).inputs[0]!.message.content)).toMatch(/Итог\.[^]*второе/);
  });
});
