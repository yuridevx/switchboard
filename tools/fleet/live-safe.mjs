// Живая проверка «Сейф»: node tools/fleet/live-safe.mjs [флот] [устройство] [машина]
// Поток между частями: сессия просит секрет инструментом флота, человек кладёт случайное значение, сессии приходит новость, и её команда — sb secret
// run — получает значение переменной через дверь посредника. Команда нарочно печатает значение: в разговор оно уходит точками. И ключ, который человек
// прислал словами: модель видит имя, ключ лежит в сейфе; ответ на вопрос и первую задачу держит host/test/keyish.test.ts.
// В коробке — вторая половина обещания: обоих нет ни в папке коробки (разговоры, журналы, данные машин и служб), ни в базе истории; есть
// они в одном месте — в записях самого сейфа. Что поиск вообще находит, доказывает слово, которое та же команда напечатала рядом.
// Харнес — SB2_HARNESS, SB2_KEY и SB2_MODEL, как у движка.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { answerOf, check, Failed, LIVE_PROJECT, LIVE_PROJECT_OTHER, TOOLS } from "./harness.mjs";
import { mark, say, turn as script } from "./turn.mjs";

/** Папка коробки и её база истории: у живого флота их нет. */
const BOX = process.env.SB2_BOX_STATE, BASE = process.env.SB2_BOX_CH ? new URL(process.env.SB2_BOX_CH) : null;
/** Не данные, а сами программы: их гигабайты, и сборка кладёт их до проверки. */
const PROGRAMS = new Set(["programs", "node_modules"]);
/** Замки: Windows запертое место читать не даёт, а данных в этих файлах нет — у SQLite это -shm, разметка журнала, что лежит рядом. */
const LOCKS = /(-shm|\.lock|\.run)$/;

/** В каких файлах папки лежит слово. Коробка живая: соседняя проверка убирает свою сессию, пока её папку читают. Ушедшее — не в счёт; EPERM так
 *  отвечает Windows о файле, который удаляют, — его ждут: исчезнет или прочтётся. Пропустить нельзя: занятым бывает и файл со значением. */
