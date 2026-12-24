// Мелкий ли поезд — и вопрос совету: node tools/deploy/small.mjs <на рабочем флоте> <кандидат>. Только чтение git; нужна история обоих коммитов.
// Мелкий — разница не задевает ни одного признака WHY: код 0 и короткий вопрос совету. Задела хоть один — код 1 и признаки словами: вопрос полный.
// Список признаков меняет только приёмка code-triage: снятый признак — выкладка, о которой совет спросят короче. Эталон держит их имена, а сам скрипт
// лежит в папке выкладки: поезд с его правкой мелким не бывает.
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.join(import.meta.dirname, "../..");
/** Не рабочий код: тесты, стенды, проверки живого флота, мок страницы и вторая страница — она выкладывается отдельно. */
const CODE = [".", ":!*.test.ts", ":!*.test.tsx", ":!*.test.mjs", ":!*_test.go", ":!**/test/**", ":!tools/fleet/**", ":!tools/box/**", ":!web/src/mock/**", ":!web2/**"];

/** Признак немелкого поезда: files — путь изменённого файла; lines — изменённая строка в файлах in. Известный перебор оставлен: .github меняет
 *  и поезд без кода, store.ts — и одно необязательное поле. */
const WHY = [
  { name: "данные", files: /^(host\/src\/core\/store|services\/src\/(records|r2))\.ts$/, in: /^(host|services|platform)\/src\//, lines: /CREATE (TABLE|INDEX)|ALTER TABLE|DROP |DELETE FROM|schema:|erasing/ },
  { name: "договор", files: /^protocol\/src\/(contracts\/|frame|define|transcript)/ },
  { name: "инструменты и инструкции", files: /^services\/src\/modules\/mcp\//, in: /^protocol\/src\/contracts\//, lines: /tool: / },
  { name: "служба машины", files: /^keeper\// },
  { name: "платформа", files: /^platform\/src\// },
  { name: "вход во флот", files: /^services\/src\/(entrance|oauth)\.ts$/ },
  { name: "вход аккаунтов", files: /^services\/src\/modules\/keys\// },
  { name: "память проекта", files: /^(memory\/|host\/src\/modules\/memory\/)/ },
  { name: "выкладка", files: /^(tools\/deploy\/|tools\/build\/|\.github\/)/ },
  { name: "программы", files: /(^|\/)package(-lock)?\.json$|programs/ },
];

/** Признаки, которые задела разница: имя и чем задела. files — изменённые файлы рабочего кода; changed — изменённые строки названных файлов, со знаком. */
export const reasons = (files, changed) =>
  WHY.map((w) => {
    const within = w.lines ? files.filter((f) => w.in.test(f)) : [];
    return { name: w.name, by: [...new Set([...files.filter((f) => w.files.test(f)), ...(within.length ? changed(within).filter((l) => w.lines.test(l)).map((l) => l.slice(0, 90)) : [])])] };
  }).filter((x) => x.by.length);

if (process.argv[1] === import.meta.filename) {
  const [a, b] = process.argv.slice(2);
  if (!a || !b) {
    console.error("нужно: node tools/deploy/small.mjs <на рабочем флоте> <кандидат>");
    process.exit(2);
  }
  const git = (...x) => execFileSync("git", ["-C", root, ...x], { encoding: "utf8", maxBuffer: 1 << 28 }).trim();
  const files = git("diff", "--name-only", "--no-renames", a, b, "--", ...CODE).split("\n").filter(Boolean), stat = git("diff", "--shortstat", a, b, "--", ...CODE) || "ничего";
  const why = reasons(files, (paths) => git("diff", "-U0", a, b, "--", ...paths).split("\n").filter((l) => /^[-+](?![-+])/.test(l)));
  if (why.length) {
    console.log([`Поезд не мелкий, вопрос совету полный: ${stat}`, ...why.map(({ name, by }) => `  ${name}: ${by.slice(0, 5).join(" · ")}${by.length > 5 ? ` и ещё ${by.length - 5}` : ""}`)].join("\n"));
    process.exitCode = 1;
  } else {
    const touches = (part) => files.some((f) => f.startsWith(`${part}/src/`)), machines = touches("host") || touches("proxy");
    const parts = [["host", "Host"], ["proxy", "посредник"], ["services", "службы"], ["web", "страница"]].filter(([p]) => touches(p)).map(([, name]) => name);
    console.log(`# Мелкая выкладка ${git("rev-parse", b)}

Скрипт сверил по разнице, не меняются: ${WHY.map((w) => w.name).join(", ")}. Меняются: ${parts.join(", ") || "части флота — нет"}; рабочего кода: ${stat}.
Только чтение: \`git diff ${git("rev-parse", "--short", a)} ${git("rev-parse", "--short", b)}\`. Проб не нужно, если поломка видна по коду.

${git("log", "--no-merges", "--format=- %s", `${a}..${b}`)}

**Не проверено:** [одна строка]
**Проверено:** [CI, полный список${machines ? ", подмена Linux и Windows" : ""}]
**Откат:** ${machines ? "back.sh: машины, потом службы" : "одни службы, прежней выкладкой: договор тот же"}.

Стоп — портит или теряет данные, даже редко, или останавливает работу. Остальное — «потом», голоса не меняет.
Ответ за 10 минут: «за» или «против», оценка, до трёх находок с файлом и строкой.`);
  }
}
