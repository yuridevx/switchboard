// Отказ флота на экране — словами человека, причина — словами флота; кода протокола в них нет.
import { CallError } from "@sb/protocol";
import { expect, test } from "vitest";
import { sayError } from "./api.ts";

test("негодное приглашение названо словами: и чужого вида, и просроченное", () => {
  expect(sayError(new CallError("bad_input", "приглашение не того вида"))).toBe("Ввод не подходит: приглашение не того вида");
  expect(sayError(new CallError("bad_invite", undefined))).toBe("Приглашение не принято");
});
