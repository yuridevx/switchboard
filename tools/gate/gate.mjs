// Правило сборки: проверяет устройство кода, а не текст. Рядом стоят другие проверки, и их работу оно не повторяет: вход пакета
// (exports его package.json) держит компилятор типов, кольца импортов — линтер (import/no-cycle), одного хозяина у имени договора —
// сам @sb/protocol при загрузке.
// Импорты:
// · Пакет зовёт другой пакет по имени и только объявленный в зависимостях своего package.json; пути в чужую папку нет.
// · Проект памяти (memory/) о Switchboard не знает: ни `@sb/*`, ни пути наружу из memory/.
// · Модуль (`src/modules/<имя>/`) зовёт соседний модуль только через его `contract.ts`.
// · Вход пакета договора для тестов (`@sb/protocol/testing`, папка protocol/testing/) берут только тесты, стенды и моки:
//   образцы для тестов в сборки Host, служб и страницы не едут.
// · Папки страницы стоят по порядку: общее — разговор — оболочка — экраны (LAYERS). Нижняя верхнюю не зовёт: иначе общий кусок тянет за собой
//   экран, а папки замыкаются в кольцо, которого линтер не видит — он смотрит файлы. Тесты и мок не в счёт.
// · У папки страницы с общим входом (web/src/session/index.ts) соседи берут только вход. Тесты собирают части целиком — они не в счёт.
// Ожидания:
// · Живая проверка и тест части не ждут времени сами: таймер, сон и своё число предела — только у обвязки (tools/fleet/harness.mjs),
//   стендов, моков и часов теста. Ждут сигнал системы, часы теста или перечитанный факт.
// · Живая проверка не ждёт страницу ожиданием Playwright (waitFor, waitForFunction, waitForEvent, waitForURL…, expect): у такого
//   ожидания нет имени, и красный шаг не называет, чего страница не показала. Состояние страницы ждёт t.wait обвязки — с именем.
// · Живая проверка не собирает текст ответа модели (textOf): метку ищет has(), итог инструмента читается из записи результата, дословный
//   текст — scripted, только за двойником модели. Поля с текстом у итога хода обвязка не даёт.
// Харнес:
// · Хуки харнеса знает только его движок (host/src/core/engine/): модуль Host хуков во вкладе не отдаёт — на ход он подписан
//   точками ядра (поле points вклада), и имён хуков Claude SDK в коде Host вне движка нет.
// Ядро сессии Host:
// · У класса ядра состояния не больше предела (CORE): его поля, поля типов, которыми он состояние держит, и поля записи, которые он пишет.
//   Строки не в счёт — их обходят раскладкой по файлам. Нужно поле — кладут его в свою часть и поднимают её предел тем же слиянием.
// · Часть сессии не ввозит ни сессию, ни ядро, и типом тоже: через ссылку на них чужое состояние вернулось бы в часть.
// · Запись сессии не правят мимо типа: Object.assign в неё и приведение к CoreRecord компилятор не проверяет.
// Пользование:
// · У каждого запроса, который зовёт страница, и у каждой её метки data-use есть строка в таблице «действие → фича»
//   (protocol/src/contracts/analytics.ts, USES), а у строки с запросом — его вызов на странице: иначе счёт по фичам врёт молча.
// Стили страницы:
// · Класс из css модуля пишут только файлы этого модуля (STYLES); общее — в web/src/styles.css. Иначе перепишут модуль — поедет чужой экран.
//   Видно то, что стоит в className прямо; класс, собранный в стороне, правило не ищет.
// · Внутри :has нет счёта мест (:nth-child, :first-child, :only-child…) — slowHas: иначе любая вставка узла, и буква в поле ввода тоже, пересчитывает
//   стили всей страницы, даже когда самого блока на экране нет (w1341: 200 мс на букву вместо 56).
// Машины:
// · Кадр машине службы шлют одной дорогой — services/src/machine.ts: там адрес её части, предел ожидания и отказ.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { PACKAGES, packageOf, usesOf } from "./packages.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ts = createRequire(path.join(root, "package.json"))("typescript");

