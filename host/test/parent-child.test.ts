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
  it("задача ждала у процесса дочери, Host подменили — второй раз она не пришла; в разговоре она одна", async () => {
    await family();
    const proc = st!.proc(KID);
    await swap();
    await st!.settle(KID);
    expect(st!.proc(KID)).toBe(proc);
    expect(got(KID)).toEqual([`<fleet from="${BOSS}" kind="message">\nпроверь трафик\n</fleet>`]);
    await st!.turn(KID, [], "трафик чист");
    expect(st!.talk().filter((r) => r.kind === "in" && r.session === KID)).toMatchObject([{ from: BOSS, tag: { kind: "message" }, text: "проверь трафик" }]);
  });

  // чьё: устав — «AskUserQuestion … получает его человек, который дал задачу»; после перезапуска модуль поднимает своё из хранилища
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

describe("вопрос дочери, которой задачу дала сессия", () => {
  // чьё: договор поручения, «Правила машины» — вопрос сессии словами, а не встроенным вопросом
  it("встроенный вопрос отказан словами: кого спросить; вопроса в строке нет, родителю и человеку ничего не ушло", async () => {
    await family();
    expect(await st!.proc(KID).ask("AskUserQuestion", QUESTION, "toolu_q1")).toMatchObject({ behavior: "deny", message: expect.stringContaining(`спроси ${BOSS} сам`) });
    await st!.settle(BOSS);
    expect([got(BOSS), st!.services.of("reach.send"), (st!.link.rows(KID).at(-1)!.row as { ask?: unknown }).ask ?? null]).toEqual([[], [], null]);
  });

  // чьё: договор поручения — задачу ставит запрос notice; ответ на задачу адресата вопросов не меняет
  it("задачу дал человек, пришёл ответ другой сессии — вопрос по-прежнему у человека; дала задачу сессия — отказ", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("kid", {}, PULT);
    expect((await st.request("notice", { to: KID, kind: "result", text: "готово" }, BOSS)).ok).toBe(true);
    void st.proc(KID).ask("AskUserQuestion", QUESTION, "toolu_q2");
    expect(await until(() => st!.services.of("reach.send")[0], "зов человека")).toMatchObject({ to: "~yuri@example.com", ask: "toolu_q2" });
    expect((await st.request("notice", { to: KID, kind: "task", text: "проверь трафик" }, BOSS)).ok).toBe(true);
    expect(await st.proc(KID).ask("AskUserQuestion", QUESTION, "toolu_q3")).toMatchObject({ behavior: "deny", message: expect.stringContaining(BOSS) });
  });
});
