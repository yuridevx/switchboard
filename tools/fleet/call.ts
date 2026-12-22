// Один запрос флоту с пропуском из файла: node tools/fleet/call.ts <флот> <устройство> <имя запроса> ['<поля JSON>']
// Печатает ответ целиком: исход, слово отказа, путь запроса по частям.
import { httpTransport, newId } from "@sb/protocol";
import { fleetEnv, pass } from "../dev.mjs";

const [fleet, device, type, json = "{}"] = process.argv.slice(2);
if (!fleet || !device || !type) throw new Error("нужно: <флот> <устройство> <имя запроса> ['<поля JSON>']");
const reply = await httpTransport({ base: fleetEnv.SB2_BASE!, key: pass(fleet, device) }).call({ ...JSON.parse(json), type, id: newId("r"), trace: newId("t") });
console.log(JSON.stringify(reply, null, 2));
// выход — концом скрипта: process.exit обрывает длинный ответ, который ещё не ушёл в канал
process.exitCode = reply.ok ? 0 : 1;