/** Имя импорта пакета по его папке. */
const nameOf = (pkg) => (pkg.startsWith("memory/") ? "@" : "@sb/") + pkg;
/** Пакет файла по пути от корня. */
const pkgOf = (rel) => PACKAGES.find((p) => rel.startsWith(p + "/")) ?? rel.split("/")[0];

/** Папки страницы с общим входом index.ts: соседи зовут только его. */
const ENTRY_DIRS = ["web/src/session"];

/** Папки страницы снизу вверх; что не названо — общее, под ними; main.tsx собирает всё. */
const LAYERS = ["web/src/session/", "web/src/shell/", "web/src/screens/", "web/src/main.tsx"];
const layerOf = (rel) => LAYERS.findIndex((d) => rel.startsWith(d));
/** Страница без тестов, их помощников и мока. */
const PAGE = /^web\/src\/(?!mock\/|test-|(.*\/)?[^/]+\.test\.)/;

/** Файлы, которые не ждут времени сами: живые проверки флота и тесты частей. Обвязка, её эталоны, стенды, моки и настройка часов теста
 *  в правило не входят: таймер — их дело. */
const LIVE = [/^tools\/fleet\/live-[^/]+\.(mjs|ts)$/, /^tools\/fleet\/smoke\.ts$/];
const TEST = /\.test\.tsx?$/;
const PART = [/^(protocol|platform|services|host|proxy|web|web2|memory)\/.*\.test\.tsx?$/, /^(host|proxy|platform)\/test\/.*\.tsx?$/];
const STAND = [/^host\/stand\//, /^proxy\/stand\//, /^platform\/test\/kit\.ts$/, /^services\/test\/stand\.ts$/, /^web\/src\/mock\//, /^web\/src\/test-clock\.ts$/];
const among = (list, rel) => list.some((re) => re.test(rel));

/** Вход пакета договора для тестов и те, кто вправе его брать: тесты частей, стенды и моки. */
const TESTING = "@sb/protocol/testing", TESTING_DIR = "protocol/testing/";
const forTests = (rel) => among([...PART, ...STAND], rel);

/** Файлы папки, чьё имя подходит под ext: путь от корня с прямой чертой. */
function files(base, dir, ext, out = []) {
  const at = path.join(base, dir);
  if (!fs.existsSync(at)) return out;
  for (const e of fs.readdirSync(at, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
    if (e.isDirectory()) files(base, `${dir}/${e.name}`, ext, out);
    else if (ext.test(e.name)) out.push(`${dir}/${e.name}`);
  }
  return out;
}

/** Обход дерева файла: visit зовётся на каждом узле; место узла — «файл:строка». */
function each(rel, text, visit) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true);
  const at = (n) => `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const walk = (n) => (visit(n, at), ts.forEachChild(n, walk));
  walk(sf);
}

/** Вызовы, у которых поле timeout — предел ожидания: ожидание элемента или условия и предел самого теста. */
const WAITS = /^(waitFor\w*|waitUntil|findBy\w+|findAllBy\w+|test|it)$/;
const callee = (c) => (ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : "");

/** Ожидание времени в файле, который ждёт только сигнал: таймеры и свои числа предела — каждое место строкой.
 *  Живая проверка: предел один — бюджет обвязки, поэтому своё число timeout — любое; здесь же — ожидание страницы без имени и сборщик
 *  текста ответа. Тест части: timeout — нарушение только как предел ожидания (поле объекта, который отдан вызову ожидания); то же поле в
 *  данных запроса или сценария — данные. */
function waits(rel, text) {
  const live = among(LIVE, rel);
  if (!live && (among(STAND, rel) || !among(PART, rel))) return [];
  const bad = [];
  const what = live ? "в проверке" : "в тесте", instead = live ? "ждите сигнал через обвязку" : "ждите сигнал или часы теста";
  each(rel, text, (n, at) => {
    if (ts.isCallExpression(n)) {
      const c = n.expression;
      const name = callee(c);
      const owner = ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) ? c.expression.text : "";
      const timer = (ts.isIdentifier(c) && (name === "setTimeout" || name === "setInterval")) || name === "waitForTimeout" || (owner === "Atomics" && name === "wait") || (owner === "AbortSignal" && name === "timeout");
      if (timer) bad.push(`${at(n)}: таймер ${what} (${owner ? owner + "." : ""}${name}) — ${instead}`);
      // ожидание Playwright в живой проверке: метод waitFor… у страницы или локатора и утверждение expect, которое ждёт само
      else if (live && ((ts.isPropertyAccessExpression(c) && /^waitFor/.test(name)) || (ts.isIdentifier(c) && name === "expect"))) bad.push(`${at(n)}: ожидание страницы без имени (${name}) — ждите t.wait обвязки: имя ожидания и чтение состояния страницы`);
    }
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === "timeout" && ts.isNumericLiteral(n.initializer)) {
      const obj = n.parent, call = obj.parent;
      if (live || (ts.isCallExpression(call) && call.arguments.includes(obj) && WAITS.test(callee(call.expression)))) bad.push(`${at(n)}: своё число предела (timeout: ${n.initializer.text}) — ${live ? "предел один, бюджет обвязки" : instead}`);
    }
    if (live && ts.isIdentifier(n) && n.text === "textOf") bad.push(`${at(n)}: сборщик текста ответа textOf в проверке — метку ищет has(), итог инструмента — запись результата (answerOf), дословный текст — scripted за двойником модели`);
  });
  return bad;
}

/** Имена хуков Claude SDK, которыми движок даёт точки ядра, и кто вправе их знать. */
const SDK_HOOKS = new Set(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolBatch"]);
const HOOK_OWNER = "host/src/core/engine/";
/** Хуки харнеса вне движка: ключ hooks в объекте модуля Host (вклад в запуск хуков не несёт) и имя хука SDK в коде Host — именем, ключом
 *  или строкой. Каждое место — строкой с файлом и номером строки. Комментарий — текст, а не код: в правило не входит. */
function harnessHooks(rel, text) {
  if (!rel.startsWith("host/src/") || TEST.test(rel) || rel.startsWith(HOOK_OWNER)) return [];
  const inModule = rel.startsWith("host/src/modules/");
  const bad = [];
  each(rel, text, (n, at) => {
    const key = (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isMethodDeclaration(n)) && ts.isObjectLiteralExpression(n.parent);
    if (inModule && key && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && n.name.text === "hooks") bad.push(`${at(n)}: ключ hooks — хуков харнеса модуль не отдаёт: на ход он подписан точками ядра (поле points вклада)`);
    if ((ts.isIdentifier(n) || ts.isStringLiteralLike(n)) && SDK_HOOKS.has(n.text)) bad.push(`${at(n)}: имя хука ${n.text} — хуки харнеса знает только его движок (${HOOK_OWNER})`);
  });
  return bad;
}

/** Дорога служб к машине: метод deliver платформы зовёт только она. */
const ROAD = "services/src/machine.ts";
function roads(rel, text) {
  if (!rel.startsWith("services/src/") || TEST.test(rel) || rel === ROAD) return [];
  const bad = [];
  each(rel, text, (n, at) => {
    if (ts.isPropertyAccessExpression(n) && n.name.text === "deliver") bad.push(`${at(n)}: кадр машине мимо общей дороги (deliver) — зови ${ROAD}`);
  });
  return bad;
}

/** Классы ядра сессии: file — где класс; holds — типы, полями которых он держит состояние; max — предел. Поля записи, названные в таблице
 *  Owner у place, пишет MemoryPlace, остальные — Session. */
const HOST = "host/src/core/";
export const CORE = {
  Session: { file: HOST + "session.ts", holds: ["Run", "Turn", "Broken"], max: 81 },
  Inputs: { file: HOST + "inputs.ts", holds: ["Waiting"], max: 19 },
  MemoryPlace: { file: HOST + "session/memory-place.ts", holds: [], max: 10 },
};
/** Имена полей типа: объекта или пересечения объектов. */
const fieldsOf = (t) => (!t ? [] : ts.isTypeLiteralNode(t) ? t.members.map((m) => m.name.text) : ts.isIntersectionTypeNode(t) ? t.types.flatMap(fieldsOf) : []);
/** Запись сессии или место в ней: `rec`, `this.own`, `s.rec.turn`. */
const inRecord = (n) => (ts.isIdentifier(n) ? /^(rec|own)$/.test(n.text) : ts.isPropertyAccessExpression(n) ? inRecord(n.name) || inRecord(n.expression) : ts.isNonNullExpression(n) || ts.isAsExpression(n) || ts.isParenthesizedExpression(n) ? inRecord(n.expression) : false);
/** Ядро сессии: предел состояния у классов, чего часть не ввозит и как запись не правят. */
function core(base, read) {
  if (!fs.existsSync(path.join(base, CORE.Session.file))) return [];
  const bad = [], types = new Map(), classes = new Map(), parts = Object.values(CORE).slice(1).map((c) => c.file);
  for (const rel of files(base, HOST.slice(0, -1), /\.ts$/)) {
    if (rel.startsWith(HOOK_OWNER)) continue; // у движков свои типы, и имена бывают те же
    const text = read(rel), part = parts.includes(rel) || rel.startsWith(HOST + "session/");
    if (part) for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) {
      const to = path.posix.join(path.posix.dirname(rel), fileName);
      if (to === CORE.Session.file || to === HOST + "kernel.ts") bad.push(`${rel}: часть сессии ввозит ${to} — что ей нужно, сессия отдаёт аргументом`);
    }
    each(rel, text, (n, at) => {
      if (ts.isTypeAliasDeclaration(n)) types.set(n.name.text, n.type);
      if (ts.isClassDeclaration(n) && CORE[n.name?.text]?.file === rel) classes.set(n.name.text, n.members.filter(ts.isPropertyDeclaration).length);
      if (!part && rel !== CORE.Session.file && rel !== HOST + "sessions.ts") return;
      if (ts.isCallExpression(n) && n.expression.getText() === "Object.assign" && inRecord(n.arguments[0])) bad.push(`${at(n)}: Object.assign в запись сессии — чьё поле, компилятор тут не проверяет: пиши поля по одному`);
      if (ts.isAsExpression(n) && /\bCoreRecord\b/.test(n.type.getText())) bad.push(`${at(n)}: приведение к CoreRecord — запись правит хозяин поля, а не приведение типа`);
    });
  }
  const place = types.get("Owner")?.members.find((m) => m.name.text === "place")?.type.getText().match(/\w+/g);
  const writes = { Session: fieldsOf(types.get("CoreRecord")).filter((f) => !place?.includes(f)), MemoryPlace: place };
  for (const [name, { file, holds, max }] of Object.entries(CORE)) {
    const seen = [classes.get(name), ...holds.map((t) => fieldsOf(types.get(t)).length), ...(name in writes ? [writes[name]?.length] : [])];
    const now = seen.reduce((a, b) => a + b, 0);
    if (seen.some((x) => !x)) bad.push(`${file}: состояния класса ${name} не видно — поправь CORE в tools/gate/gate.mjs`);
    else if (now > max) bad.push(`${file}: состояния у ${name} — ${now}, предел ${max}: новое поле — в свою часть, предел поднимают тем же слиянием, с причиной`);
  }
  return bad;
}

/** Таблица «действие → фича» против страницы: чего в таблице нет и что в ней лишнее. */
const USES = "protocol/src/contracts/analytics.ts";
function uses(base, read) {
  if (!fs.existsSync(path.join(base, USES))) return [];
  const bad = [], keys = new Map(), requests = new Map(), called = new Set();
  each(USES, read(USES), (n, at) => {
    if (!ts.isVariableDeclaration(n) || n.name.getText() !== "USES") return;
    let v = n.initializer;
    while (!ts.isObjectLiteralExpression(v)) v = v.expression;
    for (const p of v.properties) keys.set(p.name.text, at(p));
  });
  for (const rel of files(base, "protocol/src/contracts", /\.ts$/)) for (const m of read(rel).matchAll(/export const (\w+) = request\("([^"]+)"/g)) requests.set(m[1], m[2]);
  for (const rel of files(base, "web/src", /\.tsx?$/)) {
    if (TEST.test(rel) || among(STAND, rel) || /\/test-[^/]+$/.test(rel)) continue;
    each(rel, read(rel), (n, at) => {
      if (ts.isImportSpecifier(n) && n.parent.parent.parent.moduleSpecifier.text === "@sb/protocol") {
        const name = requests.get((n.propertyName ?? n.name).text);
        if (name) called.add(name);
        if (name && !keys.has(name)) bad.push(`${at(n)}: запроса ${name} нет в таблице «действие → фича» (${USES}, USES) — назови запись фичи либо null`);
      }
      if (ts.isJsxAttribute(n) && n.name.getText() === "data-use") {
        const key = n.initializer && ts.isStringLiteral(n.initializer) ? n.initializer.text : undefined;
        if (!key || !keys.has(key)) bad.push(`${at(n)}: метки data-use ${key ?? "не строкой"} нет в таблице «действие → фича» (${USES}, USES)`);
      }
    });
  }
  for (const [key, at] of keys) if (!/^(screen|open|tap):/.test(key) && !called.has(key.split(":")[0])) bad.push(`${at}: строка ${key} лишняя — страница этого запроса не зовёт`);
  return bad;
}

/** Стили страницы и чьи они: css → файлы, которые пишут его классы. */
const COMMON = "web/src/styles.css";
const STYLES = {
  [COMMON]: /./, "web/src/screens/screens.css": /^web\/src\/screens\//, "web/src/screens/work.css": /^web\/src\/screens\/Work/,
  "web/src/screens/docs/docs.css": /^web\/src\/screens\/(docs\/|Docs\.)/, "web/src/screens/fleet/fleet.css": /^web\/src\/screens\/(fleet\/|Fleet\.|Machine\.)/,
  "web/src/screens/shop/shop.css": /^web\/src\/screens\/(shop|yard)\//, "web/src/screens/yard/yard.css": /^web\/src\/screens\/yard\//, "web/src/session/session.css": /^web\/src\/session\//, "web/src/lib/model-picker.css": /^web\/src\/lib\/ModelPicker\./,
  "web/src/lib/secret.css": /^web\/src\/(lib\/Secret|screens\/shop\/Safe)\./, "web/src/screens/shop/safe.css": /^web\/src\/screens\/shop\/Safe\./,
};
/** Классы css: все и те, что красят сами, без соседа в селекторе, — такой достаёт до любого экрана. */
function classesOf(text) {
  const all = new Set(), bare = new Set();
  for (const [, head] of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{/g)) {
    if (head.trim().startsWith("@")) continue;
    for (const [, c] of head.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) all.add(c);
    for (const one of head.replace(/\([^()]*\)/g, "").split(",")) { const c = /^\.(-?[_a-zA-Z][\w-]*)(::?[\w-]+|\[[^\]]*\])*$/.exec(one.trim())?.[1]; if (c) bare.add(c); }
  }
  return { all, bare };
}
/** :has со счётом мест внутри: css → его селекторы. */
const slowHas = (css, text) => [...text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/:has\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g)].filter(([x]) => /:(nth-|first-|last-|only-)/.test(x)).map(([x]) => `${css}: ${x} — счёт мест внутри :has пересчитывает стили всей страницы на каждый новый узел: назови признак классом`);
/** Чужой класс в className: css другого модуля красит его сам либо в своём и общем css его нет вовсе. sheets — css → его классы. */
function styles(rel, text, sheets) {
  if (!/^web\/src\/.*\.tsx$/.test(rel) || TEST.test(rel)) return [];
  const bad = [], mine = (css) => STYLES[css]?.test(rel);
  const words = (n, at) => {
    // слово, с которым сравнивают, — не класс
    if (ts.isBinaryExpression(n) && /^[!=]==?$/.test(n.operatorToken.getText())) return;
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) for (const c of n.text.split(/\s+/)) {
      const has = [...sheets].filter(([, x]) => x.all.has(c)), alien = has.find(([css, x]) => !mine(css) && x.bare.has(c)) ?? (has.some(([css]) => mine(css)) ? undefined : has[0]);
      if (alien) bad.push(`${at(n)}: класс ${c} — из чужих стилей ${alien[0]}: заведи свой или перенеси общее в ${COMMON}`);
    }
    ts.forEachChild(n, (x) => words(x, at));
  };
  each(rel, text, (n, at) => ts.isJsxAttribute(n) && n.initializer && /class(Name|Names)$/i.test(n.name.getText()) && words(n.initializer, at));
  return bad;
}

const moduleOf = (rel) => /^[^/]+\/src\/modules\/([^/]+)\//.exec(rel)?.[1] ?? null;

/** Импорты файла пакета pkg; uses — пакеты, объявленные в его зависимостях. */
function imports(rel, text, pkg, uses) {
  const bad = [];
  const memory = pkg.startsWith("memory/");
  for (const { fileName: name } of ts.preProcessFile(text, true, true).importedFiles) {
    const foreign = packageOf(name);
    if (foreign) {
      if (name === TESTING && !forTests(rel)) bad.push(`${rel}: вход для тестов ${TESTING} в боевом файле — его берут только тесты, стенды и моки`);
      if (memory && !foreign.startsWith("memory/")) bad.push(`${rel}: проект памяти не знает Switchboard — импорт ${name}`);
      else if (foreign !== pkg && !uses.includes(foreign)) bad.push(`${rel}: ${pkg} не может зависеть от ${nameOf(foreign)}`);
      continue;
    }
    if (!name.startsWith(".")) continue;
    const to = path.posix.join(path.posix.dirname(rel), name);
    const toPkg = pkgOf(to);
    if (toPkg !== pkg) {
      if (memory && !to.startsWith("memory/")) bad.push(`${rel}: проект памяти не знает Switchboard — импорт по пути наружу из memory/ (${to})`);
      else bad.push(`${rel}: относительный импорт в чужой пакет ${to} — зови ${nameOf(toPkg)}`);
      continue;
    }
    if (to.startsWith(TESTING_DIR) && !rel.startsWith(TESTING_DIR) && !forTests(rel)) bad.push(`${rel}: вход для тестов ${TESTING} в боевом файле — его берут только тесты, стенды и моки`);
    if (PAGE.test(rel) && layerOf(rel) < layerOf(to)) bad.push(`${rel}: зовёт верхнюю папку (${to}) — порядок: общее, разговор, оболочка, экраны; общее для обоих — в web/src/lib или common.tsx`);
    const dir = ENTRY_DIRS.find((d) => to.startsWith(d + "/"));
    if (dir && !rel.startsWith(dir + "/") && !TEST.test(rel) && to !== dir + "/index.ts") bad.push(`${rel}: импорт внутрь ${dir} мимо входа (${to}) — зови ${dir}/index.ts`);
    const a = moduleOf(rel), b = moduleOf(to);
    // список модулей (src/modules/index.ts) и тесты пакета собирают модули целиком — это их дело
    const assembles = rel === pkg + "/src/modules/index.ts" || rel.startsWith(pkg + "/test/") || TEST.test(rel);
    if (b && a !== b && !assembles && !to.endsWith("/contract.ts")) bad.push(`${rel}: модуль ${a ?? "ядро"} зовёт модуль ${b} мимо его contract.ts (${to})`);
  }
  return bad;
}

export function check(base = root) {
  const bad = [];
  const read = (rel) => fs.readFileSync(path.join(base, rel), "utf8");
  bad.push(...uses(base, read), ...core(base, read));
  for (const rel of files(base, "tools", /\.(ts|mjs)$/)) if (among(LIVE, rel)) bad.push(...waits(rel, read(rel)));
  const sheets = new Map(files(base, "web/src", /\.css$/).map((css) => [css, classesOf(read(css))]));
  for (const css of sheets.keys()) if (!STYLES[css]) bad.push(`${css}: чьи это стили, не сказано — впиши хозяина в STYLES`);
  for (const css of sheets.keys()) bad.push(...slowHas(css, read(css)));
  for (const pkg of PACKAGES) {
    const uses = usesOf(pkg, base);
    for (const rel of files(base, pkg, /\.(ts|tsx|mts)$/)) {
      const text = read(rel);
      bad.push(...waits(rel, text), ...harnessHooks(rel, text), ...roads(rel, text), ...styles(rel, text, sheets), ...imports(rel, text, pkg, uses));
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
