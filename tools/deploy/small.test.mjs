// Эталоны «мелкий ли поезд»: node tools/test/run.mjs tools. Чьё: слово code-chief 24 дек. 2026 — признаки немелкого поезда меняются только на приёмке
// (code-triage). Снять признак или сузить его — покраснеет здесь, и правка эталона видна приёмке рядом с правкой списка.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { reasons } from "./small.mjs";

/** Настоящие выкладки: пара коммитов и файлы рабочего кода, изменённые между ними, — сняты git diff один раз. */
const trains = fs.readFileSync(path.join(import.meta.dirname, "small.trains.txt"), "utf8").split("== ").slice(1).map((x) => x.trim().split("\n")).map(([pair, ...files]) => ({ pair, files }));
const names = (files, lines = []) => reasons(files, () => lines).map((r) => r.name);

test("пять выкладок 23 дек.: страничная — мелкая, четыре другие — нет, и причины названы", () => {
  assert.deepEqual(Object.fromEntries(trains.map(({ pair, files }) => [pair, names(files)])), {
    "fc55387e 84708578": [],
    "ea07a75cd 6dca29a57": ["данные", "договор", "выкладка"],
    "6dca29a57 211e1d4c": ["выкладка"],
    "211e1d4c e9fe42f53": ["данные", "договор", "служба машины", "память проекта", "выкладка"],
    "e9fe42f53 e21c48ee2": ["данные", "договор", "инструменты и инструкции", "платформа", "вход во флот", "вход аккаунтов", "память проекта", "выкладка"],
  });
});

test("каждый признак задевает свой файл", () => {
  const by = {
    "host/src/core/store.ts": "данные",
    "services/src/records.ts": "данные",
    "services/src/r2.ts": "данные",
    "services/src/entrance.ts": "вход во флот",
    "services/src/oauth.ts": "вход во флот",
    "protocol/src/contracts/session.ts": "договор",
    "protocol/src/frame.ts": "договор",
    "protocol/src/define.ts": "договор",
    "protocol/src/transcript.ts": "договор",
    "services/src/modules/mcp/guide.ts": "инструменты и инструкции",
    "keeper/keeper.go": "служба машины",
    "platform/src/fleet.ts": "платформа",
    "services/src/modules/keys/login.ts": "вход аккаунтов",
    "memory/core/src/message.ts": "память проекта",
    "host/src/modules/memory/memory.ts": "память проекта",
    "tools/deploy/small.mjs": "выкладка",
    "tools/build/build.mjs": "выкладка",
    ".github/workflows/deploy.yml": "выкладка",
    "package-lock.json": "программы",
    "host/package.json": "программы",
  };
  for (const [file, name] of Object.entries(by)) assert.deepEqual(names([file]), [name], file);
  assert.deepEqual(names(["tools/build/programs.mjs"]), ["выкладка", "программы"]);
});

test("файл сам по себе не признак, а изменённая строка в нём — признак: таблица, схема, стирание строк и файлов, описание инструмента", () => {
  const file = "services/src/modules/archive/archive.ts";
  assert.deepEqual(names([file], ["+  const n = 1;"]), []);
  for (const line of ['+  "CREATE TABLE IF NOT EXISTS swaps (name TEXT)",', '-  "CREATE INDEX i ON t (a)",', "+ALTER TABLE points ADD x", "-  DROP TABLE refs", '-  "DELETE FROM refs WHERE sid = ?",', "+  schema: 7,", "+const erasing = true;"]) assert.deepEqual(names([file], [line]), ["данные"], line);
  assert.deepEqual(names(["protocol/src/contracts/fleet.ts"], ['+  tool: "Картина флота",']), ["договор", "инструменты и инструкции"]);
});

test("строки спрашиваются только у файлов, где они что-то значат: страница с теми же словами — мелкая", () => {
  assert.deepEqual(reasons(["web/src/screens/Work.tsx", "proxy/src/main.ts"], () => assert.fail("строк страницы и посредника не читаем")), []);
});
