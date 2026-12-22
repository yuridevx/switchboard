// Настоящие agy и Codex закреплённых выпусков под настоящим ядром: программу играет её запись (stand/programs.ts), модель была двойником.
// Источник свойств — сама запись: чем программа назвала каждый вызов и чем кончила ход, тем же это обязано стать в разговоре флота.
// Выпуск сменился — записи с его номером нет, тест красный. Записать заново (Linux, программы — из кэша сборщика):
//   SB_RECORD=1 npx vitest run test/programs.test.ts     в папке host
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { FakeHolders, FakeProxy, stand, until, type Stand } from "../stand/index.ts";
import { program, type Harness, type Seen } from "../stand/programs.ts";

const RECORD = !!process.env.SB_RECORD;
const CS = "site@laptop", PULT = "pult~yuri@example.com";
const NAMED = {
  agy: { key: "gemini", model: "gemini-4-neon-high", account: { name: "g1@example.com", protocol: "gemini" } },
  codex: { key: "chatgpt", model: "gpt-5.5", account: { name: "chatgpt/c1@example.com", protocol: "chatgpt" } },
} as const;

/** модель Codex с режимом кода: инструменты она зовёт через exec */
const CODED = "gpt-6.3-astra";

let st: Stand | undefined, prog: Awaited<ReturnType<typeof program>> | undefined;
afterEach(async () => {
  await st?.stop();
  prog?.close();
  st = prog = undefined;
});

const s = () => st!.kernel.sessions.get(CS)!;
const records = (kind: string) => st!.talk().filter((r) => r.kind === kind) as any[];
const over = () => until(() => records("end").length === 1 && s().state === "idle", "ход кончился");
const called = () => until(() => records("out").some((r) => r.parts.some((p: any) => p.t === "call")), "вызов в разговоре");

/** Host над программой: open — новая сессия, без него — новый Host на той же папке и тех же держателях. */
async function host(h: Harness, home: string, o: { holders: FakeHolders; proxy: FakeProxy }): Promise<void> {
  st = await stand({ home, ...o, modules: [chat(), model()], start: false });
  st.services.handlers["keys.list"] = () => ({ keys: [{ ...NAMED[h].account, at: 1, tail: "tail" }] });
  st.services.handlers["keys.models"] = () => ({ models: [NAMED[h].model, CODED].map((id) => ({ id, window: 272_000 })) });
  await st.kernel.start();
  prog!.started();
}
async function open(h: Harness, name: string, mode?: string, model: string = NAMED[h].model): Promise<void> {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), holders = new FakeHolders(), proxy = new FakeProxy();
  prog = await program(h, name, home, holders, RECORD);
  if (prog.door) proxy.door = prog.door;
  await host(h, home, { holders, proxy });
  await st!.open("site", { key: NAMED[h].key, model, ...(mode ? { mode } : {}) });
}
async function swap(h: Harness): Promise<void> {
  const { home, holders, proxy, kernel } = st!;
  await kernel.shutdown("подмена");
  await host(h, home, { holders, proxy });
}
/** Просьба человека: выполнить команду и ответить словами last. */
const ask = async (command: string, last = "готово") => expect((await st!.request("message", { to: CS, text: prog!.task(command, last) }, PULT)).ok).toBe(true);
/** Вопрос о разрешении дошёл до человека; ответ человека принят. */
const asked = () => until(() => (st!.link.rows(CS).at(-1)?.row as any)?.ask?.id as string | undefined, "вопрос человеку");
const decide = async (id: string, answer: unknown) => expect((await st!.request("answer", { to: CS, ask: id, answer }, PULT)).ok).toBe(true);

/** Что программа сама сказала о ходе, по порядку: итог вызова — номером и статусом, конец хода — причиной; said — слова модели. */
function told(h: Harness, seen: Seen[]): { order: string[][]; said: string } {
  const lines = seen.flatMap((e) => (e.at === "out" ? [e.line] : []));
  if (h === "agy") {
    // слова вызова модели — его последнего шага: оборванный вызов agy повторяет новым шагом, без хука PreInvocation перед ним
    const said: string[] = [];
    let step = "";
    for (const e of seen) {
      if (e.at === "hook" && e.event.hookEventName === "PreInvocation") said.push(""), (step = "");
      const u = e.at === "out" ? e.line.params?.update : undefined;
      if (u?.sessionUpdate !== "agent_message_chunk") continue;
      said.push((step === u.messageId ? said.pop()! : step ? (said.pop(), "") : (said.pop() ?? "")) + (step && step !== u.messageId ? u.content.text.trimStart() : u.content.text));
      step = u.messageId;
    }
    return {
      order: lines.flatMap((l) => {
        const u = l.params?.update;
        return u?.toolCallId && RESULTS[u.status] ? [[u.toolCallId, RESULTS[u.status]!]] : l.result?.stopReason ? [["ход", STOPS[l.result.stopReason]!]] : [];
      }),
      said: said.join(""),
    };
  }
  const items = lines.filter((l) => l.method === "item/completed").map((l) => l.params.item);
  return {
    order: lines.flatMap((l) => {
      const it = l.method === "item/completed" ? l.params.item : undefined;
      return it?.type === "commandExecution" ? [[it.id, RESULTS[it.status]!]] : l.method === "turn/completed" ? [["ход", STOPS[l.params.turn.status]!]] : [];
    }),
    said: items.filter((i) => i.type === "agentMessage").map((i) => i.text).join(""),
  };
}
const RESULTS: Record<string, string> = { completed: "удался", failed: "нет", declined: "нет" };
const STOPS: Record<string, string> = { end_turn: "done", completed: "done", cancelled: "interrupted", interrupted: "interrupted" };
/** Разговор флота — то, что сказала программа: каждый вызов и его итог по разу, итоги и конец хода в её порядке, слова модели целы.
 *  Ядро прислало программе ровно то, что в записи, — ни строкой больше. Отдаёт запись итога вызова. */
