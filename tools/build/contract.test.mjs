// Порождённый Go договора свеж: то, что лежит в keeper/wire/, — ровно то, что генератор даёт из нынешнего описания.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { generate, generateTest } from "./contract.mjs";
import { GO, z } from "../../protocol/src/index.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");

test("порождённый Go не отстал от описания договора", () => {
  assert.equal(read("keeper/wire/wire_gen.go"), generate(GO), "запусти node tools/build/contract.mjs");
  assert.equal(read("keeper/wire/wire_gen_test.go"), generateTest(GO), "запусти node tools/build/contract.mjs");
});

test("форма, которой в Go нет, — ошибка с именем поля, а не догадка", () => {
  const bad = { ...GO, structs: { Odd: z.object({ ratio: z.number() }) }, enums: {}, names: {} };
  assert.throws(() => generate(bad), /WireOddRatio: число без z\.int\(\)/);
  assert.throws(() => generate({ ...bad, structs: { Odd: z.object({ any: z.unknown() }) } }), /WireOddAny: форма unknown/);
  assert.throws(() => generate({ ...GO, names: { ProcFile: { of: "ProcRecord", files: { lock: "{id}.{programs}.lock" } } } }), /WireProcFileLock: поле programs в имени файла/);
});
