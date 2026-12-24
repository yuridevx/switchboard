// Завести флот и получить первый пропуск админа: node tools/fleet/boot.ts <флот> <~почта> [имя устройства]
// Адреса платформы (SB2_PLATFORM) и флота (SB2_BASE) — из ~/.switchboard-dev/v2-fleet.env, секрет SB2_BOOT — из окружения или v2-fleet.secret; пропуск пишется в ~/.switchboard-dev/v2-<флот>-<устройство>.pass.
import fs from "node:fs";
import { isReply, parseFrame } from "@sb/protocol";
import { fleetEnv, fleetSecretFile, passFile, readSecret } from "../dev.mjs";

const [fleet, person, device = "cli"] = process.argv.slice(2);
if (!fleet || !person) throw new Error("нужно: <флот> <~почта> [устройство]");
const platform = fleetEnv.SB2_PLATFORM, base = fleetEnv.SB2_BASE, word = readSecret(fleetSecretFile).SB2_BOOT;
if (!word) throw new Error(`секрета SB2_BOOT нет ни в окружении, ни в файле ${fleetSecretFile}`);

const boot = await fetch(platform + "/boot", { method: "POST", headers: { authorization: "Bearer " + word, "content-type": "application/json" }, body: JSON.stringify({ fleet, person, device }) });
const bootText = await boot.text();
if (!boot.ok) throw new Error("boot: " + boot.status + " " + bootText);
const { invite } = JSON.parse(bootText) as { invite: string };

// Приём приглашения — обычный запрос без пропуска на адрес флота.
const r = await fetch(base + "/call", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "redeem", id: "boot", invite }) });
const reply = parseFrame(await r.text());
if (!reply || !isReply(reply) || !reply.ok) throw new Error("redeem: " + JSON.stringify(reply));
const { key, addr } = reply.result as { key: string; addr: string };
const file = passFile(fleet, device);
fs.writeFileSync(file, key + "\n");
console.log(`флот ${fleet}: пропуск ${addr} записан в ${file}`);
