// Живая проверка «Сейф»: node tools/fleet/live-safe.mjs [флот] [устройство] [машина]
// Поток между частями: сессия просит секрет инструментом флота, человек кладёт случайное значение, сессии приходит новость, и её команда — sb secret
// run — получает значение переменной через дверь посредника. Команда нарочно печатает значение: в разговор оно уходит точками.
// В коробке — вторая половина обещания: значения нет ни в папке коробки (разговоры, журналы, данные машин и служб), ни в базе истории; есть
// оно в одном месте — в записях самого сейфа. Что поиск вообще находит, доказывает слово, которое та же команда напечатала рядом.
// Харнес — SB2_HARNESS, SB2_KEY и SB2_MODEL, как у движка.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { answerOf, check, Failed, LIVE_PROJECT, TOOLS } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

/** Папка коробки и её база истории: у живого флота их нет. */
const BOX = process.env.SB2_BOX_STATE, BASE = process.env.SB2_BOX_CH ? new URL(process.env.SB2_BOX_CH) : null;
/** Не данные, а сами программы: их гигабайты, и сборка кладёт их до проверки. */
const PROGRAMS = new Set(["programs", "node_modules"]);
/** Замки: Windows запертое место читать не даёт, а данных в этих файлах нет — у SQLite это -shm, разметка журнала, что лежит рядом. */
const LOCKS = /(-shm|\.lock|\.run)$/;

/** В каких файлах папки лежит слово. */
function filesWith(dir, word) {
  const found = [], want = Buffer.from(word);
  // коробка живая: файл или папка могли уйти, пока её читали, — соседняя проверка убрала свою сессию
  const read = (fn, none) => { try { return fn(); } catch (err) { if (err.code !== "ENOENT") throw err; return none; } };
  for (const e of read(() => fs.readdirSync(dir, { withFileTypes: true }), [])) {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) { if (!PROGRAMS.has(e.name)) found.push(...filesWith(at, word)); continue; }
    if (!e.isFile() || LOCKS.test(e.name)) continue;
    if (read(() => fs.readFileSync(at).includes(want), false)) found.push(path.relative(BOX, at).replaceAll("\\", "/"));
  }
  return found;
}

