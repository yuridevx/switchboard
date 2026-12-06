// Живая проверка «Файлов сессии» на настоящем флоте: node tools/fleet/live-files.mjs [флот] [устройство] [машина]
// Своя сессия на машине (провайдер и модель — SB2_KEY и SB2_MODEL), настоящий браузер на выложенной странице:
//   человек загружает файл из поля ввода → файл в хранилище и в папке сессии; сессия читает загруженное; сессия отправляет файл инструментом —
//   содержимое мимо её разговора; сессия выкладывает сайт — он открывается на своём адресе, с панелью и своей базой, и удаляется; большой файл с телефона в папку сессии и обратно — секунды.
// Размер большого файла — SB2_BIG_MB (по умолчанию 100). KEEP=1 — сессию не убирать. Снимки — dist/live/files.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { answerOf, callsOf, check, Failed, LIVE_PROJECT_OTHER } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

const BIG_MB = Number(process.env.SB2_BIG_MB ?? 100);
const sha = (file) => new Promise((done, fail) => {
  const h = crypto.createHash("sha256");
  fs.createReadStream(file).on("data", (d) => h.update(d)).on("end", () => done(h.digest("hex"))).on("error", fail);
});
/** Файл случайных байт: содержимое, которого нет ни в одном разговоре. */
function randomFile(file, mb) {
  const fd = fs.openSync(file, "w");
  for (let i = 0; i < mb; i++) fs.writeSync(fd, crypto.randomBytes(1024 * 1024));
  fs.closeSync(fd);
  return file;
}
/** Вызовы инструмента, чьё имя кончается на tool и чей ввод подошёл. */
const usesOf = (records, tool, fits) => callsOf(records).filter((c) => c.tool.endsWith(tool) && fits(c.input));
/** Ответ последнего такого вызова: разобранный JSON; отказ инструмента — красный с его словами. */
function jsonOf(records, tool, fits) {
  const a = answerOf(records, tool, fits);
  if (a.refused) throw new Failed(`${tool} отказал: ${a.text.slice(0, 200)}`);
  return JSON.parse(a.text);
}

