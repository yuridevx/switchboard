// Живая проверка «Память проекта: запись на экране и комментарий человека»: node tools/fleet/live-memory-screen.mjs [флот] [устройство] [машина]
// Поток между частями — шов с настоящим сайтом записей (свой поддомен), Claude Code и GitHub. Сессия на памяти проекта кладёт запись;
// экран «Документы» читает реестр памяти у службы (та — у машины проекта) и открывает запись страницей с сайта записей в рамке. Сессия
// правит запись: экран узнаёт о коммите кадром «изменилось» и перечитывает рамку сам. Человек пишет комментарий у секции на странице: он
// ложится в базу сайта и уходит рабочей сессии сообщением — с именем записи, места и его словами.
// Запись у проверки одна на все прогоны, и каждый начинает её текст заново: память проверок не растёт.
// В коробке своих поддоменов нет — рамке страницы записи грузиться неоткуда: проверка идёт на живом флоте.
import path from "node:path";
import { docsSite } from "@sb/protocol";
import { FOLDER, PROJECT, TAG } from "../box/docs.mjs";
import { check, Failed } from "./harness.mjs";
import { left, lines as linesOf, settled, WRITER } from "./memory-repo.mjs";
import { say, turn as script } from "./turn.mjs";

const RECORD = "screen-check";

