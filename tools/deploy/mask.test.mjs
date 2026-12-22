// Эталоны маски почт выкладки. чьё: находка code-chief 22 дек. — журнал выкладки открыт всем и печатал аккаунты почтами людей.
import assert from "node:assert/strict";
import { test } from "node:test";
import { masksOf } from "./mask.mjs";

test("под маску идут имена аккаунтов целиком, почты в них и почты людей — где бы в ответе флота ни стояли; остальное — нет", () => {
  const keys = { keys: [{ name: "claude/anna.ex@mail-one.com", protocol: "claude" }, { name: "orca", protocol: "openai", base: "https://api.orca.example/v1" }], pools: [{ name: "ночной", accounts: ["gemini/oleg@mail-two.org"] }] };
  const people = { people: [{ person: "~yuri@mail-one.com" }, { person: "~owner@fleet.test" }], projects: [{ id: "site", members: ["~anna.ex@mail-one.com"] }] };
  assert.deepEqual(masksOf(keys, people).filter((m) => !m.includes("%")).sort(), ["anna.ex@mail-one.com", "claude/anna.ex@mail-one.com", "gemini/oleg@mail-two.org", "oleg@mail-two.org", "yuri@mail-one.com"].sort());
  // в адресе страницы почта записана иначе
  assert.ok(masksOf(keys).includes("claude%2Fanna.ex%40mail-one.com"));
  // короткое — часть длинного: длинное закрывается раньше
  const got = masksOf(keys, people);
  assert.ok(got.indexOf("claude/anna.ex@mail-one.com") < got.indexOf("anna.ex@mail-one.com"));
});