await check(async (t) => {
  // файлы проверки на этом компьютере: случайные байты туда, скачанное обратно
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sb2-live-files-"));
  t.defer("папка файлов проверки", async () => void fs.rmSync(tmp, { recursive: true, force: true }));
  let s, page;
  const box = () => page.getByLabel("Сообщение сессии");
  /** Строки журнала машины о своей сессии. */
  const journal = async () => (await t.must("machine.journal", { to: "@" + t.machine, session: s.callsign, limit: 200 })).lines;
  /** Файл — в поле ввода страницы, сообщение — Enter; ждём, пока ход возьмёт сообщение: среди записей разговора — входящее с файлом по имени. Ответ — запись сообщения. */
  async function uploadFromPage(file, text) {
    const name = path.basename(file);
    await page.locator('input[type="file"]').first().setInputFiles(file);
    await t.wait(`файл ${name} приложен к сообщению`, () => page.getByRole("button", { name: `Убрать ${name}` }).isVisible());
    await box().fill(text);
    const t0 = Date.now();
    await box().press("Enter");
    const again = page.getByRole("button", { name: "Отправить ещё раз" });
    const said = await t.wait(`сообщение с ${name} принято машиной`, async () => {
      // файл не уложился в предел одного запроса — страница предлагает человеку отправить ещё раз: это отказ шага, жать за человека проверка не станет
      if (await again.count()) throw new Failed(`сообщение с ${name} не ушло с первой отправки: страница предлагает «Отправить ещё раз»`);
      return (await s.records()).findLast((r) => r.kind === "in" && r.files?.some((f) => f.name === name));
    }, () => "входящего с файлом среди записей разговора ещё нет");
    return { uuid: said.id, file: said.files.find((f) => f.name === name), text: said.text, ms: Date.now() - t0 };
  }
  /** Что страница показывает о файле: сколько его карточек в ленте, есть ли в последней кнопка «Скачать» и последние записи ленты —
   *  в «видел» красного шага: по этому видно, не дошла запись до страницы или кнопку не нажать. */
  const shown = (fileName) => page.evaluate((name) => {
    const cards = [...document.querySelectorAll(".fileshow")].filter((c) => c.dataset.file?.endsWith(name));
    const save = !!cards.at(-1) && [...cards.at(-1).querySelectorAll("button")].some((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes("Скачать"));
    const feed = [...document.querySelectorAll(".feed-in > *")].slice(-3).map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 50));
    return `карточек ${name}: ${cards.length}, кнопка «Скачать» в последней: ${save ? "есть" : "нет"}; конец ленты: ${feed.join(" | ") || "пусто"}`;
  }, fileName);
  /** «Скачать» в карточке или строке файла: содержимое на диск, его хэш. what — имя ожидания: скачивание кончено, когда файл лёг на диск. */
  async function downloadFromPage(scope, fileName, what = `скачивание ${fileName} со страницы`) {
    let saved, failed, seen = "";
    const save = (d) => {
      const to = path.join(tmp, "back-" + d.suggestedFilename());
      d.saveAs(to).then(() => (saved = { name: d.suggestedFilename(), to }), (e) => (failed = e));
    };
    page.once("download", save);
    const button = scope.getByRole("button", { name: `Скачать ${fileName}` }).first();
    await t.wait(`кнопка «Скачать ${fileName}» на странице`, async () => (await button.isVisible()) || void (seen = await shown(fileName)), () => seen);
    await button.click();
    const got = await t.wait(what, async () => {
      if (failed) throw failed;
      return saved ?? void (seen = await shown(fileName));
    }, () => seen);
    return { name: got.name, hash: await sha(got.to), size: fs.statSync(got.to).size };
  }

  await t.step("приглашение принято, разговор сессии открыт", async () => {
    s = await t.session({ name: "files" });
    page = await t.page({ width: 1280, height: 900, acceptDownloads: true, console: true });
    await page.goto(t.base + "/#/work/" + s.callsign);
    await t.wait("поле сообщения сессии", () => box().isVisible());
    return s.callsign;
  });

  await t.step("страница кладёт 5 МиБ в хранилище и читает обратно — хэш сходится; файл встал в папку сессии", async () => {
    const file = randomFile(path.join(tmp, "five.bin"), 5);
    const hash = await sha(file);
    const up = await uploadFromPage(file, script(say("принято")));
    if (up.file.hash !== hash || up.file.size !== 5 * 1024 * 1024) throw new Failed(`в сообщении не тот файл: ${JSON.stringify(up.file)}`);
    if (String(up.text).includes("Загружены файлы")) throw new Failed("лента получила строку уведомления, а не разобранное");
    await s.ended(up.uuid);
    const back = await downloadFromPage(page.locator('.me-file[data-file="five.bin"]'), "five.bin");
    if (back.hash !== hash || back.name !== "five.bin") throw new Failed(`скачалось не то: ${JSON.stringify(back)}`);
    return `туда ${up.ms} мс, хэш ${hash.slice(0, 12)}…`;
  });

  await t.step("сессия читает загруженный файл: инструмент вернул его содержимое", async () => {
    const word = "слово-" + crypto.randomBytes(4).toString("hex");
    const file = path.join(tmp, "secret.txt");
    fs.writeFileSync(file, word + "\n");
    const up = await uploadFromPage(file, script(tool("Read", { file_path: `${s.cwd}/uploads/secret.txt` }), say("прочитано")));
    // что вернул инструмент — из записи его результата в ленте
    const read = answerOf((await s.ended(up.uuid)).records, "Read");
    if (read.refused || !read.text.includes(word)) throw new Failed(`инструмент не вернул содержимое файла: ${read.text.slice(0, 120)}`);
    return word;
  });

  await t.step("сессия отправляет файл инструментом: в хранилище он целиком, в её разговоре содержимого нет", async () => {
    // файл в папке сессии кладёт сама проверка: предмет шага — отправка, а не запись файла моделью
    await t.node(s.machine, `import crypto from "node:crypto";fs.mkdirSync(${JSON.stringify(s.cwd + "/out")}, { recursive: true });fs.writeFileSync(${JSON.stringify(s.cwd + "/out/data.txt")}, crypto.randomBytes(150000).toString("hex"))`);
    await s.turn(script(tool("mcp__fleet__file_send", { to: s.callsign, path: "out/data.txt", title: "Данные" }), say("отправлено")));
    const records = await s.records();
    // путь сессия называет и от своей папки, и полным; вызов, потерянный на обрыве связи машины, она повторяет — число вызовов идёт в заметку шага
    const mine = (i) => String(i.path).replaceAll("\\", "/").endsWith("out/data.txt");
    const calls = usesOf(records, "file_send", mine).length;
    const sent = jsonOf(records, "file_send", mine);
    if (sent.name !== "data.txt" || sent.size !== 300_000 || Object.keys(sent).sort().join() !== "hash,name,size") throw new Failed(`ответ инструмента не тот: ${JSON.stringify(sent)}`);
    const body = Buffer.from(await (await t.fetch((await t.must("files.get", { hash: sent.hash })).url)).arrayBuffer());
    if (body.length !== 300_000 || crypto.createHash("sha256").update(body).digest("hex") !== sent.hash) throw new Failed("содержимое в хранилище не сходится с хэшем");
    // содержимого в разговоре нет: кусок из середины файла не встречается ни в одной записи
    const piece = body.subarray(150_000, 150_064).toString();
    if (JSON.stringify(records).includes(piece)) throw new Failed("содержимое файла попало в разговор");
    const card = page.locator('.fileshow[data-file$="data.txt"]').last();
    await t.wait("карточка data.txt в ленте", () => card.isVisible());
    await t.wait("текст файла в карточке data.txt", () => card.locator("pre.filetext").isVisible());
    return `файл 300 000 знаков (~75 000 токенов), в контексте сессии ${(await s.row())?.cache?.size ?? "?"} токенов, содержимого в разговоре 0; вызовов file_send: ${calls}`;
  });

  const siteName = "live-" + t.tag;
  t.defer("сайт " + siteName, async (go) => {
    const r = await go("site.remove", { name: siteName });
    // удалён шагом проверки — убирать нечего
    if (!r.ok && r.error !== "no_site") return r;
  });
  let siteUrl = "";
  // сайту нужен свой поддомен — в коробке его нет
  if (!t.lacks("sites")) await t.step("сессия выкладывает сайт из 3 файлов: открывается на своём адресе, файлы байт в байт, панель и база на месте, пропуск страницы ему не виден", async () => {
    // три файла сайта кладёт в папку сессии сама проверка: предмет шага — выкладка
    const files = {
      "index.html": `<!doctype html><meta charset="utf-8"><title>ждёт</title><link rel="stylesheet" href="site.css"><h1>Отчёт ${t.tag}</h1><script src="js/site.js"></script>`,
      "site.css": "h1 { color: rgb(1, 2, 3); }",
      "js/site.js": `document.title = "loaded-${t.tag}";`,
    };
    await t.node(s.machine, `const dir=${JSON.stringify(s.cwd + "/out/site")};fs.mkdirSync(dir + "/js", { recursive: true });for (const [name, text] of Object.entries(${JSON.stringify(files)})) fs.writeFileSync(dir + "/" + name, text)`);
    await s.turn(script(tool("mcp__fleet__site_publish", { to: s.callsign, dir: "out/site", name: siteName, title: "Отчёт" }), say("поднято")));
    const site = jsonOf(await s.records(), "site_publish", (i) => String(i.dir).replace(/\\/g, "/").replace(/\/$/, "").endsWith("out/site"));
    if (!new RegExp("^https://" + siteName + "-[a-z2-7]{16}-[a-z]\\.[a-z0-9.-]+/$").test(site.url) || site.files !== 3 || "sent" in site) throw new Failed(`ответ сайта не тот: ${JSON.stringify(site)}`);
    siteUrl = site.url;
    // файл стилей уходит байт в байт
    const css = await fetch(site.url + "site.css");
    if (css.status !== 200 || (await css.text()) !== "h1 { color: rgb(1, 2, 3); }") throw new Failed(`site.css отдан не тот: ${css.status}`);
    // сайт — во вкладке того же окна, где у страницы лежит пропуск: у сайта свой адрес, хранилище страницы флота ему не видно
    const tab = await page.context().newPage();
    try {
      await tab.goto(site.url);
      await t.wait("скрипт сайта исполнен: заголовок вкладки сменён", () => tab.evaluate((tag) => document.title === "loaded-" + tag, t.tag));
      await t.wait("панель сайта на его странице", () => tab.locator("#sb-kit .sb-bar").isVisible());
      const seen = await tab.evaluate(async () => ({
        h1: document.querySelector("h1")?.textContent, color: getComputedStyle(document.querySelector("h1")).color,
        keys: Object.keys(localStorage).length, one: await window.sb.db("SELECT 1 AS n"), site: window.sb.site.name,
      }));
      if (seen.h1 !== `Отчёт ${t.tag}` || seen.color !== "rgb(1, 2, 3)") throw new Failed(`сайт показан не тот: ${JSON.stringify(seen)}`);
      if (seen.keys !== 0 || seen.one?.[0]?.n !== 1 || seen.site !== siteName) throw new Failed(`сайт не на своём адресе или без базы: ${JSON.stringify(seen)}`);
    } finally {
      await tab.close();
    }
    await t.wait("карточка сайта в ленте", () => page.locator('.fileshow[data-site] iframe.htmlframe').last().isVisible());
    await t.wait("заголовок сайта в карточке", () => page.frameLocator('.fileshow[data-site] iframe.htmlframe').last().locator("h1").isVisible());
    await page.screenshot({ path: path.join(t.shots(), `files-${t.machine}-1280.png`) });
    return site.url;
  });

  if (!t.lacks("sites")) await t.step("база сайта одна: строку сессии читает страница; сессия удаляет сайт — адрес отвечает 404", async () => {
    await s.turn(script(
      tool("mcp__fleet__site_db", { name: siteName, sql: "CREATE TABLE live (tag TEXT)" }),
      tool("mcp__fleet__site_db", { name: siteName, sql: "INSERT INTO live VALUES (?)", params: [t.tag] }),
      say("записано"),
    ));
    // запись прошла — по записи результата вызова в ленте; до адреса сайта строка доходит отдельно от итога хода — ждём её
    const put = answerOf(await s.records(), "site_db", (i) => String(i.sql).startsWith("INSERT"));
    if (put.refused) throw new Failed(`site_db отказал: ${put.text.slice(0, 200)}`);
    const rows = async () => (await (await t.fetch(siteUrl + "_sb/db", { method: "POST", body: JSON.stringify({ sql: "SELECT tag FROM live" }) })).json()).rows;
    let read;
    await t.wait("страница видит строку сессии", async () => (read = await rows())?.[0]?.tag === t.tag, () => `строк базы: ${JSON.stringify(read ?? null)}`);
    // чужие сессии — не автор сайта и не из его проекта (стоят во втором проекте проверок): удаление и запрос к базе им отказаны, сайт цел.
    // У каждого отказа своя чужая сессия и свой ход: отказ читается из записи результата вызова, конца хода проверка не ждёт
    for (const [name, input] of [["site_remove", { name: siteName }], ["site_db", { name: siteName, sql: "SELECT tag FROM live" }]]) {
      const stranger = await t.session({ name: "stranger-" + name.replace("_", "-"), project: LIVE_PROJECT_OTHER });
      const refusal = await stranger.refusal(tool("mcp__fleet__" + name, input));
      if (!refusal.includes("not_owner")) throw new Failed(`${name} чужой сессии отказан не словом not_owner: ${refusal.slice(0, 200)}`);
    }
    const kept = await rows();
    if (kept?.[0]?.tag !== t.tag) throw new Failed(`после отказа чужой сессии строка базы пропала: ${JSON.stringify(kept ?? null)}`);
    await s.turn(script(tool("mcp__fleet__site_remove", { name: siteName }), say("удалено")));
    jsonOf(await s.records(), "site_remove", (i) => i.name === siteName);
    // адрес сайта узнаёт об удалении отдельно от итога хода — ждём его ответ
    let status;
    await t.wait("адрес удалённого сайта отвечает 404", async () => (status = (await t.fetch(siteUrl)).status) === 404, () => `адрес отвечает ${status}`);
    return `строка сессии прочитана страницей; чужой сессии удаление и база отказаны; после удаления ${status}`;
  });

  await t.step(`телефон: файл ${BIG_MB} МиБ в папку сессии и обратно — хэш сходится`, async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const file = randomFile(path.join(tmp, "big.bin"), BIG_MB);
    const hash = await sha(file);
    const up = await uploadFromPage(file, script(tool("mcp__fleet__file_send", { to: s.callsign, path: "uploads/big.bin", title: "Обратно" }), say("отправлено")));
    if (up.file.hash !== hash) throw new Failed("в сообщении не тот хэш");
    await s.ended(up.uuid);
    const back = jsonOf(await s.records(), "file_send", (i) => String(i.path).replace(/\\/g, "/").endsWith("uploads/big.bin"));
    if (back.hash !== hash || back.size !== BIG_MB * 1024 * 1024) throw new Failed(`сессия отправила не то: ${JSON.stringify(back)}`);
    const card = page.locator('.fileshow[data-file$="big.bin"]').last();
    let seen = "";
    await t.wait("карточка файла на странице", async () => (await card.isVisible()) || void (seen = await shown("big.bin")), () => seen);
    const t0 = Date.now();
    const got = await downloadFromPage(card, "big.bin", "скачивание с телефона");
    if (got.hash !== hash) throw new Failed("скачанное с телефона не сходится с хэшем");
    await page.screenshot({ path: path.join(t.shots(), `files-${t.machine}-390.png`) });
    // сколько заняла сама машина — в её журнале: приём файла в папку и отправка обратно
    const lines = (await journal()).filter((l) => l.hash === hash);
    const ms = (msg) => lines.find((l) => l.msg === msg)?.ms;
    return `туда ${(up.ms / 1000).toFixed(1)} с (из них машина ${((ms("file_upload") ?? 0) / 1000).toFixed(1)} с), обратно: машина ${((ms("file_send") ?? 0) / 1000).toFixed(1)} с, скачивание ${((Date.now() - t0) / 1000).toFixed(1)} с`;
  });

  await t.step("журнал машины: строка на каждую загрузку, отправку и сайт — с хэшем, без содержимого", async () => {
    const count = (lines) => ({ file_upload: lines.filter((l) => l.msg === "file_upload").length, file_send: lines.filter((l) => l.msg === "file_send").length, site_publish: lines.filter((l) => l.msg === "site_publish").length });
    let n = {};
    // строк не меньше, чем действий: три загрузки, две отправки, один сайт
    const lines = await t.wait("строки журнала о каждой загрузке, отправке и сайте", async () => {
      const got = await journal();
      n = count(got);
      return n.file_upload >= 3 && n.file_send >= 2 && n.site_publish >= (t.lacks("sites") ? 0 : 1) && got;
    }, () => `строк журнала: ${JSON.stringify(n)}`);
    if (!lines.filter((l) => l.msg === "file_send" || l.msg === "file_upload").every((l) => /^[0-9a-f]{64}$/.test(l.hash) && typeof l.size === "number")) throw new Failed("в строке журнала нет хэша или размера");
    return JSON.stringify(n);
  });
});
