// Слово отказа без перевода не собирается: сверяет компилятор, строки «ts-expect-error» краснеют в проверке типов, если он перестал.
import { expect, it } from "vitest";
import { CallError, sayError } from "./client.ts";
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

// чьё: приёмка code-trim — вторая страница называла обрыв своей связи отказом машины
it("ошибка запроса — словами; обрыв своей связи отличён от машины не на связи", () => {
  const say = (word: string, why?: string, spans?: []) => sayError(new CallError(word, why, undefined, spans));
  expect(say("offline", "fetch failed")).toBe("Нет связи с флотом");
  expect(say("offline", "laptop не на связи", [])).toBe("Машина не на связи: laptop не на связи");
  expect(say("bad_invite")).toBe("Приглашение не принято");
  // чьё: отказы людям на рабочем флоте 17–24 дек. 2026 — причина для машин человеку ничего не говорила
  for (const [word, why] of [["old_workshop", 'roles.crowd: Unrecognized key: "pieces"'], ["records_failed", "Internal error while starting up Durable Object storage"], ["module_failed", "Network connection lost."]] as const) expect(say(word, why, [])).not.toMatch(/[a-z]/i);
});