async function same(h: Harness): Promise<any> {
  await prog!.now().done();
  const { order, said } = told(h, prog!.now().seen);
  const talk = st!.talk() as any[], parts = records("out").flatMap((r) => r.parts);
  expect(talk.flatMap((r) => (r.kind === "tool" ? [[r.id, r.error ? "нет" : "удался"]] : r.kind === "end" ? [["ход", r.stop]] : []))).toEqual(order);
  expect(parts.filter((p) => p.t === "call").map((p) => p.id)).toEqual(order.filter(([id]) => id !== "ход").map(([id]) => id));
  expect(parts.filter((p) => p.t === "text").map((p) => p.text).join("")).toBe(said);
  return records("tool")[0];
}

describe.each(["agy", "codex"] as const)("настоящая программа · %s", (h) => {
  const LIMIT = RECORD ? 240_000 : undefined;
  it("вызов и ответ", async () => {
    await open(h, "tool");
    await ask("echo 1", "готово {итог 1}");
    await over();
    expect((await same(h)).text).toContain("1\n");
  }, LIMIT);

  it("вопрос о разрешении: человек разрешил", async () => {
    await open(h, "ask", "ask");
    await ask(`node -e "require('fs').writeFileSync('a.txt','1')"`);
    await decide(await asked(), "allow");
    await over();
    await same(h);
  }, LIMIT);

  it("вопрос о разрешении: человек отказал", async () => {
    await open(h, "deny", "ask");
    await ask(`node -e "require('fs').writeFileSync('a.txt','1')"`);
    await decide(await asked(), { action: "deny", message: "не надо" });
    await over();
    // отказ человека программа сама зовёт неудачей вызова: итог называет и её, и причину
    expect(await same(h)).toMatchObject({ error: true, denied: true, why: "не надо" });
  }, LIMIT);

  // команду прерванного хода agy снимает вместе с ним; Codex оставляет её жить — её снимает движок, и итог её стоит за концом хода.
  // Повторное «прервать» agy получает снова, Codex — нет: это держит запись ввода
  it("прерывание посреди команды, повторённое", async () => {
    await open(h, "interrupt");
    await ask("sleep 10");
    await called();
    const stop = () => st!.request("session.call", { to: CS, method: "interrupt" }, PULT);
    await Promise.all([stop(), stop()]);
    await over();
    await until(() => !s().rec.tasks, "идущих работ нет");
    await same(h);
  }, LIMIT);

  // чьё: находка pmx6r0757-w605. Второе сообщение оборвано, когда первое готово, — только у Codex: agy пишет ответ вызова одним шагом
  it.each([["посреди ответа", "torn", `обрыв ответа ${h} больше нет`], ...(h === "codex" ? [["на втором сообщении: готовое первое цело", "torn-second", "первое ‖ второе"]] : [])] as Array<[string, string, string]>)("вызов модели оборван %s: программа повторяет его сама", async (_, name, last) => {
    await open(h, name);
    const lives: any[] = [], tell = s().tell;
    s().tell = function (this: unknown, l: any) { return lives.push(l), tell.call(this as never, l); } as typeof tell;
    await ask("echo 1", last);
    await over();
    await same(h);
    // человеку сказано, что напечатанное до обрыва не в счёт: печать после этой строки и есть ответ, готовое сообщение — в нём же
    const cut = lives.findIndex((l) => l.t === "note" && l.what === "retry");
    expect(lives.slice(0, cut).some((l) => l.t === "delta" && l.part === "text")).toBe(true);
    expect(lives.slice(cut).filter((l) => l.t === "delta" && l.part === "text").map((l) => l.text).join("")).toBe(last.replace(" ‖ ", ""));
    // счёт — по разу на вызов: Codex повторяет прежний за оборванным, agy называет один на ход
    expect(records("out").filter((r) => r.usage)).toHaveLength(h === "codex" ? 2 : 1);
  }, LIMIT);

  // ввод посреди хода отпускает команду Codex в фон, и модель ждёт её сама (wait): этого вызова клиенту не называют — команда остаётся командой хода
  if (h === "codex") it("ввод посреди команды: ход её дожидается, вызов и итог — до ответа", async () => {
    await open(h, "steer", undefined, CODED);
    const lives: any[] = [], tell = s().tell;
    s().tell = function (this: unknown, l: any) { return l.t === "task" && lives.push(l), tell.call(this as never, l); } as typeof tell;
    await ask("sleep 4; echo 1", "готово {итог 1}");
    await called();
    expect((await st!.request("message", { to: CS, text: "и поскорее" }, PULT)).ok).toBe(true);
    await over();
    expect((await same(h)).text).toContain("1\n");
    expect(lives.map((l) => [l.bg, l.end])).toEqual([[false, undefined], [undefined, "done"]]);
  }, LIMIT);

  it("подмена Host посреди команды", async () => {
    await open(h, "attach-run");
    await ask("sleep 4; echo 1", "готово {итог 1}");
    await called();
    await swap(h);
    await over();
    await same(h);
  }, LIMIT);

  it("подмена Host при ждущем вопросе", async () => {
    await open(h, "attach-ask", "ask");
    await ask(`node -e "require('fs').writeFileSync('a.txt','1')"`);
    const id = await asked();
    await swap(h);
    expect(await asked()).toBe(id);
    await decide(id, "allow");
    await over();
    await same(h);
  }, LIMIT);
});
