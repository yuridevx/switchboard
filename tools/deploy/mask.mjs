// Почты флота — под маску GitHub: node tools/deploy/mask.mjs <флот> [устройство]
// Репозиторий открыт, и журнал выкладки читает любой, а аккаунты флота названы почтами людей. Раннер по слову ::add-mask:: закрывает значение
// звёздочками во всех следующих шагах работы, и в самой этой строке тоже. Кроме масок и их счёта команда ничего не печатает.
// Флот не ответил — предупреждение, а не отказ: выкладка обязана дойти и до лежащего флота. Свой вывод живые проверки закрывают сами
// (sealed, tools/fleet/steps.mjs).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mailsIn } from "../fleet/steps.mjs";
import { fleetMust } from "./machines.mjs";

/** Что закрыть: каждое имя аккаунта целиком и каждая почта людей из ответов флота (что такое почта, знает steps.mjs) — как есть и как в адресе страницы. Длинные раньше: короткое — часть длинного. */
export function masksOf(...answers) {
  const all = new Set();
  const look = (v) => {
    if (typeof v === "string") for (const mail of mailsIn(v)) all.add(mail), all.add(mail.slice(mail.indexOf("/") + 1));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (look(k), look(x));
  };
  answers.forEach(look);
  return [...all].flatMap((v) => [v, encodeURIComponent(v)]).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => b.length - a.length);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [fleet, device = "ci"] = process.argv.slice(2);
  const must = fleetMust(fleet, device);
  const masks = [], missed = [];
  for (const type of ["keys.list", "people.list"]) await must(type).then((r) => masks.push(...masksOf(r)), () => missed.push(type));
  for (const m of new Set(masks)) console.log(`::add-mask::${m}`);
  console.log(`под маской значений: ${new Set(masks).size}`);
  // слов отказа не печатаем: в них может стоять то, что закрыть не вышло
  if (missed.length) console.log(`::warning title=маска почт::флот не ответил на ${missed.join(", ")}: почты в этом журнале закрывают только сами проверки`);
}
