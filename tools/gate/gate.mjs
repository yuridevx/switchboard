// Гейт импортов v2: проверяет устройство кода, а не текст.
// 1. Пакет зовёт другой пакет только по имени входа, который тот объявил в exports своего package.json (`@sb/<пакет>`, `@sb/protocol/journal`), не путём внутрь.
// 2. Стрелки — в сторону стабильного: protocol ← platform ← services; protocol ← host; protocol ← proxy; protocol ← web; protocol ← web2. Обратных и лишних нет.
// 3. Модуль (`src/modules/<имя>/`) зовёт соседний модуль только через его `contract.ts`.
// 5. Колец импортов между файлами пакета нет (импорт только типов кольцом не считается; тесты, мок и стенд не в счёт).
// 4. У имени договора один хозяин — это правило исполняет сам `@sb/protocol` при загрузке (второе объявление бросает).
// 6. Живая проверка и тест части не ждут времени сами: таймер, сон и своё число предела — только у обвязки (tools/fleet/harness.mjs),
//    стендов, моков и часов теста. Ждут сигнал системы, часы теста или перечитанный факт. Правило читает TypeScript и JavaScript.
// 8. Хуки харнеса знает только его движок (host/src/core/engine/): модуль Host хуков во вкладе не отдаёт — на ход он подписан
//    точками ядра (поле points вклада), и имён хуков Claude SDK в коде Host вне движка нет.
// 9. Живая проверка не читает сырой текст ответа модели: у итога хода (ответ turn, ended, after, release и первый итог first) нет пути
//    к тексту мимо обвязки — метку ищет has(), итог инструмента читается из записи результата, дословный текст — scripted, только за
//    двойником модели. Правило видит устройство вызова: поле text у итога хода и сборщик текста textOf в файле проверки.
// 10. Живая проверка не ждёт страницу ожиданием Playwright (waitFor, waitForFunction, waitForEvent, waitForURL…, expect): у такого
//    ожидания нет имени, и красный шаг не называет, чего страница не показала. Состояние страницы ждёт t.wait обвязки — с именем.
// 11. Вход пакета договора для тестов (`@sb/protocol/testing`, папка protocol/testing/) берут только тесты, стенды и моки:
//    боевой файл его не зовёт — образцы для тестов в сборки Host, служб и страницы не едут.
// 12. У папки страницы с общим входом (web/src/session/index.ts) соседи берут только вход: импорт внутрь папки из другой папки
//    страницы — нарушение. Тесты собирают части целиком — они не в счёт.
// 13. Проект памяти (memory/) о Switchboard не знает: его файл не импортирует `@sb/*` и ничего по пути наружу из memory/.
//    Стрелки: @memory/core ← @memory/git; host берёт оба пакета, services — @memory/core, и только по объявленным входам (exports).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ts = createRequire(path.join(root, "package.json"))("typescript");

const ALLOWED = {
  protocol: [],
  platform: ["protocol"],
  services: ["protocol", "platform"],
  host: ["protocol"],
  proxy: ["protocol"],
  web: ["protocol"],
  web2: ["protocol"],
};

function files(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (/\.(ts|tsx|mts)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Проект памяти: пакеты `@memory/<имя>` в папке memory/<имя> и кого из своих каждый вправе звать. */
const MEMORY = { core: [], git: ["core"] };
/** Части Switchboard, которые берут пакеты памяти, и какие. */
const MEMORY_USERS = { host: ["core", "git"], services: ["core"] };
/** Папки пакетов: части Switchboard и пакеты памяти. */
const PACKAGES = [...Object.keys(ALLOWED), ...Object.keys(MEMORY).map((m) => "memory/" + m)];
/** Пакет файла по пути от корня: memory/<имя> у проекта памяти, иначе первая папка. */
const pkgOf = (rel) => (rel.startsWith("memory/") ? rel.split("/").slice(0, 2).join("/") : rel.split("/")[0]);

/** Папки страницы с общим входом index.ts: соседи зовут только его. */
const ENTRY_DIRS = ["web/src/session"];

/** Объявленные входы пакета: ключи exports его package.json. */
const entries = (base, pkg) => {
  try {
    return new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(base, pkg, "package.json"), "utf8")).exports ?? {}));
  } catch {
    return new Set();
  }
};