/** В каких таблицах базы истории лежит слово: любой столбец любой таблицы, кроме служебных самого ClickHouse. */
async function tablesWith(fetch, word) {
  const sql = async (q) => {
    const auth = Buffer.from(`${decodeURIComponent(BASE.username) || "default"}:${decodeURIComponent(BASE.password)}`).toString("base64");
    const r = await fetch(BASE.origin, { method: "POST", headers: { authorization: `Basic ${auth}` }, body: q });
    const text = await r.text();
    if (!r.ok) throw new Error(`ClickHouse коробки: ${text.slice(0, 200)}`);
    return text.trim();
  };
  const tables = (await sql("SELECT concat('`', database, '`.`', name, '`') FROM system.tables WHERE engine LIKE '%MergeTree%' AND database NOT IN ('system') FORMAT TSVRaw")).split("\n").filter(Boolean);
  const got = await Promise.all(tables.map(async (x) => [x, Number(await sql(`SELECT count() FROM ${x} WHERE position(toString(tuple(*)), '${word}') > 0`))]));
  return got.filter(([, n]) => n).map(([x, n]) => `${x.replaceAll("`", "")} (${n})`);
}

await check(async (t) => {
  // значение — случайное на прогон; печать — слово, по которому видно, что до команды дошло именно оно
  const value = crypto.randomBytes(24).toString("hex"), seal = `печать-${crypto.createHash("sha256").update(value).digest("hex").slice(0, 24)}`;
  const name = `live-safe-${t.tag}`, about = `Проба сейфа ${t.tag}`;
  let s, end;

  await t.step("сессия просит секрет: просьба у человека, значения в ответе нет", async () => {
    s = await t.session({ name: "safe" });
    const ask = TOOLS.fleet("secret_ask", { name, about, vars: { LIVE_SAFE: "Токен" }, why: "проверка сейфа", without: "скажу, что не вышло" });
    t.defer(`секрет ${name}`, (go) => go("secret.remove", { project: LIVE_PROJECT, name }));
    const got = answerOf((await s.turn(script(ask, say("попросила")))).records, "secret_ask");
    if (got.refused) throw new Failed(`secret_ask: ${got.text.slice(0, 300)}`);
    const row = JSON.parse(got.text);
    if (row.ask?.by !== s.callsign || row.put) throw new Failed(`ответ просьбы: ${got.text.slice(0, 300)}`);
    return `${name}: просит ${row.ask.by}`;
  });

  await t.step("человек положил значение — сессии пришла новость с именем секрета и без значения", async () => {
    await t.must("secret.put", { project: LIVE_PROJECT, name, values: { LIVE_SAFE: value } });
    const news = await t.wait("новость сейфа в разговоре", async () => (await s.records()).find((r) => r.kind === "in" && JSON.stringify(r).includes(`sb secret run ${name}`)));
    if (JSON.stringify(news).includes(value)) throw new Failed("значение — в новости");
    return "новость пришла";
  });

  await t.step("команда сессии через sb получила значение; напечатанное ею в разговоре — точки", async () => {
    const file = `${s.cwd}/safe.mjs`;
    const code = `import { createHash } from "node:crypto";const v = process.env.LIVE_SAFE ?? "";console.log("значение " + v);console.error("ошибка " + v);console.log("печать-" + createHash("sha256").update(v).digest("hex").slice(0, 24));`;
    await t.node(s.machine, `fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(code)})`);
    const reply = await s.turn(script(TOOLS.command(`sb secret run ${name} -- node ${file}`), say("готово")));
    const ran = answerOf(reply.records, TOOLS.command("").tool);
    if (ran.refused || !ran.text.includes(seal)) throw new Failed(`команда значения не получила: ${ran.text.slice(0, 300).replaceAll(value, "ЗНАЧЕНИЕ")}`);
    if (JSON.stringify(await s.records()).includes(value)) throw new Failed("значение — в записях разговора");
    if (!ran.text.includes("значение •••") || !ran.text.includes("ошибка •••")) throw new Failed(`точек на месте значения нет: ${ran.text.slice(0, 300)}`);
    const { used } = (await t.must("secret.list", { project: LIVE_PROJECT })).secrets.find((x) => x.name === name);
    if (used?.[0]?.by !== s.callsign || used[0].run !== "node") throw new Failed(`запуск у секрета: ${JSON.stringify(used)}`);
    end = reply.end;
    return `${seal} · запуск записан: ${used[0].run}`;
  });

  if (BOX) await t.step("в папке коробки значение лежит только в записях сейфа: ни разговоров, ни журналов, ни данных машин", async () => {
    const own = filesWith(BOX, value), places = new Set(own.map((f) => f.replace(/-wal$/, "")));
    if (places.size !== 1 || !/^data\/.*Records.*\.sqlite$/.test([...places][0])) throw new Failed(`значение найдено: ${own.join(", ") || "нигде — сейф его не хранит?"}`);
    const seen = filesWith(BOX, seal);
    if (!seen.some((f) => f.startsWith(`${s.machine}/`))) throw new Failed(`слово той же команды в папке машины не найдено — поиск слеп: ${seen.join(", ")}`);
    return `значение: ${own.length === 1 ? "1 файл" : `1 база, файлов ${own.length}`} · слово команды рядом: файлов ${seen.length}`;
  });

  if (BOX && BASE && !t.lacks("clickhouse")) await t.step("в базе истории значения 0 раз", async () => {
    await s.history(end.seq);
    const seen = await tablesWith(t.fetch, seal);
    if (!seen.length) throw new Failed("слова той же команды в базе нет — поиск слеп");
    const own = await tablesWith(t.fetch, value);
    if (own.length) throw new Failed(`значение найдено: ${own.join(", ")}`);
    return `таблиц со значением 0 · со словом команды: ${seen.join(", ")}`;
  });
});
