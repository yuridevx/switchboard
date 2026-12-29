// Действия над живой сессией (session.call): ответ харнеса приводит к форме договора и сверяет движок.
// Источник свойств — тикет «session.call: форма ответа по методу»; ответы SDK — запись с настоящего процесса claude (stand/sdk-replies.json).
import { CALL_REPLY, type SdkMethod } from "@sb/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { stand, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const PULT = "pult~yuri@example.com";
const CS = "site@laptop";
const call = (method: string, args?: unknown) => st!.request("session.call", { to: CS, method, ...(args === undefined ? {} : { args }) }, PULT);

/** Десять методов с данными: аргументы и то, что в ответе видно из записи. */
const WITH_DATA: Array<[SdkMethod, unknown, unknown]> = [
  ["contextUsage", undefined, { used: 10682, max: 1000000, parts: expect.arrayContaining([{ name: "Системная подсказка", tokens: 1104 }, { name: "Инструменты MCP вне окна", tokens: 15884 }, { name: "Свободно", tokens: 956318 }]) }],
  ["mcpStatus", undefined, [{ name: "fleet", status: "connected", tools: expect.any(Number) }]],
  ["permissionRules", undefined, []],
  ["hooks", undefined, []],
  ["agents", undefined, expect.arrayContaining([expect.objectContaining({ name: "Explore", about: expect.any(String) })])],
  ["commands", undefined, expect.arrayContaining([{ name: "design", about: expect.any(String), hint: "consent | revoke" }])],
  ["status", undefined, { rows: expect.arrayContaining([{ label: "Версия", value: "2.1.332" }, { label: "MCP", value: "1 подключено · /mcp" }]) }],
  ["taskOutput", ["bf0movqmu"], { text: "stroka-odin\nstroka-dva\n", total: 23, truncated: false }],
  ["sideQuestion", ["Ответь одним словом: да"], { text: "ок" }],
  ["mcpAuthenticate", ["fleet"], { url: expect.stringContaining("/consent?") }],
];

/** Семь методов без данных. */
const EMPTY: Array<[SdkMethod, unknown]> = [["tasks", ["t1"]], ["taskStop", ["t1"]], ["mcpToggle", ["github", false]], ["mcpReconnect", ["github"]], ["interrupt", undefined], ["compact", undefined], ["restart", undefined]];

describe("session.call: форма ответа по методу", () => {
  it("у каждого из 17 методов договора своя форма: десять с данными и семь пустых", () => {
    expect(Object.keys(CALL_REPLY).sort()).toEqual([...WITH_DATA.map(([m]) => m), ...EMPTY.map(([m]) => m)].sort());
  });

  it("ответ настоящего SDK по каждому из десяти методов с данными после приведения проходит форму договора", async () => {
    st = await stand();
    await st.open("site");
    for (const [method, args, seen] of WITH_DATA) {
      const r = await call(method, args);
      expect(r, method).toMatchObject({ ok: true });
      expect(CALL_REPLY[method].safeParse(r.result).success, method).toBe(true);
      expect(r.result, method).toEqual(seen);
    }
  });

  it("методы без данных отвечают пустой формой, что бы ни вернул SDK", async () => {
    st = await stand();
    const { q } = await st.open("site");
    (q as any).backgroundTasks = async () => true;
    for (const [method, args] of EMPTY) expect((await call(method, args)).result, method).toEqual({});
  });

  it("части контекста: строка SDK без названия в таблице идёт под своим номером, пустые строки не идут", async () => {
    st = await stand();
    const { q } = await st.open("site");
    (q as any).getContextUsage = async () => ({ totalTokens: 5, maxTokens: 10, categories: [{ id: "new_row", name: "New row", tokens: 5 }, { id: "messages", name: "Messages", tokens: 0 }] });
    expect((await call("contextUsage")).result).toEqual({ used: 5, max: 10, parts: [{ name: "new_row", tokens: 5 }] });
  });

  it("строки состояния готовы для показа: адреса соседа нет", async () => {
    st = await stand();
    const { q } = await st.open("site");
    (q as any).getStatus = async () => ({ sections: [{ rows: [{ label: "Version", value: "2.1.332" }, { label: "Peer address", value: "x" }, { label: "Unknown", value: 7 }] }] });
    expect((await call("status")).result).toEqual({ rows: [{ label: "Версия", value: "2.1.332" }, { label: "Unknown", value: "7" }] });
  });

  it("Claude не ответил на вопрос сбоку — ответ без текста, не отказ", async () => {
    st = await stand();
    const { q } = await st.open("site");
    (q as any).askSideQuestion = async () => null;
    expect(await call("sideQuestion", ["?"])).toMatchObject({ ok: true, result: {} });
  });

  it("ответ харнеса мимо формы — отказ sdk_error с именем поля и строка журнала", async () => {
    st = await stand();
    const { q } = await st.open("site");
    (q as any).getTaskOutput = async () => ({ output: "x", truncated: false });
    const r = await call("taskOutput", ["t1"]);
    expect(r).toMatchObject({ ok: false, error: "sdk_error" });
    expect(String(r.why)).toContain("поле total");
    expect(st.journal().some((l) => l.msg === "request" && l.word === "sdk_error" && String(l.why).includes("поле total"))).toBe(true);
  });

  // чьё: рабочий флот 20 дек. 2026 — работа кончилась, пока вывод открывали; страница узнаёт это по слову, а не по фразе Claude Code
  it("вывод конченной работы — отказ not_found, как у Codex; прочая ошибка Claude — sdk_error", async () => {
    st = await stand();
    const { q } = await st.open("site");
    (q as any).getTaskOutput = async () => { throw new Error("get_task_output: no shell or Monitor task with that task_id in this session"); };
    expect(await call("taskOutput", ["t1"])).toMatchObject({ ok: false, error: "not_found" });
    (q as any).getTaskOutput = async () => { throw new Error("get_task_output: task_id must be a string"); };
    expect(await call("taskOutput", ["t1"])).toMatchObject({ ok: false, error: "sdk_error" });
  });

  it("метода нет у процесса Claude — отказ not_supported с именем метода", async () => {
    st = await stand();
    const { q } = await st.open("site");
    (q as any).getStatus = undefined;
    const r = await call("status");
    expect(r).toMatchObject({ ok: false, error: "not_supported" });
    expect(String(r.why)).toContain("getStatus");
  });
});
