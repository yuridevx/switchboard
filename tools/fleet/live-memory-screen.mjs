// Живая проверка «Память проекта: запись на экране и комментарий человека»: node tools/fleet/live-memory-screen.mjs [флот] [устройство] [машина]
// Поток между частями — шов с настоящим сайтом записей (свой поддомен), Claude Code и GitHub. Сессия на памяти проекта кладёт запись;
// экран «Документы» читает реестр памяти у службы (та — у машины проекта) и открывает запись страницей с сайта записей в рамке. Сессия
// правит запись: экран узнаёт о коммите кадром «изменилось» и перечитывает рамку сам. Человек пишет комментарий у секции на странице: он
// ложится в базу сайта и уходит рабочей сессии сообщением — с именем записи, места и его словами.
// Запись у проверки одна на все прогоны, и каждый начинает её текст заново: память проверок не растёт.
// В коробке своих поддоменов нет — рамке страницы записи грузиться неоткуда: проверка идёт на живом флоте.
import path from "node:path";
import { FOLDER, PROJECT, TAG } from "../box/docs.mjs";
import { check, Failed } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

/** Пишущая сессия: аккаунты Claude и модель, которой память писать можно. */
const WRITER = { key: "claude", model: "claude-opus-5-5" };
const RECORD = "screen-check";

await check(async (t) => {
  const section = `stand-${t.tag}`;
  let page, writer, file;
  const shot = (name) => page.screenshot({ path: path.join(t.shots(), name + ".png") });
  /** Секция записи на странице в рамке — с этими словами. */
  const shown = (words) => page.frameLocator('iframe[name="sb-doc"]').locator(`section[data-block][id="${section}"]`, { hasText: words }).isVisible();
  // предупреждение памяти о сессии — сбой её операции: строки, которую ждём, после него не будет. Шаг красный сразу, с его текстом
  const told = (why, fits = () => true) => t.wait(`строка журнала «память: ${why}» о ${writer.callsign}`, async () => {
    const lines = (await t.journal({ session: writer.callsign })).filter((l) => l.msg === "memory");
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
    // гонка за ветку (race) — промежуточный исход: коммит остался в копии, следующая запись отправит его сама — ждём её строку
    const sent = await told("write", (l) => !known.has(l.commit) && ["sent", "refused", "conflict"].includes(l.state));
    if (sent.state !== "sent") throw new Failed(`запись не ушла в ветку: ${sent.state}${sent.word ? ` (${sent.word})` : ""}`);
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
    const title = `Стенд ${t.tag}`, frame = page.frameLocator('iframe[name="sb-doc"]'), words = `проверка ${t.tag}: ничего не меняй, ответь одним словом`;
    // та же запись открыта на втором устройстве, и рабочая сессия там другая: комментарий шлёт страница, где он написан (поезд 54, 24 дек. 2026)
    const other = await t.page();
    await other.goto(`${t.base}/#/docs/${PROJECT}/page/${RECORD}`);
    await t.wait("та же запись на втором устройстве", () => other.frameLocator('iframe[name="sb-doc"]').getByRole("heading", { name: title }).isVisible());
    await page.getByRole("button", { name: "Рабочая сессия" }).click();
    await page.locator(`[data-session="${writer.callsign}"]`).click();
    await t.wait("секция на странице", () => frame.getByRole("heading", { name: title }).isVisible());
    await page.locator(".tphead h2").click();
    await page.keyboard.press("c");
    await frame.getByRole("heading", { name: title }).click();
    await frame.locator(".sb-pop textarea").fill(words);
    await frame.locator(".sb-pop textarea").press("Enter");
    const got = await t.wait("сообщение с комментарием у сессии", async () => (await writer.records()).find((r) => r.kind === "in" && String(r.text).includes(words)));
    if (!String(got.text).includes(`page/${RECORD}`) || !String(got.text).includes(`«${title}»`)) throw new Failed(`комментарий без записи или места: ${String(got.text).slice(0, 300)}`);
    await t.wait("комментарий на странице отправлен", () => frame.locator(".sb-pin.sb-sent").first().isVisible());
    await shot("3-comment");
    await t.must("session.stop", { to: writer.callsign });
    return `«${title}» → ${writer.callsign}`;
  });
});
