// Ключ в словах человека: node tools/fleet/live-secret-words.mjs [флот] [устройство] [машина]
// Случайный ключ приходит сессии сообщением, ответом на её вопрос и первой задачей. Модель видит имя, ключ лежит в сейфе проекта, а в истории флота,
// в записях разговора и в папке машины его нет нигде.
// чьё: слово владельца 24 дек. 2026 — «сейфовое хранилище и передача секретов»; запись памяти проекта «Дизайн: сейф секретов», «Ключ, пришедший сообщением».
import { randomBytes } from "node:crypto";
import { check, Failed, TOOLS } from "./harness.mjs";
import { mark, say, turn as script } from "./turn.mjs";

/** Случайный ключ вида Cloudflare: строчная, заглавная и цифры в нём есть всегда. */
const secret = () => `cfut_aZ0918${randomBytes(40).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 38)}`;
const NAMED = /\[ключ — в сейфе: ([a-z0-9-]+)\]/;

await check(async (t) => {
  const { tag } = t, keys = [], talks = [];
  let s, word = 0;
  /** Имя, под которым ключ лёг в сейф: им он назван в тексте; запись сейфа положена машиной от имени сессии. */
  async function kept(x, text, key) {
    const name = NAMED.exec(text)?.[1];
    if (!name) throw new Failed(`на месте ключа имени нет: ${text.replaceAll(key, "КЛЮЧ").slice(0, 200)}`);
    const { project } = (await x.row()).spec;
    t.defer(`секрет ${name}`, (go) => go("secret.remove", { project, name }));
    const row = (await t.must("secret.list", { project })).secrets.find((r) => r.name === name);
    if (row?.put?.by !== x.callsign || !row.vars.CLOUDFLARE_API_TOKEN) throw new Failed(`в сейфе ${name}: ${JSON.stringify(row ?? "нет")}`);
    return name;
  }
  /** Слова с ключом и сценарием: модель повторяет строку своего контекста, где стоит метка. */
  const words = (key) => {
    const at = mark(`${tag}-${++word}`);
    keys.push(key);
    return { at, text: `Метка ${at}, токен ${key} для сайта.\n\n${script(say(`{в контексте ${at}}`))}` };
  };
  const line = (reply) => reply.records.flatMap((r) => (r.kind === "out" ? r.parts : [])).map((p) => p.text ?? "").join("\n");

  await t.step("ключ сообщением: модель видит имя, ключ — в сейфе проекта", async () => {
    s = await t.session({ name: "sec" });
    const key = secret(), { at, text } = words(key), reply = await s.turn(text);
    if (!reply.has(at)) throw new Failed(`слов с меткой модель не видела · ${reply.quote}`);
    talks.push([s, reply.end.seq]);
    return `в сейфе ${await kept(s, line(reply), key)}`;
  });

  await t.step("ключ ответом на вопрос сессии: до модели дошло имя", async () => {
    const key = secret();
    keys.push(key);
    const sent = await s.send(script(TOOLS.question("Токен?", ["нет", "позже"]), say("выбрано: {итог 1}")));
    const ask = await t.wait("вопрос в строке сессии", async () => (await s.row())?.ask);
    await t.must("answer", { to: s.callsign, ask: ask.id, answer: { answers: { "Токен?": `вот ${key}` } } });
    const reply = await s.ended(sent);
    talks.push([s, reply.end.seq]);
    return `в сейфе ${await kept(s, line(reply), key)}`;
  });

  await t.step("ключ в первой задаче новой сессии: ни в заголовке, ни в разговоре его нет", async () => {
    const key = secret(), { text } = words(key), first = await t.session({ name: "sec-first", prompt: text });
    talks.push([first, first.first.end.seq]);
    const { title } = await first.row();
    if (!title?.includes("[ключ]")) throw new Failed(`заголовок: ${String(title).replaceAll(key, "КЛЮЧ")}`);
    return `заголовок «${title}» · в сейфе ${await kept(first, line(first.first), key)}`;
  });

  await t.step("ключа нет ни в истории флота, ни в папке машины", async () => {
    // история догнала конец последнего хода каждого разговора: искать в ней уже есть что
    for (const [x, seq] of talks) {
      const h = JSON.stringify(await x.history(seq)), left = keys.filter((k) => h.includes(k)).length;
      if (!h.includes(tag) || left) throw new Failed(`история ${x.callsign}: ключей ${left}, метка ${h.includes(tag) ? "есть" : "не видна"}`);
    }
    // сам скрипт поиска ложится в папку машины: ключи в нём задом наперёд
    const back = keys.map((k) => [...k].reverse().join(""));
    const found = JSON.parse(await t.node(s.machine, `import path from "node:path";
      const keys = ${JSON.stringify(back)}.map((k) => [...k].reverse().join("")), tag = ${JSON.stringify(tag)}, out = { files: 0, tag: 0, left: [] };
      const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== "programs") walk(p); continue; }
        if (!e.isFile()) continue;
        let body; try { body = fs.readFileSync(p); } catch { continue; }
        out.files++; if (body.includes(tag)) out.tag++; if (keys.some((k) => body.includes(k))) out.left.push(path.relative(process.env.SB_HOME, p)); } };
      walk(process.env.SB_HOME); process.stdout.write(JSON.stringify(out));`));
    // метка сессии на диске есть: поиск смотрит туда, где разговор лежит
    if (!found.tag || found.left.length) throw new Failed(`файлов ${found.files}, с меткой ${found.tag}, с ключом: ${found.left.join(", ") || "нет"}`);
    return `ключей ${keys.length} · разговоров ${talks.length} · файлов ${found.files}, с меткой ${found.tag}, с ключом 0`;
  });
});
