// Секреты служб v2 из файлов ~/.switchboard-dev: ключи R2 и ключ VAPID. Значения идут в wrangler через stdin.
// node tools/deploy/secrets.mjs · SB2_VAPID_NEW=1 — выпустить ключ VAPID, когда в файле его нет (первый запуск флота)
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareFile, dev, fleetSecretFile, readEnv } from "../dev.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = dev;
const read = (f) => readEnv(path.join(dir, f));
const cf = readEnv(cloudflareFile);
// Ключ VAPID и SB2_CH_* — из файла секретов флота (v2-fleet.secret). SB2_ENV=prod — прод: v2-prod.secret, пользователь ClickHouse прода, wrangler --env prod
const prod = process.env.SB2_ENV === "prod";
let fleet = readEnv(fleetSecretFile);

if (!fleet.SB2_VAPID_PRIVATE) {
  // секрет службы прочесть нельзя: есть ли у неё ключ, отсюда не узнать, а новый ключ делает негодными все подписки устройств
  if (process.env.SB2_VAPID_NEW !== "1") {
    console.error(`ключ VAPID не задан в файле ${fleetSecretFile} — перевыпуск сломает подписки; SB2_VAPID_NEW=1 чтобы выпустить`);
    process.exit(1);
  }
  const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey));
  fs.appendFileSync(fleetSecretFile, "SB2_VAPID_PRIVATE=" + jwk + "\n", { mode: 0o600 });
  fleet = readEnv(fleetSecretFile);
}

const secrets = {
  R2_ACCOUNT_ID: cf.CLOUDFLARE_ACCOUNT_ID,
  R2_ACCESS_KEY_ID: cf.R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: cf.R2_SECRET_ACCESS_KEY,
  VAPID_PRIVATE: fleet.SB2_VAPID_PRIVATE,
};
for (const k of ["CH_URL", "CH_USER", "CH_PASSWORD"]) if (fleet["SB2_" + k]) secrets[k] = fleet["SB2_" + k];
// ClickHouse старой системы (слово пользователя 10 нояб. 2026: «бери старый»): тестовый пользователь, свои таблицы sb2_
const oldCh = path.join(dir, "clickhouse.env");
if (!secrets.CH_URL && fs.existsSync(oldCh)) {
  const ch = read("clickhouse.env");
  Object.assign(secrets, { CH_URL: fleet.SB2_CH_URL ?? "https://ch.pfarm.app", CH_USER: prod ? ch.CH_USER_PROD : ch.CH_USER_TEST, CH_PASSWORD: prod ? ch.CH_PASSWORD_PROD : ch.CH_PASSWORD_TEST, CH_ACCESS_ID: ch.CH_ACCESS_ID, CH_ACCESS_SECRET: ch.CH_ACCESS_SECRET });
}

const r = spawnSync(process.execPath, [path.join(here, "wrangler.mjs"), "services", "secret", "bulk", ...(prod ? ["--env", "prod"] : [])], { input: JSON.stringify(secrets), stdio: ["pipe", "inherit", "inherit"] });
console.log("секреты служб:", Object.keys(secrets).join(", "));
process.exit(r.status ?? 1);
