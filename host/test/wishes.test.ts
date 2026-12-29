// Просьбы «после хода» — каждая своя: убрать, сменить, перезапустить. Стенд — настоящее ядро и модули «модель» и чат, поддельные SDK и agy.
// чьё: факт — разбор ядра 23 дек. 2026 (pmx6r0757-w1139): место в записи было одно, и просьба, которую вытеснила другая, пропадала молча; отказ в
// правке возвращал и то, чего она не меняла.
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { amend, stand, until, type Stand } from "../stand/index.ts";

let st: Stand;
afterEach(() => st.stop());

const CS = "site@laptop", PULT = "pult~yuri@example.com", FABLE = "claude-fable-5-2", OPUS = "claude-opus-4-8";
const GEMINI = { key: "gemini", model: "gemini-4-neon-high" };

async function machine(was?: Stand): Promise<void> {
  st = await stand({ home: was?.home ?? realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), ...(was ? { holders: was.holders } : {}), modules: [chat(), model()], start: false });
  st.services.handlers["keys.list"] = () => ({ keys: [{ name: "a@example.com", protocol: "claude", at: 1, tail: "tail" }, { name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" }] });
  st.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "gemini" ? [{ id: GEMINI.model, window: 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }, { id: OPUS, window: 1_000_000 }] });
  await st.kernel.start();
}
const session = () => st.kernel.sessions.get(CS)!;
const answer = (id: string, text = "ок") => ({ type: "assistant", uuid: id, user_message_uuids: st.proc(CS).inputs.map((i) => i.uuid), message: { id: `m-${id}`, model: FABLE, content: [{ type: "text", text }] } });
const ask = async (type: string, params: object, from = PULT) => expect(await st.request(type, { to: CS, ...params }, from)).toMatchObject({ ok: true });
const tell = async (text: string) => (await ask("message", { text }), await until(() => JSON.stringify(st.proc(CS).inputs).includes(text), `«${text}» у процесса`));
const running = async () => (st.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" }), await until(() => session().state === "busy", "ход идёт"));
const change = (patch: object) => ask("session.update", { patch });
const restart = () => ask("session.call", { method: "restart" });
/** Сессия просит убрать себя. */
const leaves = () => ask("session.remove", { after_turn: true }, CS);
/** Конец хода назвал ей остаток: она остаётся. */
const stays = () => session().facade(st.kernel.mods[0]!).stay();
/** Ход кончился, а сессия следом уходит или меняет модель: свободной её не ждут. */
const over = (id: string, text = "ок") => [answer(id, text), { type: "result", subtype: "success", result: text, session_id: "s" }, { type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" }].forEach((m) => st.proc(CS).send(m));
const calm = () => until(() => session().state === "idle" && !session().rec.after, "свободна, ждать нечего");
/** Сессия Claude: кончившиеся ходы позади, идёт ещё один. */
async function working(turns = 0): Promise<void> {
  await machine();
  await st.open("site", { key: "claude", model: FABLE });
  for (let n = 1; n <= turns; n++) await tell(`вопрос ${n}`), await st.turn(CS, [answer(`t${n}`)]);
  await tell("дело");
  await running();
}
/** Прежняя модель пишет суть перед сменой. */
async function brief(): Promise<void> {
  await working(2);
  await st.turn(CS, [answer("t3")]);
  const asked = change(GEMINI);
  await until(() => String(st.proc(CS).inputs.at(-1)?.message.content).startsWith('<fleet kind="gist">'), "просьба о сути");
  await running();
  await asked;
}

describe("просьбы «после хода» друг друга не стирают", () => {
  it("смена модели ждёт, сессия просила убрать себя и осталась — смена состоялась", async () => {
    await working();
    await change(GEMINI);
    await leaves();
    stays();
    await st.turn(CS, [answer("a1")]);
    await until(() => !!st.agy(CS), "новая модель");
    await calm();
    expect(session().rec.spec).toMatchObject(GEMINI);
  });

  it("ждут папка и перезапуск, сессия просила убрать себя и осталась — новый процесс один, в новой папке", async () => {
    await working();
    const to = join(st.dir, "other");
    mkdirSync(to);
    await change({ cwd: to });
    await restart();
    await leaves();
    stays();
    await st.turn(CS, [answer("a1")]);
    await until(() => st.holders.spawns.length > 1, "новый процесс");
    await calm();
    expect(st.holders.spawns.map((x) => x.cwd).slice(1)).toEqual([to]);
  });

  it("перезапуск ждёт, сессия просила убрать себя и осталась — перезапуск состоялся", async () => {
    await working();
    await restart();
    await leaves();
    stays();
    await st.turn(CS, [answer("a1")]);
    await until(() => st.sdk.queries.length === 2, "новый процесс");
    await calm();
  });

  it("убрать просил человек, следом — сама сессия: осталась она только от своей просьбы, просьба человека исполнена", async () => {
    await working();
    await ask("session.remove", { after_turn: true });
    await leaves();
    stays();
    over("a1");
    await until(() => !st.kernel.sessions.has(CS), "сессия убрана");
  });

  it("пишется суть, сессия просила убрать себя и осталась — сообщение доходит до новой модели", async () => {
    await brief();
    await leaves();
    stays();
    await ask("message", { text: "ты тут?" });
    over("g1", "СУТЬ");
    await until(() => JSON.stringify(st.agy(CS)?.prompts ?? "").includes("ты тут?"), "сообщение у новой модели");
  });

  // чьё: совет о сборке prod77 (24 дек. 2026, pmx6r0757-w1267) — после несостоявшейся смены ввод сессии стоял до обновления Host
  it("смена модели и папки ждала сжатия, а процесс умер и не поднялся — после запуска сессия берёт сообщения", async () => {
    await working(1);
    st.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "gemini" ? [{ id: GEMINI.model, window: 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }, { id: OPUS, window: 200_000 }] });
    const big = answer("big") as any;
    big.message.usage = { input_tokens: 2, cache_read_input_tokens: 299_998, cache_creation_input_tokens: 0, output_tokens: 1 };
    await st.turn(CS, [big]);
    const to = join(st.dir, "other");
    mkdirSync(to);
    const asked = change({ model: OPUS, cwd: to });
    await until(() => JSON.stringify(st.proc(CS).inputs).includes("/compact"), "сжатие во вводе");
    await running();
    await asked;
    expect([session().rec.spec.model, !!session().rec.after]).toEqual([FABLE, true]);
    const old = st.proc(CS);
    st.holders.failInitNext = 1;
    old.exit(1, "упал");
    (await until(() => { const next = st.holders.procs.get(CS); return next !== old && next?.failInit ? next : undefined; }, "новый процесс до готовности")).exit(1, "не поднялся");
    await until(() => st.journal().some((l) => l.msg === "harness_move" && l.word === "too_long"), "отказ в журнале");
    await ask("session.start", {});
    await tell("ты тут?");
    expect(session().rec.spec.model).toBe(FABLE);
  });

  it("Host сменился, пока пишется суть: пришедшее сообщение ждёт новую модель", async () => {
    await brief();
    const was = st;
    await was.kernel.shutdown("подмена");
    await machine(was);
    await until(() => session().state === "busy", "ход подхвачен");
    const had = st.proc(CS).inputs.length;
    await ask("message", { text: "НОВОЙ МОДЕЛИ" });
    await st.proc(CS).settle();
    expect([st.proc(CS).inputs.length, st.proc(CS).interrupts]).toEqual([had, 0]);
  });

  it("процесс умер, пока ждал перезапуск, — новый процесс один", async () => {
    await working();
    await restart();
    st.proc(CS).exit(137);
    await until(() => st.sdk.queries.length === 2, "новый процесс");
    await calm();
    await st.proc(CS).settle();
    expect(st.sdk.queries).toHaveLength(2);
  });
});

describe("отказ в правке возвращает только то, что она меняла", () => {
  /** Модель отказала уже после того, как команда ей ушла; meanwhile — что случилось до отказа. */
  async function refused(meanwhile: () => Promise<void>): Promise<void> {
    const q = st.sdk.last(CS)! as { setModel?: unknown };
    let refuse: ((e: Error) => void) | undefined;
    q.setModel = () => new Promise((_, no) => (refuse = no));
    const asked = st.request("session.update", { to: CS, patch: { model: OPUS } }, PULT);
    await until(() => !!refuse, "команда ушла");
    await meanwhile();
    refuse!(new Error("модель недоступна"));
    expect(await asked).toMatchObject({ ok: false, error: "model_refused" });
    delete q.setModel;
  }

  it("за это время разговор очищен — новый процесс продолжает очищенный", async () => {
    await working();
    await st.turn(CS, [answer("a1")]);
    const next = "11111111-1111-4111-8111-111111111111";
    await ask("session.rewind", {});
    await refused(async () => {
      st.proc(CS).send({ type: "system", subtype: "init", session_id: next, model: FABLE, cwd: "/", permissionMode: "default", claude_code_version: "1" });
      await until(() => session().rec.sessionId === next, "разговор очищен");
    });
    await restart();
    await until(() => st.sdk.queries.length === 2, "новый процесс");
    await calm();
    expect([(st.sdk.last(CS)!.options as { resume?: string }).resume, session().rec.spec.model]).toEqual([next, FABLE]);
  });

  it("за это время пришёл первый ответ после отката — место обрезки не возвращается", async () => {
    await working();
    await st.turn(CS, [answer("a1")]);
    amend(session(), (rec) => (rec.upto = "a1"));
    await refused(async () => {
      await tell("два");
      await running();
      st.proc(CS).send(answer("a2"));
      await until(() => !session().rec.upto, "разговор пошёл дальше");
    });
    expect(session().rec.upto).toBeUndefined();
  });

  it("за это время в сессии сменили режим — он остаётся", async () => {
    await working();
    await refused(async () => {
      st.proc(CS).send({ type: "system", subtype: "status", permissionMode: "plan", session_id: "s", uuid: "m1" });
      await until(() => session().rec.spec.mode === "plan", "режим в документе");
    });
    expect(session().rec.spec).toMatchObject({ mode: "plan", model: FABLE });
  });
});
