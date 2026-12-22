// Обработчик привязан к запросу договора: имя, ввод и ответ — из определения запроса, а не из строки и типа руками.
import { filesGet, ledgerRead } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { handlersOf } from "./entrance.ts";
import { handle } from "./env.ts";

describe("обработчик по определению запроса", () => {
  it("имя обработчика — имя запроса договора: вход находит его по этому имени", () => {
    const run = async () => ({ url: "u" });
    const all = handlersOf([{ name: "files", handlers: [handle(filesGet, run)] }]);
    expect([...all.keys()]).toEqual(["files.get"]);
    expect(all.get("files.get")).toMatchObject({ module: "files" });
  });

  // проверяет компилятор (tsc служб): строка под @ts-expect-error, которая перестала быть ошибкой, сама становится ошибкой
  // oxlint-disable-next-line vitest/expect-expect
  it("ввод и ответ не по схеме запроса не компилируются", () => {
    // поле, которого нет в схеме ввода
    // @ts-expect-error
    handle(filesGet, async (i) => ({ url: i.path }));
    // поле ввода не того типа
    // @ts-expect-error
    handle(ledgerRead, async (i) => ({ events: [], more: i.limit === "все" }));
    // ответ без поля схемы
    // @ts-expect-error
    handle(filesGet, async () => ({}));
    // ответ с полем не того типа
    // @ts-expect-error
    handle(ledgerRead, async () => ({ events: [], more: 1 }));
  });
});
