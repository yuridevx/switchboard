// wrangler с токеном Cloudflare из окружения или ~/.switchboard-dev/v2-cloudflare.secret: токен идёт окружением, не аргументом.
// node tools/deploy/wrangler.mjs <пакет> <аргументы wrangler…>; stdin передаётся дальше (для `secret put`).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareFile, readSecret } from "../dev.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const [pkg, ...args] = process.argv.slice(2);
const r = spawnSync("npx", ["wrangler", ...args], { cwd: path.join(root, pkg), env: readSecret(cloudflareFile), stdio: "inherit", shell: true });
process.exit(r.status ?? 1);
