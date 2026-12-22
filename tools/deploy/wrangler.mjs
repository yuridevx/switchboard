// wrangler с токеном Cloudflare из ~/.switchboard-dev/v2-cloudflare.secret: токен идёт окружением, не аргументом.
// node tools/deploy/wrangler.mjs <пакет> <аргументы wrangler…>; stdin передаётся дальше (для `secret put`).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareFile, readEnv } from "../dev.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const env = { ...process.env, ...readEnv(cloudflareFile) };
const [pkg, ...args] = process.argv.slice(2);
const r = spawnSync("npx", ["wrangler", ...args], { cwd: path.join(root, pkg), env, stdio: "inherit", shell: true });
process.exit(r.status ?? 1);
