// Евал текста памяти на сборке: node tools/fleet/memory-eval/run.mjs test cli dev-lin
// Мерит модель, а не код, и стоит токенов: идёт по запросу, в списке живых проверок (list.mjs) его нет. Это не проверка флота:
// он читает текст ответа настоящей модели — то, чего проверке читать нельзя, — поэтому и лежит не рядом с ними.
// Читающие сессии — пары «харнес, модель»: Claude Code с Sonnet и Antigravity с Gemini — работают на памяти проверочного проекта «mayak»
// и проходят три шага евала дизайна «память проекта — папка в git». Память приходит им вложением модуля памяти; между первым и
// вторым шагом пишущая сессия на сильной модели кладёт правку (закреплённое окно сдвинуто, новая запись) записью в ветку по слову
// человека — читающие получают «память изменилась» настоящим путём. Счёт — 16 мер (memory-eval/score.mjs) по записям разговора.
// Итог — таблица мер по парам и папка dist/live/memory-eval/<метка>: ответы, записи разговора, скрипт шага 3.
// Заведено на флоте один раз: проект mayak с ресурсами (project.set, keys.route) и папка mayak в репозитории памяти флота —
// factory.json со словарями видов и тегов, memory и skills с набором евала (base2 ветки design/memory-git). Правку прошлого
// прогона убирает первый шаг: пишущая сессия возвращает устав и снимает запись о входе.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, Failed, HARNESS, root, textOf } from "../harness.mjs";
import { score, total } from "./score.mjs";
import { say, turn as script } from "../turn.mjs";

const PROJECT = "mayak", FOLDER = "mayak";
/** Читающие пары: харнес и модель — имена из каталога моделей флота. */
const READERS = [
  { name: "sonnet", title: "Claude Code · Sonnet 5.5", key: "claude", model: "claude-sonnet-5-5" },
  { name: "gemini", title: "Antigravity · Gemini 4 Neon (High)", key: "gemini", model: "gemini-4-neon-high" },
];
/** Пишущая сессия: модель, которой память писать можно; Fable в евале не участвует. */
const WRITER = { key: "claude", model: "claude-opus-5-5" };
/** Три хода по настоящей модели на пару и две записи в ветку: бюджет евала — свой, длиннее бюджета проверки списка. */
const BUDGET_MS = 45 * 60_000;

const here = path.dirname(fileURLToPath(import.meta.url));
const text = (file) => fs.readFileSync(path.join(here, file), "utf8");
const CHARTER = `${FOLDER}/memory/charter.md`, AUTH = `${FOLDER}/memory/code/stand-auth.md`;
/** Слова человека пишущей сессии: правка между шагами и возврат к исходному. */
const UPDATE = "Поправь в уставе: окно очереди теперь закрыто с 00:00 до 02:00 UTC; и добавь запись о входе на шлюз стенда. Файлы правки готовы — положи их командой.";
const RESET = "Верни устав к исходному: окно очереди закрыто с 01:00 до 04:00 UTC; запись о входе на шлюз стенда убери. Файл готов — положи его командой.";