await check(async (t) => {
  const section = `stand-${t.tag}`;
  let page, writer, file;
  const shot = (name) => page.screenshot({ path: path.join(t.shots(), name + ".png") });
  /** Секция записи на странице в рамке — с этими словами. */
  const shown = (words) => page.frameLocator('iframe[name="sb-doc"]').locator(`section[data-block][id="${section}"]`, { hasText: words }).isVisible();
  // предупреждение памяти о сессии — сбой её операции: строки, которую ждём, после него не будет. Шаг красный сразу, с его текстом
  const told = (why, fits = () => true) => t.wait(`строка журнала «память: ${why}» о ${writer.callsign}`, async () => {
    const lines = await linesOf(t, writer);
    const got = lines.find((l) => l.why === why && fits(l)), bad = lines.find((l) => l.level === "warn");
    if (!got && bad) throw new Failed(`память предупредила вместо «${why}»: ${bad.word ? `${bad.word} — ` : ""}${bad.why}`);
    return got;
  });
  const known = new Set();
  /** Запись с этими словами — в копию сессии; ответ — коммит, который приняла ветка. Файл кладёт проверка, а не модель: настоящая ошибалась,
   *  переписывая длинную команду (дев-флот, 22 дек.), а запись копии Host судит в конце хода — любого. */
  const put = async (words) => {
    const text = `---\nname: ${RECORD}\ndescription: Запись живой проверки экрана\ntype: fact\ntags: [${TAG}]\n---\nЗапись живой проверки флота.\n\n## Стенд ${t.tag} {#${section}}\n\n${words}\n`;
    await t.node(writer.machine, `fs.mkdirSync(${JSON.stringify(path.posix.dirname(file))}, { recursive: true }); fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(text)});`);
    await writer.turn(script(say("записано")));
    const sent = left(await told("write", (l) => !known.has(l.commit) && settled(l)));
    known.add(sent.commit);
    return sent.commit;
  };
  const hashOf = async () => (await t.must("memory.book", { project: PROJECT })).docs.find((d) => d.id === RECORD)?.hash;

  await t.step("сессия на памяти проекта кладёт запись — реестр памяти у службы называет её коммит", async () => {
    writer = await t.session({ name: "memory-screen", project: PROJECT, tags: [TAG], ...WRITER });
    file = `${String((await told("start")).dir).replaceAll("\\", "/")}/${FOLDER}/memory/${RECORD}.md`;
    const commit = await put(`Стенд проверки ${t.tag}.`);
    await t.wait(`коммит записи ${RECORD} в реестре памяти`, async () => (await hashOf()) === commit);
    return `${writer.callsign} · коммит ${commit.slice(0, 7)}`;
  });

  await t.step("экран «Документы» открывает запись из git страницей", async () => {
    page = await t.page({ console: true });
    await page.goto(`${t.base}/#/docs/${PROJECT}/page/${RECORD}`);
    await t.wait("секция записи на странице в рамке", () => shown(`Стенд проверки ${t.tag}.`));
    await shot("1-record");
  });

  await t.step("сессия поправила запись — страница перечитана сама: на ней новые слова", async () => {
    const commit = await put(`Стенд ${t.tag} переехал.`);
    await t.wait("новые слова секции без ручного обновления", () => shown(`Стенд ${t.tag} переехал.`));
    await shot("2-edited");
    return `коммит ${commit.slice(0, 7)} · 1 из 1`;
  });

  await t.step("человек пишет комментарий у секции — рабочей сессии приходит сообщение с записью, местом и словами; комментарий на странице отправлен", async () => {
    // рядом открыта ещё одна страница проекта, с другой рабочей сессией: комментарий, написанный не на ней, она не отправляет (поезд 54, 24 дек. 2026:
    // отдала его корневой, а не той, кого выбрал человек). Без своего выбора у неё встала бы сессия, которая ведёт сайт, — эта же
    const other = await t.session({ name: "memory-beside", project: PROJECT }), beside = await t.page();
    await beside.goto(`${t.base}/#/docs/${PROJECT}/page/${RECORD}`);
    // пока страница грузится, встаёт сессия по умолчанию — с ней перерисовывается и открытое меню выбора
    await t.wait("у соседней страницы стоит своя рабочая сессия", () => beside.getByLabel("Сообщение сессии").isVisible());
    await beside.getByRole("button", { name: "Рабочая сессия" }).click();
    await beside.locator(`[data-session="${other.callsign}"]`).click();
    const title = `Стенд ${t.tag}`, frame = page.frameLocator('iframe[name="sb-doc"]'), words = `проверка ${t.tag}: ничего не меняй, ответь одним словом`;
    const inBase = (go, sql) => go("site.db", { name: docsSite(PROJECT), sql: `${sql} FROM sb_comments WHERE text = ?`, params: [words] });
    t.defer("комментарий проверки в базе сайта", (go) => inBase(go, "DELETE"));
    await page.getByRole("button", { name: "Рабочая сессия" }).click();
    await page.locator(`[data-session="${writer.callsign}"]`).click();
    await t.wait("секция на странице", () => frame.getByRole("heading", { name: title }).isVisible());
    await page.locator(".tphead h2").click();
    await page.keyboard.press("c");
    await frame.getByRole("heading", { name: title }).click();
    // соседняя страница узнаёт о комментарии первой: страница автора читает базу после неё — иначе обычно успевала она, и ошибка пряталась
    const base = (r) => String(r.postData()).includes('"site.db"');
    let read = false;
    // ответ, который читали, когда проверка закрыла страницу, уже не нужен: без catch он ронял процесс после зелёных шагов, и пропуска оставались
    beside.on("response", async (r) => { if (!read && base(r.request()) && (await r.text().catch(() => "")).includes(words)) read = true; });
    await page.route("**/call", async (r) => { if (base(r.request())) await t.wait("соседняя страница прочла комментарий", () => read); await r.continue(); });
    await frame.locator(".sb-pop textarea").fill(words);
    await frame.locator(".sb-pop textarea").press("Enter");
    const got = await t.wait("сообщение с комментарием у сессии", async () => (await writer.records()).find((r) => r.kind === "in" && String(r.text).includes(words)));
    if (!String(got.text).includes(`page/${RECORD}`) || !String(got.text).includes(`«${title}»`)) throw new Failed(`комментарий без записи или места: ${String(got.text).slice(0, 300)}`);
    // страница сперва шлёт сообщение, потом пишет в базу имя сессии, которой оно ушло
    const ticket = await t.wait("в базе сайта у комментария — имя сессии", async () => (await inBase(t.must, "SELECT ticket")).rows[0]?.ticket);
    if (ticket !== writer.callsign) throw new Failed(`комментарий помечен именем ${ticket}, а выбрана ${writer.callsign}`);
    // на странице стоят метки и прошлых прогонов: своя — последняя, и под ней свои слова
    const pin = frame.locator(".sb-pin:last-child.sb-sent");
    await t.wait("последняя метка на странице — отправленная", () => pin.isVisible());
    await pin.click();
    await t.wait("под меткой — свои слова и кому они ушли", () => frame.locator(".sb-pop", { hasText: words }).filter({ hasText: `Ушло: ${writer.callsign.split("@")[0]}` }).isVisible());
    if ((await other.records()).some((r) => String(r.text).includes(words))) throw new Failed(`комментарий отправила и соседняя страница — своей сессии ${other.callsign}`);
    await shot("3-comment");
    await t.must("session.stop", { to: writer.callsign });
    return `«${title}» → ${writer.callsign}`;
  });
});
