// Данные страницы «API» прототипа свежи: файл в репо — ровно то, что генератор даёт из нынешнего договора.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { FILE, generate } from "./docs-contract.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("договор страницы «API» прототипа не отстал от protocol", () => {
  assert.ok(fs.readFileSync(path.join(root, FILE), "utf8") === generate(), "запусти node tools/build/docs-contract.mjs");
});
