// Войти в аккаунт Antigravity и записать вход ключом флота: node tools/fleet/key-gemini.ts <флот> <устройство> <почта — имя ключа>
// Вход делает сам agy — родной вход Google в браузере — в своей временной папке данных: вход флота не занимает место личного входа человека.
// Запускать на Linux или в WSL: там вход agy — файл в его папке данных (на Windows он лежит в хранилище ОС, оттуда его не взять).
// В ключ идёт вход agy: refresh-токен и клиент входа Google, которым он выдан, — номер клиента называет сам Google по токену, секрет клиента
// зашит в программе agy рядом с номером. Служба ключей сразу меняет вход у Google (негодный не запишется) и дальше обновляет его сама.
// Значения не печатаются и не идут через аргументы; папка входа удаляется. Второй вход того же аккаунта — второй ключ под другим именем.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApi, GEMINI, httpTransport, keysSet, resourceName } from "@sb/protocol";
import { dev, fleetEnv, pass } from "../dev.mjs";

const [fleet = "test", device = "cli", mail] = process.argv.slice(2);
if (!mail) throw new Error("назовите почту аккаунта: node tools/fleet/key-gemini.ts <флот> <устройство> <почта>");
if (process.platform === "win32") throw new Error("на Windows вход agy лежит в хранилище ОС — запустите инструмент в WSL или на Linux");
const key = pass(fleet, device);
/** Файл agy: SB_AGY или команда из PATH. */
const agy = process.env.SB_AGY ?? spawnSync("which", ["agy"], { encoding: "utf8" }).stdout.trim();
if (!agy) throw new Error("agy не найден: поставьте его (https://antigravity.google/cli/install.sh) или назовите файл в SB_AGY");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "sb2-gemini-"));
try {
  const data = path.join(home, "gemini");
  // без D-Bus вход ложится файлом в папку данных, а не в связку ключей человека
  const { DBUS_SESSION_BUS_ADDRESS: _dbus, ...env } = process.env;
  // адрес входа и его слова — человеку: вход в браузере делает он
  const login = spawnSync(agy, ["acp", "--login", "--gemini-dir", data], { stdio: "inherit", env: { ...env, HOME: home, AGY_CLI_DISABLE_AUTO_UPDATE: "true" } });
  if (login.status !== 0) throw new Error(`agy вышел с кодом ${login.status}: вход не сделан`);
  const file = path.join(data, "antigravity-cli", "antigravity-oauth-token");
  if (!fs.existsSync(file)) throw new Error("файла входа agy нет: вход не сделан или лёг в связку ключей системы");
  const token = (JSON.parse(fs.readFileSync(file, "utf8")) as { token?: { access_token?: string; refresh_token?: string } }).token;
  if (!token?.refresh_token || !token.access_token) throw new Error("в файле входа agy нет refresh-токена: вход не через аккаунт Google");

  // клиент входа: номер — у Google по токену доступа; секрет — тот из зашитых в программу agy, с которым Google принимает обмен этого входа
  // (клиентов в agy два, секретов три — опыт 2 дек.: по соседству в файле пару не узнать)
  const form = (fields: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
  const info = (await (await fetch("https://oauth2.googleapis.com/tokeninfo", form({ access_token: token.access_token }))).json()) as { azp?: string; aud?: string; email?: string };
  const client = info.azp ?? info.aud;
  if (!client) throw new Error("Google не назвал клиента входа по токену доступа");
  const candidates = [...new Set([...fs.readFileSync(agy).toString("latin1").matchAll(/GOCSPX-[A-Za-z0-9_-]{28}/g)].map((m) => m[0]))];
  let secret: string | undefined;
  for (const candidate of candidates) {
    const r = await fetch("https://oauth2.googleapis.com/token", form({ client_id: client, client_secret: candidate, grant_type: "refresh_token", refresh_token: token.refresh_token }));
    if (r.ok) {
      secret = candidate;
      break;
    }
  }
  if (!secret) throw new Error(`Google не принял обмен входа ни с одним из ${candidates.length} секретов клиента в программе agy: версия agy устроена иначе`);

  await createApi(httpTransport({ base: fleetEnv.SB2_BASE!, key })).call(keysSet, { name: resourceName(GEMINI, mail), protocol: GEMINI, value: JSON.stringify({ refresh_token: token.refresh_token, client_id: client, client_secret: secret }) });
  console.log(`аккаунт ${resourceName(GEMINI, mail)} записан: вид gemini, вход принят${info.email && info.email !== mail ? ` (вход сделан под ${info.email})` : ""}`);
} finally {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
}