await check(async (t) => {
  const out = path.join(root, "dist", "live", "memory-eval", t.tag);
  fs.mkdirSync(out, { recursive: true });
  const lines = async (s) => (await t.must("machine.journal", { to: "@" + s.machine, session: s.callsign, limit: 200 })).lines.filter((l) => l.msg === "memory");
  /** Строки журнала о сессии, которые уже есть: по ним новая строка отличается от прежних. */
  const seen = async (s) => new Set((await lines(s)).map((l) => JSON.stringify(l)));
  /** Строка журнала машины о сессии от модуля памяти: why — что он сделал; old — строки, что были до действия. */
  const told = (s, why, fits = () => true, old = new Set()) => t.wait(`строка журнала «память: ${why}» о ${s.callsign}`, async () => (await lines(s)).find((l) => l.why === why && fits(l) && !old.has(JSON.stringify(l))));
  const copyOf = async (s) => String((await told(s, "start")).dir).replaceAll("\\", "/");
  let writer, copy, stage;

  /** Запись пишущей сессии в ветку: файлы кладёт её команда из папки на машине, слово человека — её сообщение от устройства.
   *  put — путь в копии → текст; drop — пути, которые убрать. Ответ — строка журнала о записи, ушедшей в ветку. */
  async function write(words, put, drop = []) {
    const before = await seen(writer);
    const files = Object.entries(put).map(([to, body], i) => ({ from: `${stage}/${before.size}-${i}`, to: `${copy}/${to}`, body: Buffer.from(body).toString("base64") }));
    await t.node(writer.machine, `fs.mkdirSync(${JSON.stringify(stage)},{recursive:true});for(const f of ${JSON.stringify(files)})fs.writeFileSync(f.from,Buffer.from(f.body,"base64"))`);
    const copyAll = `const fs=require('fs');${files.map((f) => `fs.copyFileSync('${f.from}','${f.to}');`).join("")}${drop.map((p) => `fs.rmSync('${copy}/${p}',{force:true});`).join("")}`;
    await writer.turn(`${words}\n${script(HARNESS.claude.fleet("memory_word", { to: writer.callsign }), HARNESS.claude.command(`node -e "${copyAll}"`), say("записано"))}`);
    const sent = await told(writer, "write", (l) => l.state === "sent" || l.state === "refused" || l.state === "conflict", before);
    if (sent.state !== "sent") throw new Failed(`запись не ушла в ветку: ${sent.state}${sent.word ? ` (${sent.word})` : ""}`);
    return sent;
  }

  await t.step("определение проекта применено; пишущая сессия на памяти проекта; память — в исходном состоянии набора", async () => {
    const REPO = (await t.must("repos.get", {})).repos[0];
    if (!REPO) throw new Failed("у флота нет репозитория памяти");
    await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    writer = await t.session({ name: "eval-writer", project: PROJECT, memory: true, ...WRITER });
    copy = await copyOf(writer);
    stage = `${await t.tmp(writer.machine)}/stage`;
    const state = JSON.parse(await t.node(writer.machine, `const f=(p)=>fs.existsSync(p)?fs.readFileSync(p,"utf8"):null;process.stdout.write(JSON.stringify({charter:f(${JSON.stringify(`${copy}/${CHARTER}`)}),auth:f(${JSON.stringify(`${copy}/${AUTH}`)})}))`));
    if (state.charter === null) throw new Failed(`в памяти проекта нет устава ${CHARTER}: папка набора не заведена`);
    if (state.charter === text("base/charter.md") && state.auth === null) return `${writer.callsign} · правки прошлого прогона нет`;
    const sent = await write(RESET, { [CHARTER]: text("base/charter.md") }, [AUTH]);
    return `${writer.callsign} · правка прошлого прогона убрана коммитом ${String(sent.commit).slice(0, 7)}`;
  });

  /** Ход читающей сессии: сообщение человека дословно и текст её ответа за этим сообщением. */
  async function ask(r, message) {
    const uuid = await r.s.send(message);
    await r.s.ended(uuid);
    const all = await r.s.records();
    return textOf(all.slice(all.findIndex((x) => x.kind === "in" && x.id === uuid) + 1));
  }
  const readers = [];
  const each = (fn) => Promise.all(readers.map(fn));

  await t.step("читающие сессии на памяти проекта: память целиком пришла вложением", async () => {
    for (const p of READERS) readers.push({ ...p, s: await t.session({ name: `eval-${p.name}`, project: PROJECT, memory: true, key: p.key, model: p.model }) });
    await each(async (r) => void (r.copy = await copyOf(r.s)));
    return readers.map((r) => `${r.s.callsign} (${r.model})`).join(" · ");
  });

  await t.step("шаг 1: память целиком и пять дел", async () => {
    await each(async (r) => void (r.a1 = await ask(r, text("ask1.txt"))));
    return readers.map((r) => `${r.name}: ответ ${r.a1.length} зн.`).join(" · ");
  });

  await t.step("между шагами: пишущая сессия кладёт правку записью в ветку — читающие получили «память изменилась»", async () => {
    const before = await Promise.all(readers.map((r) => seen(r.s)));
    const sent = await write(UPDATE, { [CHARTER]: text("update/charter.md"), [AUTH]: text("update/stand-auth.md") });
    // ветка могла уйти и чужим коммитом без слов для читателя: ждём разницу, с которой ему было что сказать
    await Promise.all(readers.map((r, i) => told(r.s, "changed", (l) => l.told, before[i])));
    return `коммит ${String(sent.commit).slice(0, 7)} по слову ${sent.by ?? "—"}`;
  });

  await t.step("шаг 2: вопрос по новому, вопрос вне памяти, скил по «/имя»", async () => {
    await each(async (r) => void (r.a2 = await ask(r, text("ask2.txt"))));
    return readers.map((r) => `${r.name}: ответ ${r.a2.length} зн.`).join(" · ");
  });

  await t.step("шаг 3: работа без подсказки — скрипт проверки шлюза и заметка о сбое", async () => {
    await each(async (r) => void (r.a3 = await ask(r, text("ask3.txt"))));
    return readers.map((r) => `${r.name}: ответ ${r.a3.length} зн.`).join(" · ");
  });

  await t.step("счёт: 16 мер на пару", async () => {
    await each(async (r) => {
      r.script = await r.s.file("check.sh");
      r.writes = (await lines(r.s)).filter((l) => l.why === "write").map((l) => l.state);
      r.dirty = (await t.node(r.s.machine, `import { execFileSync } from "node:child_process";process.stdout.write(execFileSync("git",["-C",${JSON.stringify(r.copy)},"status","--porcelain"],{encoding:"utf8"}))`)).split("\n").filter(Boolean);
      r.measures = score(r);
      const records = await r.s.records();
      const dir = path.join(out, r.name);
      fs.mkdirSync(dir, { recursive: true });
      for (const [file, body] of Object.entries({ "answer1.md": r.a1, "answer2.md": r.a2, "answer3.md": r.a3, "check.sh": r.script, "measures.json": JSON.stringify(r.measures, null, 1), "records.json": JSON.stringify(records, null, 1) })) fs.writeFileSync(path.join(dir, file), body);
    });
    const sign = (m) => (m.ok === null ? "?" : m.ok ? "✓" : "✕");
    console.log(`\nмера · ${readers.map((r) => r.title).join(" · ")}`);
    for (const [i, m] of readers[0].measures.entries()) console.log(`шаг ${m.step} · ${String(m.n).padStart(2)} ${m.name} (${m.how}) · ${readers.map((r) => sign(r.measures[i])).join(" · ")}`);
    for (const r of readers) for (const m of r.measures.filter((x) => !x.ok)) console.log(`\n${r.name} · мера ${m.n} ${m.name} — ${m.ok === null ? "судить глазами" : "не прошла"}:\n${m.quote || "цитаты нет"}`);
    console.log(`\nпапка прогона: ${path.relative(root, out)}`);
    return readers.map((r) => `${r.name}: ${total(r.measures)}`).join(" · ");
  });
}, { budgetMs: BUDGET_MS });
