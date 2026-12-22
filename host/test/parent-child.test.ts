// Эталоны связи родителя и дочери: задача от родителя, вопрос дочери тому, кто дал задачу, и вести о дочери. Каждое свойство держится само —
// без ответа, который дочь даёт на задачу. Весть «ждёт человека» — comms.test.ts, вид тега задачи — plan-chat.test.ts.
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined, old: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  await old?.stop();
  st = old = undefined;
});

const PULT = "pult~yuri@example.com";
const BOSS = "boss@laptop", KID = "kid@laptop", PEER = "peer@laptop";
const got = (cs: string) => st!.proc(cs).inputs.map((i) => String(i.message.content));
/** Что пришло сессии от отправителя этим видом тега. */
const from = (cs: string, who: string, kind: string) => got(cs).filter((t) => t.startsWith(`<fleet from="${who}" kind="${kind}"`));

/** Родитель, его дочь и соседка. Дочь открыл человек, а задачу ей дал родитель: «кто дал задачу» и «кто открыл» — разные. */
async function family(): Promise<void> {
  st = await stand({ modules: [chat()] });
  for (const name of ["boss", "peer"]) await st.open(name, {}, PULT);
  await st.open("kid", { parent: BOSS }, PULT);
  expect((await st.request("message", { to: KID, text: "проверь трафик" }, BOSS)).ok).toBe(true);
  await until(() => got(KID).length === 1, "задача у дочери");
}
/** Новый Host на той же папке; процессы у держателей прежние. */
async function swap(): Promise<void> {
  const { home, holders } = st!;
  old = st;
  await st!.kernel.shutdown("подмена");
  st = await stand({ home, holders, modules: [chat()] });
  await until(() => [BOSS, KID, PEER].every((cs) => st!.kernel.sessions.get(cs)?.state === "idle"), "сессии у нового Host");
}
/** Дочь спросила; ответ — обещанием. */
const question = () => st!.proc(KID).ask("AskUserQuestion", { questions: [{ question: "Какую ветку смотреть?", options: [{ label: "main" }, { label: "release" }] }] }, "toolu_q1");
const ASKED = `<fleet from="${KID}" kind="question" ask="toolu_q1">\nКакую ветку смотреть?\n· main\n· release\n</fleet>`;

describe("родитель и дочь", () => {
  // чьё: устав — после перезапуска модуль поднимает своё из хранилища; код — процесс сессии переживает подмену вместе с вводом
  it("задача ждала у процесса дочери, Host подменили — второй раз она не пришла", async () => {
    await family();
    const proc = st!.proc(KID);
    await swap();
    await st!.settle(KID);
    expect(st!.proc(KID)).toBe(proc);
    expect(from(KID, BOSS, "task")).toEqual([`<fleet from="${BOSS}" kind="task">\nпроверь трафик\n</fleet>`]);
  });

  // чьё: устав — «AskUserQuestion … получает его тот, кто дал задачу»; первый ответ выигрывает
  it("дочь спросила — вопрос с номером у родителя, давшего задачу; письмо соседки адресата не меняет; ответ родителя дошёл дочери", async () => {
    await family();
    await st!.request("message", { to: KID, text: "я рядом" }, PEER);
    await until(() => from(KID, PEER, "message").length === 1, "письмо соседки");
    const answer = question();
    await until(() => got(BOSS).length, "вопрос у родителя");
    expect(got(BOSS)).toEqual([ASKED]);
    expect((await st!.request("answer", { to: KID, ask: "toolu_q1", answer: "release" }, BOSS)).ok).toBe(true);
    expect(await answer).toMatchObject({ behavior: "allow", updatedInput: { answers: { "Какую ветку смотреть?": "release" } } });
    await st!.settle(PEER);
    expect(got(PEER)).toEqual([]);
  });

  // чьё: устав — после перезапуска модуль поднимает своё из хранилища
  it("после подмены Host вопрос дочери идёт тому же родителю", async () => {
    await family();
    await swap();
    void question();
    await until(() => got(BOSS).length, "вопрос у родителя");
    expect(got(BOSS)).toEqual([ASKED]);
  });

  // чьё: слово пользователя 15 нояб. — родителю приходит только то, что требует решения
  it("процесс дочери умер и поднят — вести нет; второй сбой подряд — родителю одна весть с причиной", async () => {
    await family();
    const kid = st!.kernel.sessions.get(KID)!;
    st!.proc(KID).exit(1, "упал");
    await until(() => st!.holders.spawns.filter((x) => x.id === KID).length === 2 && kid.state === "idle", "дочь поднята");
    await st!.settle(BOSS);
    expect(got(BOSS)).toEqual([]);
    st!.holders.failInitNext = 1;
    st!.proc(KID).exit(1, "упал");
    await until(() => st!.holders.procs.get(KID)?.failInit, "неготовый процесс");
    st!.holders.procs.get(KID)!.exit(1, "не поднялся");
    await until(() => got(BOSS).length, "весть родителю");
    await st!.settle(BOSS);
    expect(got(BOSS)).toEqual([expect.stringMatching(new RegExp(`^<fleet from="${KID}" kind="news">\\nОстановилась со сбоем: .*не поднялся`))]);
  });

  // чьё: решение дизайна — о конце запуска, которого сессия не дождалась, Keeper машины говорит ей запросом notice
  it("запуск на машине кончился без ожидания — хозяйке весть, и свободную сессию она будит: процесс получил её вводом", async () => {
    await family();
    await st!.turn(KID, [], "запустила скрипт");
    expect((await st!.request("notice", { to: KID, kind: "news", text: "Запуск x1 на laptop кончился: done, код 0." }, "@laptop")).ok).toBe(true);
    await until(() => got(KID).length === 2, "весть о конце запуска");
    expect(got(KID)[1]).toBe('<fleet from="@laptop" kind="news">\nЗапуск x1 на laptop кончился: done, код 0.\n</fleet>');
  });
});