async function filesWith(t, dir, word) {
  const found = [], want = Buffer.from(word);
  const read = async (at, fn, none) => (await t.wait(`${at} прочитан или исчез`, () => {
    try { return { got: fn() }; } catch (err) { if (err.code !== "ENOENT" && err.code !== "EPERM") throw err; return err.code === "ENOENT" && { got: none }; }
  })).got;
  for (const e of await read(dir, () => fs.readdirSync(dir, { withFileTypes: true }), [])) {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) { if (!PROGRAMS.has(e.name)) found.push(...await filesWith(t, at, word)); continue; }
    if (!e.isFile() || LOCKS.test(e.name)) continue;
    if (await read(at, () => fs.readFileSync(at).includes(want), false)) found.push(path.relative(BOX, at).replaceAll("\\", "/"));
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
  // ключ вида Cloudflare: строчная, заглавная и цифры в нём есть всегда
  const key = `cfut_aZ0918${crypto.randomBytes(40).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 38)}`;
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
    const ran = answerOf(reply.records, TOOLS.command("").tool, (i) => JSON.stringify(i).includes("sb secret run"));
    if (ran.refused || !ran.text.includes(seal)) throw new Failed(`команда значения не получила: ${ran.text.slice(0, 300).replaceAll(value, "ЗНАЧЕНИЕ")}`);
    if (JSON.stringify(await s.records()).includes(value)) throw new Failed("значение — в записях разговора");
    if (!ran.text.includes("значение •••") || !ran.text.includes("ошибка •••")) throw new Failed(`точек на месте значения нет: ${ran.text.slice(0, 300)}`);
    const { used } = (await t.must("secret.list", { project: LIVE_PROJECT })).secrets.find((x) => x.name === name);
    if (used?.[0]?.by !== s.callsign || used[0].run !== "node") throw new Failed(`запуск у секрета: ${JSON.stringify(used)}`);
    return `${seal} · запуск записан: ${used[0].run}`;
  });

  // ввод команды у Antigravity — открытая труба без конца: правка его не читает, иначе ход встал бы здесь
  await t.step("срок сессия правит командой sb secret edit: значение прежнее", async () => {
    const ran = answerOf((await s.turn(script(TOOLS.command(`sb secret edit ${name} --until 2099-03-12`), say("готово")))).records, TOOLS.command("").tool, (i) => JSON.stringify(i).includes("sb secret edit"));
    const row = (await t.must("secret.list", { project: LIVE_PROJECT })).secrets.find((x) => x.name === name);
    if (ran.refused || !ran.text.includes(`поправлено: ${name}`) || row.until !== Date.UTC(2099, 2, 12) || !row.put) throw new Failed(`правка срока: ${ran.text.slice(0, 200)} · ${JSON.stringify(row)}`);
    return `до ${new Date(row.until).toISOString().slice(0, 10)}`;
  });

  // чьё: решение владельца 31 дек. 2026 — проект просит доступ к лежащему у другого; page/d-safe-share. Список сейфа шаг сессии не зовёт: в журнал прогона легли бы настоящие имена
  await t.step("лежащее у другого проекта: сессия просит доступ, до слова человека значения нет, дал — команда его получила", async () => {
    const same = { project: LIVE_PROJECT_OTHER, name: `${name}-there` }, here = `${name}-here`, words = { why: "проверка сейфа", without: "скажу, что не вышло" };
    t.defer(`секрет ${same.name}`, (go) => go("secret.remove", same));
    await t.must("secret.put", { ...same, about: `${about}: чужой`, vars: { LIVE_THERE: "Токен" }, values: { LIVE_THERE: value } });
    const run = async () => answerOf((await s.turn(script(TOOLS.command(`sb secret run ${here} -- node ${s.cwd}/there.mjs`), say("готово")))).records, TOOLS.command("").tool, (i) => JSON.stringify(i).includes("sb secret run"));
    await t.node(s.machine, `fs.writeFileSync(${JSON.stringify(`${s.cwd}/there.mjs`)}, ${JSON.stringify(`import { createHash } from "node:crypto";console.log("печать-" + createHash("sha256").update(process.env.LIVE_THERE ?? "").digest("hex").slice(0, 24));`)})`);
    const got = answerOf((await s.turn(script(TOOLS.fleet("secret_ask", { name: here, same, ...words }), say("попросила")))).records, "secret_ask");
    if (got.refused || JSON.parse(got.text).same?.name !== same.name) throw new Failed(`secret_ask с same: ${got.text.slice(0, 300)}`);
    if ((await run()).text.includes(seal)) throw new Failed("значение отдано до слова человека");
    await t.must("secret.put", { project: LIVE_PROJECT, name: here, same });
    const ran = await run();
    if (ran.refused || !ran.text.includes(seal)) throw new Failed(`команда значения не получила: ${ran.text.slice(0, 300).replaceAll(value, "ЗНАЧЕНИЕ")}`);
    return `${same.project}/${same.name} → ${here}`;
  });

  // чьё: слово владельца 24 дек. 2026 — «сейфовое хранилище и передача секретов»; page/d-secrets, «Ключ, пришедший сообщением»
  await t.step("ключ сообщением: модель видит имя, ключ — в сейфе проекта от имени сессии", async () => {
    const at = mark(`word-${t.tag}`), reply = await s.turn(`Метка ${at}, токен ${key} для сайта.\n\n${script(say(`{в контексте ${at}}`))}`);
    const row = (await t.must("secret.list", { project: LIVE_PROJECT })).secrets.find((x) => x.put?.by === s.callsign && x.vars.CLOUDFLARE_API_TOKEN);
    if (!row) throw new Failed("ключа от имени сессии в сейфе нет");
    t.defer(`секрет ${row.name}`, (go) => go("secret.remove", { project: LIVE_PROJECT, name: row.name }));
    // сперва записи: ниже отказ цитирует ответ модели, и ключ попал бы в журнал прогона
    if (JSON.stringify(await s.records()).includes(key)) throw new Failed("ключ — в записях разговора");
    reply.named(row.name);
    end = reply.end;
    return `в сейфе ${row.name}`;
  });

  if (BOX) await t.step("в папке коробки значение лежит только в записях сейфа: ни разговоров, ни журналов, ни данных машин", async () => {
    const own = [];
    for (const secret of [value, key]) {
      const files = await filesWith(t, BOX, secret), places = new Set(files.map((f) => f.replace(/-wal$/, "")));
      if (places.size !== 1 || !/^data\/.*Records.*\.sqlite$/.test([...places][0])) throw new Failed(`${secret === key ? "ключ из сообщения найден" : "значение найдено"}: ${files.join(", ") || "нигде — сейф его не хранит?"}`);
      own.push(...files);
    }
    const seen = await filesWith(t, BOX, seal);
    if (!seen.some((f) => f.startsWith(`${s.machine}/`))) throw new Failed(`слово той же команды в папке машины не найдено — поиск слеп: ${seen.join(", ")}`);
    return `значение и ключ: 1 база, находок ${own.length} · слово команды рядом: файлов ${seen.length}`;
  });

  if (BOX && BASE && !t.lacks("clickhouse")) await t.step("в базе истории значения 0 раз", async () => {
    await s.history(end.seq);
    const seen = await tablesWith(t.fetch, seal);
    if (!seen.length) throw new Failed("слова той же команды в базе нет — поиск слеп");
    const own = [...await tablesWith(t.fetch, value), ...await tablesWith(t.fetch, key)];
    if (own.length) throw new Failed(`значение найдено: ${own.join(", ")}`);
    return `таблиц со значением 0 · со словом команды: ${seen.join(", ")}`;
  });
});
