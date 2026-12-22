// Живая проверка «Ошибки на виду»: node tools/fleet/live-errors.mjs [флот] [устройство] [машина]
// Сессия на дешёвой модели (SB2_KEY и SB2_MODEL; список зовёт её на claude и claude-haiku-5-5) получает негодный PDF — провайдер отклоняет вызов.
// Проверяет: причина словами провайдера стоит в журнале машины, в истории сессии там же, где разговор (беда за своей записью),
// и на выложенной странице — до и после перезагрузки. Беды истории — из ClickHouse: без него проверка не идёт (строка списка).
// Снимки — dist/live/errors.
import path from "node:path";
import { check, Failed } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

const REFUSED = "вызов модели отклонён (4";

await check(async (t) => {
  let s, page, mine, end;
  let line = "";
  await t.step("сессия на дешёвой модели открыта", async () => {
    s = await t.session({ name: "err" });
    return s.callsign;
  });

  await t.step("провайдер отклонил вызов: причина его словами — бедой в истории сессии", async () => {
    // заголовок PDF настоящий, тело — нет: сессия отдаёт файл провайдеру документом, и тот его отклоняет
    const pdf = await t.put("broken.pdf", Buffer.from("%PDF-1.7\n%âãÏÓ\nэто не PDF " + t.tag + "\n%%EOF\n"));
    // файл сообщения встаёт в uploads/ папки сессии; негодный PDF провайдер отклоняет, когда сессия его читает
    const asked = await s.send(script(tool("Read", { file_path: `${s.cwd}/uploads/broken.pdf` }), say("прочитано")), { files: [pdf] });
    // ход может кончиться ошибкой: её и ждёт проверка — конец хода читает сама
    ({ end } = await s.ended(asked, { fails: true }));
    mine = (await s.records()).find((r) => r.kind === "in" && r.id === asked);
    let troubles = [];
    const refused = await t.wait("беда отказа в истории сессии", async () => {
      troubles = (await s.history(end.seq)).troubles ?? [];
      return troubles.find((e) => e.msg === "call" && String(e.why ?? "").startsWith(REFUSED));
    }, () => `беды в истории: ${troubles.map((e) => e.msg).join(", ") || "нет"}`);
    // причина — не один статус: за двоеточием стоят слова провайдера
    const said = String(refused.why).split("): ")[1] ?? "";
    if (said.length < 8) throw new Failed(`в беде нет слов провайдера: ${refused.why}`);
    line = String(refused.why);
    return `${refused.level} · ${line.slice(0, 160)}`;
  });

  await t.step("журнал машины: строка вызова с отказом несёт причину — 1 из 1", async () => {
    const lines = await t.wait("строка вызова с отказом в журнале машины", async () => {
      const got = (await t.must("machine.journal", { to: "@" + t.machine, session: s.callsign, level: "warn", limit: 50 })).lines.filter((l) => l.msg === "call");
      return got.length && got;
    });
    const withWhy = lines.filter((l) => String(l.why ?? "").startsWith(REFUSED) && String(l.why).includes("): "));
    if (withWhy.length !== lines.length) throw new Failed(`строк вызова с отказом ${lines.length}, с причиной ${withWhy.length}`);
    return `строк вызова с отказом ${lines.length}, с причиной ${withWhy.length}`;
  });

  // у одних провайдеров отказ обрывает ход, у других claude повторяет вызов без негодного файла и ход кончается ответом:
  // беда «ход остановлен» за своим сообщением — одна, если конец своего хода — ошибка, и ни одной, если ход кончился ответом
  await t.step("ход остановлен — бедой error в истории, по одной на оборванный ход", async () => {
    const broken = end.stop === "error" ? 1 : 0;
    let stops = [];
    // история читается, когда в ней конец своего хода: строка «ход остановлен» пишется раньше него
    await t.wait(`бед «ход остановлен» за своим сообщением — ${broken}`, async () => {
      stops = ((await s.history(end.seq)).troubles ?? []).filter((e) => e.after >= mine.seq && e.level === "error" && e.msg === "sdk.result");
      return stops.length >= broken;
    }, () => `бед «ход остановлен» ${stops.length}`);
    if (stops.length !== broken) throw new Failed(`конец хода — ${end.stop}${end.why ? ` (${end.why})` : ""}, бед «ход остановлен» ${stops.length}: ${String(stops[0]?.why).slice(0, 140)}`);
    return broken ? String(stops[0].why).slice(0, 140) : "ход кончился ответом: claude повторил вызов без файла, бед «ход остановлен» 0";
  });

  await t.step("история отдаёт беду на месте: за сообщением человека, перед концом хода", async () => {
    const h = await s.history(end.seq);
    const at = (h.troubles ?? []).find((e) => e.why === line);
    if (!at || at.after < mine.seq || at.after >= end.seq) throw new Failed(`беда за записью ${at?.after ?? "—"}, сообщение человека — ${mine.seq}, конец хода — ${end.seq}`);
    return `сообщение — ${mine.seq}, беда за записью ${at.after}, конец хода — ${end.seq}`;
  });

  // строки беды в ленте страницы; своя — та, что начинается словами отказа
  const rows = () => page.locator(".sysline.tone-wait, .sysline.tone-bad");
  const own = () => rows().filter({ hasText: line.slice(0, 60) }).first();
  await t.step("страница: причина отказа в ленте сессии — 1 из 1", async () => {
    page = await t.page({ width: 1280, height: 900, colorScheme: "light" });
    await page.goto(t.base + "/#/work/" + s.callsign);
    await t.wait("строка беды с причиной отказа в ленте", () => own().count());
    await page.screenshot({ path: path.join(t.shots(), `errors-${t.machine}-1280-light.png`) });
    return `строк беды ${await rows().count()}`;
  });
  await t.step("страница перезагружена: причина на месте — 1 из 1", async () => {
    await page.reload();
    await t.wait("строка беды с причиной отказа в ленте после перезагрузки", () => own().count());
    const n = await rows().count();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    // снимок — когда страница уже встала в новую ширину и тёмную тему
    await t.wait("страница приняла раскладку 390 и тёмную тему", () => page.evaluate(() => innerWidth === 390 && matchMedia("(prefers-color-scheme: dark)").matches));
    await page.screenshot({ path: path.join(t.shots(), `errors-${t.machine}-390-dark.png`) });
    return `строк беды ${n}`;
  });
});
