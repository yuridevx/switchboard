// Слово отказа без перевода не собирается: сверяет компилятор, строки «ts-expect-error» краснеют в проверке типов, если он перестал.
import { expect, it } from "vitest";
import { fail, Refusal } from "./frame.ts";
import { sayWord } from "./refusals.ts";

it("слово отказа — из таблицы; пришедшее по проводу идёт как есть", () => {
  // @ts-expect-error слова в таблице нет
  void new Refusal("no_such_word");
  // @ts-expect-error слова в таблице нет
  void fail("1", "no_such_word");
  const wire: string = "newer_word";
  expect([new Refusal(wire).word, fail("1", wire).error]).toEqual([wire, wire]);
  expect([sayWord("offline"), sayWord(wire), sayWord()]).toEqual(["Машина не на связи", wire, ""]);
});
