// Идущие работы сессии — команды и агенты: зритель видит их и после подмены Host.
// чьё: факт — pmx6r0757-w1148, 23 дек. 2026: у 14 из 36 сессий, переживших обновление Host, работы шли, а лента их не показывала.
import { afterEach, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { FakeHolders, stand, until, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const CS = "site@laptop", PULT = "pult~yuri@example.com";
const S = (st: Stand) => st.kernel.sessions.get(CS)!;
const up = async (o: { home?: string; holders?: FakeHolders } = {}): Promise<Stand> => {
  const st = await stand({ ...o, modules: [chat()] });
  stands.push(st);
  return st;
};
/** Что видит зритель, который только что подписался. */
const seen = async (st: Stand) => ((await st.request("session.watch", { to: CS }, PULT)).result as { live?: Array<{ t: string }> }).live?.filter((l) => l.t === "task") ?? [];
const task = (subtype: string, id: string, more: object) => ({ type: "system", subtype, task_id: id, ...more });
/** Команда и агент идут. */
async function working(): Promise<Stand> {
  const st = await up(), { proc } = await st.open("site");
  proc.send(task("task_started", "bg-1", { tool_use_id: "c1", description: "npm test" }));
  proc.send(task("task_started", "ag-1", { tool_use_id: "c2", description: "разбор", task_type: "local_agent", is_backgrounded: true }));
  await until(() => S(st).rec.tasks?.length === 2, "две работы идут");
  return st;
}
/** Новый Host подключился к тому же процессу. */
async function swapped(st: Stand): Promise<Stand> {
  await st.proc(CS).settle();
  const { home, holders } = st;
  await st.kernel.shutdown("подмена");
  const next = await up({ home, holders });
  await until(() => S(next)?.launched === "attach" && S(next).state === "idle", "подключение к процессу");
  return next;
}

it("Host подменён: новый зритель видит те же работы, а конец работы убирает её; снятую команду отличают от агента и после подмены", async () => {
  const was = await working(), before = await seen(was);
  expect(before).toMatchObject([{ id: "bg-1", title: "npm test", call: "c1" }, { id: "ag-1", title: "разбор", agent: true, bg: true }]);
  const st = await swapped(was);
  expect(await seen(st)).toEqual(before);
  st.proc(CS).send(task("task_notification", "ag-1", { status: "completed", summary: "готово" }));
  await until(() => S(st).rec.tasks?.length === 1, "агент кончил");
  expect(await seen(st)).toMatchObject([{ id: "bg-1" }]);
  expect(S(st).rec.tasks![0]!.agent).toBeUndefined();
});

it("слова и шаги агента идут потоком: зритель получает последние, а база на них не пишет", async () => {
  const st = await working(), s = S(st), proc = st.proc(CS);
  await proc.settle();
  let saves = 0;
  const save = s.save.bind(s);
  s.save = () => (saves++, save());
  for (let i = 1; i <= 100; i++) proc.send(task("task_progress", "ag-1", { summary: `шаг ${i}`, usage: { tool_uses: i } }));
  await until(() => s.rec.tasks?.find((x) => x.id === "ag-1")?.steps === 100, "сто шагов");
  expect(saves).toBe(0);
  expect((await seen(st)).at(-1)).toMatchObject({ id: "ag-1", title: "разбор", text: "шаг 100", steps: 100 });
});

it("запись прежней сборки держит одни номера работ: новый Host их читает, конец работы её снимает", async () => {
  const was = await working();
  S(was).rec.tasks = ["bg-1"] as never;
  S(was).save();
  const st = await swapped(was);
  expect(S(st).rec.tasks).toEqual([{ t: "task", id: "bg-1" }]);
  st.proc(CS).send(task("task_notification", "bg-1", { status: "completed" }));
  await until(() => !S(st).rec.tasks, "работ нет");
});

// чьё: факт — pmx6r0757-w1417, 24 дек. 2026: открывший разговор посреди ответа видел его с середины.
it("ответ ещё печатается: новый зритель получает его с начала; записанное и начатое заново — не печать", async () => {
  const st = await working(), proc = st.proc(CS);
  const print = (text: string, under: string | null = null) => proc.send({ type: "stream_event", parent_tool_use_id: under, event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
  const typed = async () => (await proc.settle(), ((await st.request("session.watch", { to: CS }, PULT)).result as { live?: Array<{ t: string; text?: string; under?: string }> }).live?.filter((l) => l.t === "delta").map((l) => `${l.under ?? ""}:${l.text}`));
  print("Раз, ");
  print("шаг", "c2");
  expect(await typed()).toEqual([":Раз, ", "c2:шаг"]);
  print("два");
  expect(await typed()).toEqual([":Раз, два", "c2:шаг"]);
  proc.send({ type: "assistant", parent_tool_use_id: null, message: { id: "m1", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Раз, два" }] } });
  expect(await typed()).toEqual(["c2:шаг"]);
  // провайдер отказал посреди ответа, запрос идёт снова
  print("обор");
  proc.send({ type: "system", subtype: "api_retry", attempt: 1, max_retries: 10, retry_delay_ms: 500, error_status: 529 });
  expect(await typed()).toEqual(["c2:шаг"]);
  // ход кончился: молчит он и его агент, а агент в фоне печатает дальше
  print("недописано");
  print("и его агент", "c9");
  proc.send({ type: "result", subtype: "success", is_error: false, result: "", session_id: "s" });
  expect(await typed()).toEqual(["c2:шаг"]);
});

// чьё: факт — у двух вкладок одного браузера один адрес: просьба одной не отнимает пачку у другой.
it("вкладка просит ленту посреди пачки: пачка уходит всем, а ответ называет её номер", async () => {
  const st = await up(), { proc } = await st.open("site");
  const watch = async () => (await st.request("session.watch", { to: CS }, PULT)).result as { pack: number; live?: Array<{ text?: string }> };
  await watch();
  proc.send({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: "Раз" } } });
  await proc.settle();
  const again = await watch(), sent = st.link.of("session.events").at(-1)!;
  expect(sent).toMatchObject({ to: [PULT], events: [{ t: "delta", text: "Раз" }] });
  expect(again).toMatchObject({ pack: sent.pack, live: [{ text: "Раз" }] });
});
