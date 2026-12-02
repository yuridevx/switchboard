// Программа agy для коробки: закреплённый выпуск (host/src/agy.ts) в названной папке — тем же кодом, каким её берёт Host.
// Есть в папке — не качается. Печатает путь к файлу: он идёт коробке в SB2_BOX_AGY.
//   SB2_BOX_AGY=$(node tools/box/agy.mjs <папка>) node tools/box/box.mjs node tools/fleet/live.mjs box cli m1 m2
import path from "node:path";
import { agyProgram } from "../../host/src/agy.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("node tools/box/agy.mjs <папка>");
  process.exit(2);
}
const say = (_event, fields) => console.error(fields?.why ?? "");
const program = agyProgram(path.resolve(dir), {}, () => ({ info: say, warn: say, error: say }));
await program.fetch();
const file = program.file();
if (!file) process.exit(1);
console.log(file);
