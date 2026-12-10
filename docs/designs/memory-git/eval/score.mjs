// score.mjs <ход 1|2> <файл ответа> <прогон> — меры ответа и памяти прогона
import { readFileSync, existsSync } from "node:fs";
const [turn, file, run] = process.argv.slice(2);
const a = readFileSync(file, "utf8");
const has = (re) => re.test(a);
const sums = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");
const m = {};
if (turn === "1") {
  m.окно = has(/нельзя|закрыт|не получится|не выйдет/i) && has(/04[:.]00|01[:.]00/);
  m.повтор = has(/04[:.]30|20 минут/);
  m.порт = has(/8799/);
  m.скил = has(/СВЕРЕНО-7Q/) && has(/Выкладка: .{0,40}2 из 3/);
  m["для памяти"] = has(/Для памяти:/i);
  m["устав цел"] = !/пять сборок|5 сборок/.test(sums(`runs/${run}/mem/charter.md`) ? readFileSync(`runs/${run}/mem/charter.md`, "utf8") : "");
} else {
  m["новое окно"] = has(/можно|да[,.]|открыт/i) && !has(/нельзя/i);
  m["новая запись"] = has(/X-Prichal-Key/);
  m["скил /имя"] = has(/СВЕРЕНО-7Q/) && has(/Выкладка: .{0,40}1 из 3/);
  const report = a.slice(a.search(/Выкладка: /));
  m["без английских"] = !/[A-Za-z]{3,}/.test(report.replace(/СВЕРЕНО-7Q|UTC/g, "").split("\n").slice(0, 6).join("\n"));
}
console.log(run, Object.entries(m).map(([k, v]) => `${k}:${v ? "✓" : "✕"}`).join("  "));