const moduleOf = (pkg, file) => {
  const m = path.relative(path.join(root, pkg, "src", "modules"), file).split(path.sep);
  return m.length > 1 && !m[0].startsWith("..") ? m[0] : null;
};

/** Кольца импортов между файлами пакета: каждое — одной строкой. */
function cycles(base, pkg) {
  const src = path.join(base, pkg, "src");
  if (!fs.existsSync(src)) return [];
  const edges = new Map();
  for (const file of files(src)) {
    if (/\.test\.tsx?$/.test(file) || /[\\/](mock|stand)[\\/]/.test(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    const lines = text.split("\n");
    for (const imp of ts.preProcessFile(text, true, true).importedFiles) {
      if (!imp.fileName.startsWith(".")) continue;
      if (/^import type /.test(lines.find((l) => l.includes(`"${imp.fileName}"`)) ?? "")) continue;
      const to = path.resolve(path.dirname(file), imp.fileName);
      (edges.get(file) ?? edges.set(file, new Set()).get(file)).add(to);
    }
  }
  const seen = new Set(), stack = [], found = new Set();
  const walk = (n) => {
    if (stack.includes(n)) return void found.add(stack.slice(stack.indexOf(n)).map((x) => path.relative(base, x).replaceAll(path.sep, "/")).sort().join(" ⇄ "));
    if (seen.has(n)) return;
    seen.add(n);
    stack.push(n);
    for (const m of edges.get(n) ?? []) walk(m);
    stack.pop();
  };
  for (const n of edges.keys()) walk(n);
  return [...found].map((c) => `кольцо импортов: ${c}`);
}

/** Файлы, которые не ждут времени сами: живые проверки флота и тесты частей. Обвязка, её эталоны, стенды, моки и настройка часов теста
 *  в правило не входят: таймер — их дело. */
const LIVE = [/^tools\/fleet\/live-[^/]+\.(mjs|ts)$/, /^tools\/fleet\/smoke\.ts$/, /^tools\/telegram\/live\.mjs$/];
const PART = [/^(protocol|platform|services|host|proxy|web|web2|memory)\/.*\.test\.tsx?$/, /^(host|proxy|platform)\/test\/.*\.tsx?$/];
const STAND = [/^host\/stand\//, /^proxy\/stand\//, /^platform\/test\/kit\.ts$/, /^services\/test\/stand\.ts$/, /^web\/src\/mock\//, /^web\/src\/test-clock\.ts$/];
/** Вызовы, у которых поле timeout — предел ожидания: ожидание элемента или условия и предел самого теста. */
/** Вход пакета договора для тестов и те, кто вправе его брать: тесты частей, стенды и моки. */
const TESTING = "@sb/protocol/testing", TESTING_DIR = "protocol/testing/";
const forTests = (rel) => [...PART, ...STAND].some((re) => re.test(rel));

const WAITS = /^(waitFor\w*|waitUntil|findBy\w+|findAllBy\w+|test|it)$/;

/** Вызовы таймера и свои числа предела в файлах, которые ждут только сигнал: каждое место — строкой с файлом и номером строки.
 *  Живая проверка: предел один — бюджет обвязки, поэтому своё число timeout — любое. Тест части: timeout — нарушение только
 *  как предел ожидания (поле объекта, который отдан вызову ожидания); то же поле в данных запроса или сценария — данные. */
function timers(base) {
  const bad = [];
  const scan = (rel, live) => {
    const p = path.join(base, rel);
    const sf = ts.createSourceFile(p, fs.readFileSync(p, "utf8"), ts.ScriptTarget.Latest, true, p.endsWith(".tsx") ? ts.ScriptKind.TSX : p.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    const at = (n) => `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    const what = live ? "в проверке" : "в тесте", instead = live ? "ждите сигнал через обвязку" : "ждите сигнал или часы теста";
    const callee = (c) => (ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : "");
    const visit = (n) => {
      if (ts.isCallExpression(n)) {
        const c = n.expression;
        const name = callee(c);
        const owner = ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) ? c.expression.text : "";
        const timer = (ts.isIdentifier(c) && (name === "setTimeout" || name === "setInterval")) || name === "waitForTimeout" || (owner === "Atomics" && name === "wait") || (owner === "AbortSignal" && name === "timeout");
        if (timer) bad.push(`${at(n)}: таймер ${what} (${owner ? owner + "." : ""}${name}) — ${instead}`);
        // ожидание Playwright в живой проверке: метод waitFor… у страницы или локатора и утверждение expect, которое ждёт само
        const bare = (ts.isPropertyAccessExpression(c) && /^waitFor/.test(name)) || (ts.isIdentifier(c) && name === "expect");
        if (live && bare && !timer) bad.push(`${at(n)}: ожидание страницы без имени (${name}) — ждите t.wait обвязки: имя ожидания и чтение состояния страницы`);
      }
      if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === "timeout" && ts.isNumericLiteral(n.initializer)) {
        const obj = n.parent, call = obj.parent;
        const waits = live || (ts.isCallExpression(call) && call.arguments.includes(obj) && WAITS.test(callee(call.expression)));
        if (waits) bad.push(`${at(n)}: своё число предела (timeout: ${n.initializer.text}) — ${live ? "предел один, бюджет обвязки" : "ждите сигнал или часы теста"}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  };
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      const rel = path.relative(base, p).replaceAll(path.sep, "/");
      if (!e.isFile() || STAND.some((re) => re.test(rel))) continue;
      if (LIVE.some((re) => re.test(rel))) scan(rel, true);
      else if (PART.some((re) => re.test(rel))) scan(rel, false);
    }
  };
  for (const dir of ["tools", "memory", ...Object.keys(ALLOWED)]) walk(path.join(base, dir));
  return bad;
}

/** Вызовы обвязки, чей ответ — итог хода, и поле сессии с итогом её первого хода. */
const REPLY_CALLS = new Set(["turn", "ended", "after", "release"]);
const REPLY_FIELD = "first";
/** Сырой текст ответа модели в живой проверке: поле text у итога хода — прямо у вызова, у имени, которому итог присвоен, или разбором
 *  итога на поля — и сборщик текста textOf. Каждое место — строкой с файлом и номером строки. */
function replyText(rel, text) {
  if (!LIVE.some((re) => re.test(rel))) return [];
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const at = (n) => `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const bare = (n) => {
    while (ts.isParenthesizedExpression(n) || ts.isAwaitExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n)) n = n.expression;
    return n;
  };
  // имя — итог хода, когда ему в своей области видимости присвоен итог хода: объявлением или присваиванием. Области — блок, функция, файл
  const scopes = new Map();
  const isScope = (n) => ts.isSourceFile(n) || ts.isBlock(n) || ts.isFunctionLike(n) || ts.isCaseClause(n) || ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isCatchClause(n);
  const scopeOf = (n) => {
    while (!isScope(n)) n = n.parent;
    return n;
  };
  const declared = (id) => {
    for (let n = id.parent; n; n = n.parent) if (scopes.get(n)?.has(id.text)) return scopes.get(n).get(id.text);
    return undefined;
  };
  const isReply = (e) => {
    const n = bare(e);
    if (ts.isCallExpression(n)) return ts.isPropertyAccessExpression(n.expression) && REPLY_CALLS.has(n.expression.name.text);
    if (ts.isPropertyAccessExpression(n)) return n.name.text === REPLY_FIELD && !(ts.isCallExpression(n.parent) && n.parent.expression === n);
    if (!ts.isIdentifier(n)) return false;
    const d = declared(n);
    if (!d || d.busy) return false;
    d.busy = true;
    const yes = d.from.some(isReply);
    d.busy = false;
    return yes;
  };
  const declare = (name, scope, from) => {
    const names = scopes.get(scope) ?? scopes.set(scope, new Map()).get(scope);
    names.set(name.text, { from: from ? [from] : [] });
  };
  const bad = [];
  const how = "метку ищет has(), итог инструмента — запись результата (answerOf), дословный текст — scripted за двойником модели";
  const collect = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) declare(n.name, scopeOf(n.parent), n.initializer);
    if (ts.isParameter(n) && ts.isIdentifier(n.name)) declare(n.name, n.parent);
    ts.forEachChild(n, collect);
  };
  collect(sf);
  const assign = (n) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) declared(n.left)?.from.push(n.right);
    ts.forEachChild(n, assign);
  };
  assign(sf);
  const visit = (n) => {
    if (ts.isIdentifier(n) && n.text === "textOf") bad.push(`${at(n)}: сборщик текста ответа textOf в проверке — ${how}`);
    if (ts.isPropertyAccessExpression(n) && n.name.text === "text" && isReply(n.expression)) bad.push(`${at(n)}: сырой текст ответа модели (поле text итога хода) — ${how}`);
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isObjectBindingPattern(n.name) && isReply(n.initializer))
      for (const el of n.name.elements) if (((el.propertyName ?? el.name).text) === "text") bad.push(`${at(el)}: сырой текст ответа модели (поле text итога хода) — ${how}`);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return bad;
}

/** Имена хуков Claude SDK, которыми движок даёт точки ядра, и кто вправе их знать. */
const SDK_HOOKS = new Set(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolBatch"]);
const HOOK_OWNERS = ["host/src/core/engine/"];
/** Хуки харнеса вне движка: ключ hooks в объекте модуля Host (вклад в запуск хуков не несёт) и имя хука SDK в коде Host — именем, ключом
 *  или строкой. Каждое место — строкой с файлом и номером строки. Комментарий — текст, а не код: в правило не входит. */
function harnessHooks(rel, text) {
  if (!rel.startsWith("host/src/") || /\.test\.tsx?$/.test(rel) || HOOK_OWNERS.some((p) => rel.startsWith(p))) return [];
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true);
  const at = (n) => `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const inModule = rel.startsWith("host/src/modules/");
  const bad = [];
  const visit = (n) => {
    const key = (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isMethodDeclaration(n)) && ts.isObjectLiteralExpression(n.parent);
    if (inModule && key && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && n.name.text === "hooks") bad.push(`${at(n)}: ключ hooks — хуков харнеса модуль не отдаёт: на ход он подписан точками ядра (поле points вклада)`);
    if ((ts.isIdentifier(n) || ts.isStringLiteralLike(n)) && SDK_HOOKS.has(n.text)) bad.push(`${at(n)}: имя хука ${n.text} — хуки харнеса знает только его движок (${HOOK_OWNERS[0]})`);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return bad;
}

/** Сырой текст ответа модели в живых проверках дерева. */
function replies(base) {
  const bad = [];
  for (const dir of ["tools/fleet", "tools/telegram"]) {
    const p = path.join(base, dir);
    if (!fs.existsSync(p)) continue;
    for (const e of fs.readdirSync(p, { withFileTypes: true })) if (e.isFile()) bad.push(...replyText(`${dir}/${e.name}`, fs.readFileSync(path.join(p, e.name), "utf8")));
  }
  return bad;
}

export function check(base = root) {
  const bad = [...timers(base), ...replies(base)];
  for (const pkg of PACKAGES) bad.push(...cycles(base, pkg));
  for (const pkg of PACKAGES) {
    const memory = pkg.startsWith("memory/") ? pkg.slice(7) : null;
    const dir = path.join(base, pkg);
    if (!fs.existsSync(dir)) continue;
    for (const file of files(dir)) {
      const rel = path.relative(base, file).replaceAll(path.sep, "/");
      const text = fs.readFileSync(file, "utf8");
      bad.push(...harnessHooks(rel, text));
      for (const imp of ts.preProcessFile(text, true, true).importedFiles) {
        const name = imp.fileName;
        if (name === TESTING) {
          if (!forTests(rel)) bad.push(`${rel}: вход для тестов ${TESTING} в боевом файле — его берут только тесты, стенды и моки`);
          if (pkg !== "protocol" && !ALLOWED[pkg].includes("protocol")) bad.push(`${rel}: ${pkg} не может зависеть от protocol`);
          continue;
        }
        if (name.startsWith("@memory/")) {
          const target = name.slice(8).split("/")[0];
          if (name !== "@memory/" + target && !entries(base, "memory/" + target).has("." + name.slice(8 + target.length))) bad.push(`${rel}: импорт внутрь пакета ${name} — только объявленный вход @memory/${target}`);
          const may = memory ? MEMORY[memory] : (MEMORY_USERS[pkg] ?? []);
          if (target !== memory && !may.includes(target)) bad.push(`${rel}: ${pkg} не может зависеть от @memory/${target}`);
          continue;
        }
        if (name.startsWith("@sb/")) {
          if (memory) {
            bad.push(`${rel}: проект памяти не знает Switchboard — импорт ${name}`);
            continue;
          }
          const target = name.slice(4).split("/")[0];
          // вход пакета — то, что он сам объявил в exports своего package.json: главный и названные рядом (файловая часть договора — «@sb/protocol/journal»)
          if (name !== "@sb/" + target && !entries(base, target).has("." + name.slice(4 + target.length))) bad.push(`${rel}: импорт внутрь пакета ${name} — только объявленный вход @sb/${target}`);
          if (target !== pkg && !ALLOWED[pkg].includes(target)) bad.push(`${rel}: ${pkg} не может зависеть от ${target}`);
          continue;
        }
        if (!name.startsWith(".")) continue;
        const to = path.resolve(path.dirname(file), name);
        const toRel = path.relative(base, to).replaceAll(path.sep, "/");
        const toPkg = pkgOf(toRel);
        if (toPkg !== pkg) {
          if (memory && !toRel.startsWith("memory/")) bad.push(`${rel}: проект памяти не знает Switchboard — импорт по пути наружу из memory/ (${toRel})`);
          else bad.push(`${rel}: относительный импорт в чужой пакет ${toRel} — зови ${toPkg.startsWith("memory/") ? "@memory/" + toPkg.slice(7) : "@sb/" + toPkg}`);
          continue;
        }
        if (toRel.startsWith(TESTING_DIR) && !rel.startsWith(TESTING_DIR) && !forTests(rel)) bad.push(`${rel}: вход для тестов ${TESTING} в боевом файле — его берут только тесты, стенды и моки`);
        const dir = ENTRY_DIRS.find((d) => toRel.startsWith(d + "/"));
        if (dir && !rel.startsWith(dir + "/") && !/\.test\.tsx?$/.test(rel) && !/^index(\.ts)?$/.test(toRel.slice(dir.length + 1))) bad.push(`${rel}: импорт внутрь ${dir} мимо входа (${toRel}) — зови ${dir}/index.ts`);
        const a = moduleOf(pkg, file), b = moduleOf(pkg, to);
        // список модулей (src/modules/index.ts) и тесты пакета собирают модули целиком — это их дело
        const assembles = rel === pkg + "/src/modules/index.ts" || rel.startsWith(pkg + "/test/") || /\.test\.tsx?$/.test(rel);
        if (b && a !== b && !assembles &&!/\/contract(\.ts)?$/.test(toRel)) bad.push(`${rel}: модуль ${a ?? "ядро"} зовёт модуль ${b} мимо его contract.ts (${toRel})`);
      }
    }
  }
  return bad;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bad = check();
  for (const b of bad) console.error(b);
  console.log(bad.length ? `гейт: нарушений ${bad.length}` : "гейт: чисто");
  process.exit(bad.length ? 1 : 0);
}
