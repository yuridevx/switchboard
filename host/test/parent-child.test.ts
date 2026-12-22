// Эталоны связи родителя и дочери: задача и кто её дал, вопрос дочери человеку, место дочери в дереве, весть машины о конце запуска.
// Свойства держатся сами — без ответа, который дочь даёт родителю.
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined, old: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  await old?.stop();
  st = old = undefined;
});

const PULT = "pult~yuri@example.com", ANYA = "phone~anya@example.com";
const BOSS = "boss@laptop", KID = "kid@laptop";
const QUESTION = { questions: [{ question: "Какую ветку смотреть?", options: [{ label: "main" }, { label: "release" }] }] };
const got = (cs: string) => st!.proc(cs).inputs.map((i) => String(i.message.content));

/** Родитель открыл дочь с задачей. */
async function family(): Promise<void> {
  st = await stand({ modules: [chat()] });
  await st.open("boss", {}, PULT);
  expect((await st.request("session.open", { to: "@laptop", spec: { name: "kid", cwd: st.dir }, prompt: "проверь трафик" }, BOSS)).ok).toBe(true);
  await until(() => got(KID).length === 1, "задача у дочери");
}
/** Новый Host на той же папке; процессы у держателей прежние. */
async function swap(): Promise<void> {
  const { home, holders } = st!;
  old = st;
  await st!.kernel.shutdown("подмена");
  st = await stand({ home, holders, modules: [chat()] });
  await until(() => [BOSS, KID].every((cs) => st!.kernel.sessions.get(cs)?.state === "idle"), "сессии у нового Host");
}

