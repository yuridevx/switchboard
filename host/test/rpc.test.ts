// Соединение движков agy и Codex: порядок шагов и готовности.
import { describe, expect, it } from "vitest";
import { connect } from "../src/core/engine/rpc.ts";

describe("соединение JSON-RPC движка", () => {
  // чьё: факт 22 дек. — поезд 9, host · windows: номер треда Codex пришёл ядру после «готов», память и режим запомнили временный номер, и новый
  // процесс получил их вторым разом. Сколько бы шагов ни стояло в очереди, готовность — за ними
  it("«готов» — когда ядро разобрало всё, что движок отдал до этого; процесс вышел — готовность не висит", async () => {
    let leave = () => {};
    const hold = { stdin: { write() {}, end() {} }, exited: new Promise((r) => (leave = () => r({ code: 0, signal: null, stderr: "" }))) };
    const conn = connect(hold as never, "стенд", { answered: () => false, answer() {}, mark() {} }, { note() {}, ask: async () => null, done() {}, fail() {}, kept: {}, state: () => undefined, busy: () => false, words: () => [] });
    const seen: string[] = [];
    const read = (async () => { for await (const step of conn.steps()) seen.push(step.conversation ?? "шаг"); })();
    const opened = (async () => {
      await Promise.resolve();
      for (let i = 0; i < 9; i++) conn.emit({});
      conn.emit({ conversation: "тред" });
      return true;
    })();
    expect(await conn.ready(opened)).toBe(true);
    expect(seen.at(-1)).toBe("тред");
    leave();
    await read;
    expect(await conn.ready(Promise.resolve(true))).toBe(true);
  });
});
