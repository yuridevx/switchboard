// Настройки разработки вне репо (~/.switchboard-dev): один разбор для всех скриптов v2.
// SB2_DEV — другая папка настроек той же формы: её ставит флот в коробке (tools/box/box.mjs).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const dev = process.env.SB2_DEV ?? path.join(os.homedir(), ".switchboard-dev");
/** Файл вида КЛЮЧ=значение; строки с # и без = пропускаются; файла нет — пусто. */
const readEnv = (file) => (fs.existsSync(file) ? Object.fromEntries(fs.readFileSync(file, "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()])) : {});
/** Ключи: значение из окружения раньше файла — так их отдаёт сейф (`sb secret run имя -- команда`). */
export const readSecret = (file) => ({ ...readEnv(file), ...process.env });
const name = process.env.SB2_ENV === "prod" ? "v2-prod" : "v2-fleet";
/** Файл настроек флота — только адреса: тестовый по умолчанию; SB2_ENV=prod — прод (v2-prod.env). Его читают все, вывести его целиком безопасно. */
export const fleetEnvFile = path.join(dev, name + ".env");
/** Секреты флота — своим файлом (v2-fleet.secret, v2-prod.secret): их читают двое, tools/fleet/boot.ts и tools/deploy/secrets.mjs. Файл не выводить. */
export const fleetSecretFile = path.join(dev, name + ".secret");
export const fleetEnv = readEnv(fleetEnvFile);
/** Токен Cloudflare и ключи R2: SB2_CLOUDFLARE_ENV — другой файл той же формы. Файл не выводить: этим токеном меняют и дев-флот, и прод. */
export const cloudflareFile = process.env.SB2_CLOUDFLARE_ENV ?? path.join(dev, "v2-cloudflare.secret");
/** Флот в коробке: его адрес — этот компьютер. На такой флот сборка идёт только под систему этого компьютера. */
export const local = () => /^http:\/\/127\.0\.0\.1[:/]/.test(fleetEnv.SB2_BASE ?? "");
/** Имя флота: у коробки своё на прогон и лежит в её настройках (SB2_FLEET), в командах она — box. */
export const fleetName = (named) => fleetEnv.SB2_FLEET ?? named;
/** Файл пропуска устройства флота в настройках разработки и сам пропуск (SB2_PASS раньше файла): путь знает только это место. */
export const passFile = (fleet, device) => path.join(dev, `v2-${fleetName(fleet)}-${device}.pass`);
export const pass = (fleet, device) => process.env.SB2_PASS ?? fs.readFileSync(passFile(fleet, device), "utf8").trim();
