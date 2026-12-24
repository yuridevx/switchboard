// Большие программы харнесов — на машины коробки готовыми файлами. Машина, у которой файл программы лежит, его не качает и не распаковывает
// (keeper/disk.go): без этого каждая распаковывала те же 1,1 ГБ, и подъём ждал её дольше всего остального. Node и держатель машины коробки
// получают планом, а все программы планом — первая машина проверки «установка службы машины». Что машинам доставил план, коробка говорит строкой
// подъёма: раскладка папок сменилась — строка назовёт программы, которые должны были лежать. Компьютерам, которые ставят проверки, лежит готовым
// и Node: 44 МБ шли им от двойника хранилища, и на занятом раннере архив ехал до пяти минут — «заказанный компьютер» краснел по сроку ответа.
import fs from "node:fs";
import path from "node:path";
import { OWN, packed, pins, unpack } from "../build/programs.mjs";

const HARNESSES = ["claude", "agy", "codex"];

/** Распаковать программы харнесов в dir так, как они лежат в папке флота: <имя>/<версия>/. */
export const spread = (root, dir) => Promise.all(pins(root).filter((p) => HARNESSES.includes(p.name) && p.platform === OWN).map(async (pin) => {
  const to = path.join(dir, pin.name, pin.version);
  fs.mkdirSync(to, { recursive: true });
  await unpack((await packed(pin)).file, to);
}));

const linked = (from, to) => { try { fs.linkSync(from, to); return true; } catch (e) { if (e.code === "EXDEV") return false; throw e; } };
/** Положить распакованное машине с папкой флота home — жёсткими ссылками: Keeper файл программы не переписывает. На другой диск — копией. */
export const place = (dir, home) => fs.cpSync(dir, path.join(home, "programs"), { recursive: true, filter: (from, to) => fs.statSync(from).isDirectory() || !linked(from, to) });

/** Программы, которые машине доставил план: строки «program» журнала её Keeper. */
export const delivered = (home) => fs.readdirSync(path.join(home, "journal")).filter((f) => f.startsWith("keeper-"))
  .flatMap((f) => fs.readFileSync(path.join(home, "journal", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((l) => l.msg === "program").map((l) => l.name);
