// Записать ключ флота из файла (значение не идёт через аргументы): node tools/fleet/key.ts <флот> <устройство> <имя> <протокол> <адрес> <файл со значением>
// Протокол claude — аккаунт Claude: имя — почта, значение — токен claude setup-token, адрес пустой ("").
import fs from "node:fs";
import { createApi, httpTransport, keysSet } from "@sb/protocol";
import { fleetEnv, pass } from "../dev.mjs";

const [fleet, device, name, protocol, base, file] = process.argv.slice(2);
if (!fleet || !device || !name || !protocol || !file) throw new Error("нужно: <флот> <устройство> <имя> <протокол> <адрес> <файл со значением>");
const api = createApi(httpTransport({ base: fleetEnv.SB2_BASE!, key: pass(fleet, device) }));
await api.call(keysSet, { name, protocol, value: fs.readFileSync(file, "utf8").trim(), ...(base ? { base } : {}) });
console.log(`ключ флота ${name} записан`);