describe("родитель и дочь", () => {
  // чьё: устав — после перезапуска модуль поднимает своё из хранилища; код — процесс сессии переживает подмену вместе с вводом
  it("задача ждала у процесса дочери, Host подменили — второй раз она не пришла; в разговоре она одна и названа задачей родителя", async () => {
    await family();
    const proc = st!.proc(KID);
    await swap();
    await st!.settle(KID);
    expect(st!.proc(KID)).toBe(proc);
    expect(got(KID)).toEqual([`<fleet from="${BOSS}" kind="task">\nпроверь трафик\n</fleet>`]);
    await st!.turn(KID, [], "трафик чист");
    expect(st!.talk().filter((r) => r.kind === "in" && r.session === KID)).toMatchObject([{ from: BOSS, tag: { kind: "task" }, text: "проверь трафик" }]);
  });

  // чьё: устав — «AskUserQuestion … получает его тот, кто дал задачу»; после перезапуска модуль поднимает своё из хранилища
  it("дочери написал человек, Host подменили, дочь спросила — вопрос у этого человека, а не у открывшего; его ответ дошёл дочери", async () => {
    await family();
    expect((await st!.request("message", { to: KID, text: "и логи посмотри" }, ANYA)).ok).toBe(true);
    await until(() => got(KID).length === 2, "слово человека у дочери");
    await swap();
    const answer = st!.proc(KID).ask("AskUserQuestion", QUESTION, "toolu_q1");
    const sent = await until(() => st!.services.of("reach.send")[0], "зов человека");
    expect(sent).toMatchObject({ to: "~anya@example.com", kind: "ask", ask: "toolu_q1", callsign: KID });
    expect((await st!.request("answer", { to: KID, ask: "toolu_q1", answer: "release" }, ANYA)).ok).toBe(true);
    expect(await answer).toMatchObject({ behavior: "allow", updatedInput: { answers: { "Какую ветку смотреть?": "release" } } });
  });

  // чьё: слово пользователя 23 нояб. — сессия держится под родителем, пока его с неё не сняли
  it("дочь, открытая сессией, стоит под ней в картине флота — и после подмены Host", async () => {
    await family();
    const parent = () => st!.kernel.sessions.get(KID)!.hello().spec.parent;
    expect(parent()).toBe(BOSS);
    await swap();
    expect(parent()).toBe(BOSS);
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

// чьё: дизайн поручения (docs/designs/errand/contract.md), слово владельца 22 дек.; прежний путь «задача родителя → итог хода» живёт рядом, пока его не сняли
describe("поручение: ввод с номером тикета", () => {
  const TICKET = "site-w12";
  const notice = (kind: "task" | "result", text: string, from: string, to = KID) => st!.request("notice", { to, kind, text, ticket: TICKET }, from);

  it("дали поручение — ввод вида task от поручившей с номером тикета; в записи разговора номер в теге; конец хода итога родителю не шлёт", async () => {
    await family();
    await st!.turn(KID, [], "трафик чист");
    await until(() => got(BOSS).length === 1, "итог прежней задачи у родителя");
    expect((await notice("task", "проверь правку двери", BOSS)).ok).toBe(true);
    await until(() => got(KID).length === 2, "поручение у держателя");
    expect(got(KID)[1]).toBe(`<fleet from="${BOSS}" kind="task" ticket="${TICKET}">\nпроверь правку двери\n</fleet>`);
    await st!.turn(KID, [], "проверила");
    await st!.settle(BOSS);
    // сдаёт поручение возврат тикета, а не конец хода: второго итога нет
    expect(got(BOSS)).toHaveLength(1);
    expect(st!.talk().filter((r) => r.kind === "in" && r.session === KID).at(-1)).toMatchObject({ from: BOSS, tag: { kind: "task", ticket: TICKET }, text: "проверь правку двери" });
  });

  it("поручение вернулось поручившей видом result — её собственную задачу родителя оно не открывает и не меняет, кому она задаёт вопросы", async () => {
    await family();
    await st!.turn(KID, [], "трафик чист");
    await until(() => got(BOSS).length === 1, "итог прежней задачи у родителя");
    const long = "ответ ".repeat(2_000).trim();
    expect((await notice("result", long, "helper@server")).ok).toBe(true);
    await until(() => got(KID).length === 2, "возврат у поручившей");
    // ответ приходит целиком
    expect(got(KID)[1]).toBe(`<fleet from="helper@server" kind="result" ticket="${TICKET}">\n${long}\n</fleet>`);
    void st!.proc(KID).ask("AskUserQuestion", QUESTION, "toolu_q1");
    await until(() => got(BOSS).some((x) => x.includes('kind="question"')), "вопрос у того, кто дал ей задачу");
    expect(got(BOSS).filter((x) => x.includes('kind="result"'))).toHaveLength(1);
  });

  it("адресат остановлен — отказ: поручение останется у того, кто его давал", async () => {
    await family();
    expect((await st!.request("session.stop", { to: KID }, PULT)).ok).toBe(true);
    await until(() => st!.kernel.sessions.get(KID)?.state === "stopped", "остановлена");
    expect(await notice("task", "проверь", BOSS)).toMatchObject({ ok: false, error: "stopped" });
  });
});

// Что дочь сама говорит родителю. Уйдёт вместе с этим, когда разговор родителя с дочерью заменит «поручение».
describe("родитель и дочь: вопрос и весть родителю", () => {
  // чьё: устав — «AskUserQuestion … получает его тот, кто дал задачу»; первый ответ выигрывает
  it("дочь спросила — вопрос с номером у родителя, давшего задачу; письмо соседки адресата не меняет; ответ родителя дошёл дочери", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("boss", {}, PULT);
    await st.open("kid", { parent: BOSS }, PULT);
    // открыл дочь человек, задачу дал родитель, последней писала соседка
    await st.request("message", { to: KID, text: "проверь трафик" }, BOSS);
    await st.request("message", { to: KID, text: "я рядом" }, "peer@server");
    await until(() => got(KID).length === 2, "задача и письмо у дочери");
    const answer = st.proc(KID).ask("AskUserQuestion", QUESTION, "toolu_q1");
    await until(() => got(BOSS).length, "вопрос у родителя");
    expect(got(BOSS)).toEqual([`<fleet from="${KID}" kind="question" ask="toolu_q1">\nКакую ветку смотреть?\n· main\n· release\n</fleet>`]);
    expect((await st.request("answer", { to: KID, ask: "toolu_q1", answer: "release" }, BOSS)).ok).toBe(true);
    expect(await answer).toMatchObject({ behavior: "allow", updatedInput: { answers: { "Какую ветку смотреть?": "release" } } });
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
});
