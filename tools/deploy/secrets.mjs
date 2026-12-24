// Секреты служб v2 из окружения или файлов ~/.switchboard-dev: ключи R2, ключ VAPID и SB2_CH_*. Значения идут в wrangler через stdin.
// node tools/deploy/secrets.mjs · SB2_VAPID_NEW=1 — выпустить ключ VAPID, когда его нет ни в окружении, ни в файле (первый запуск флота)
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareFile, fleetSecretFile, readSecret } from "../dev.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const cf = readSecret(cloudflareFile);
// SB2_ENV=prod — прод: v2-prod.secret, wrangler --env prod
const prod = process.env.SB2_ENV === "prod";
let fleet = readSecret(fleetSecretFile);

if (!fleet.SB2_VAPID_PRIVATE) {
  // секрет службы прочесть нельзя: есть ли у неё ключ, отсюда не узнать, а новый ключ делает негодными все подписки устройств
  if (process.env.SB2_VAPID_NEW !== "1") {
    console.error(`ключа VAPID нет ни в окружении, ни в файле ${fleetSecretFile} — перевыпуск сломает подписки; SB2_VAPID_NEW=1 чтобы выпустить`);
    process.exit(1);
  }
  const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey));
  fs.appendFileSync(fleetSecretFile, "SB2_VAPID_PRIVATE=" + jwk + "\n", { mode: 0o600 });
  fleet = readSecret(fleetSecretFile);
}

const secrets = {
  R2_ACCOUNT_ID: cf.CLOUDFLARE_ACCOUNT_ID,
  R2_ACCESS_KEY_ID: cf.R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: cf.R2_SECRET_ACCESS_KEY,
  VAPID_PRIVATE: fleet.SB2_VAPID_PRIVATE,
};
for (const k of ["CH_URL", "CH_USER", "CH_PASSWORD"]) if (fleet["SB2_" + k]) secrets[k] = fleet["SB2_" + k];

const r = spawnSync(process.execPath, [path.join(here, "wrangler.mjs"), "services", "secret", "bulk", ...(prod ? ["--env", "prod"] : [])], { input: JSON.stringify(secrets), stdio: ["pipe", "inherit", "inherit"] });
console.log("секреты служб:", Object.keys(secrets).join(", "));
process.exit(r.status ?? 1);
