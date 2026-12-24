// Ключ кэша с архивами программ машины — шагу CI: node tools/build/key.mjs. Правило ключа — tools/build/programs.mjs, cacheKey.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cacheKey } from "./programs.mjs";

const key = cacheKey(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `key=${key}\n`);
console.log(key);
