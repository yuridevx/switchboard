// Эталон «ключ берётся из окружения раньше файла»: node tools/test/run.mjs tools. Чьё: принятый дизайн сейфа (page/d-secrets) — ключи уходят из папки настроек в сейф.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const code = `const m = await import(${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "../dev.mjs")).href)});
console.log(JSON.stringify([m.readSecret(m.cloudflareFile).CLOUDFLARE_API_TOKEN, m.readSecret(m.fleetSecretFile).SB2_BOOT, m.pass("test", "cli")]));`;
/** Что скрипт выкладки прочтёт при такой папке настроек и таком окружении. */
const keys = (SB2_DEV, env = {}) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", code], { env: { PATH: process.env.PATH, SB2_DEV, ...env }, encoding: "utf8" }));

test("ключ из окружения раньше файла; папки с ключами может не быть", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dev-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.writeFileSync(path.join(dir, "v2-cloudflare.secret"), "CLOUDFLARE_API_TOKEN=file-cf\n");
  fs.writeFileSync(path.join(dir, "v2-fleet.secret"), "SB2_BOOT=file-boot\n");
  fs.writeFileSync(path.join(dir, "v2-test-cli.pass"), "file-pass\n");
  const safe = { CLOUDFLARE_API_TOKEN: "safe-cf", SB2_BOOT: "safe-boot", SB2_PASS: "safe-pass" };
  assert.deepEqual(keys(dir), ["file-cf", "file-boot", "file-pass"]);
  assert.deepEqual(keys(dir, safe), ["safe-cf", "safe-boot", "safe-pass"]);
  assert.deepEqual(keys(path.join(dir, "нет"), safe), ["safe-cf", "safe-boot", "safe-pass"]);
});
