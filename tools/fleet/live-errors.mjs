// Живая проверка «Ошибки на виду»: node tools/fleet/live-errors.mjs [флот] [устройство] [машина]
// Сессия на дешёвой модели (SB2_KEY и SB2_MODEL; список зовёт её на claude и claude-haiku-5-5) получает негодный PDF — провайдер отклоняет вызов.
// Проверяет: причина словами провайдера стоит в журнале машины и бедой в истории сессии. Беды истории — из ClickHouse: без него проверка
// не идёт (строка списка). Место беды среди записей держат тесты служб и страницы.
import { callOf, check, Failed } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

const REFUSED = "вызов модели отклонён (4";

await check(async (t) => {
  let s;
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
    const { end, records } = await s.ended(asked, { fails: true });
    // отказывает провайдер вызову, который несёт файл: файла модель не читала — отказывать нечему
    if (end.stop === "done") callOf(records, "Read с broken.pdf", (c) => JSON.stringify(c.input).includes("broken.pdf"));
    let troubles = [];
    const refused = await t.wait("беда отказа в истории сессии", async () => {
      troubles = (await s.history(end.seq)).troubles ?? [];
      return troubles.find((e) => e.msg === "call.refused");
    }, () => `беды в истории: ${troubles.map((e) => `${e.msg}: ${e.why ?? ""}`).join(" · ") || "нет"}`);
    // причина в строке Host — слова провайдера, без статуса: его называет строка посредника
    const said = String(refused.why ?? "");
    if (said.length < 8) throw new Failed(`в беде нет слов провайдера: ${refused.why}`);
    return `${refused.level} · ${String(refused.why).slice(0, 160)}`;
  });

  await t.step("журнал машины: строка вызова с отказом несёт причину — 1 из 1", async () => {
    const lines = await t.wait("строка вызова с отказом в журнале машины", async () => {
      const got = (await t.journal({ session: s.callsign, level: "warn", limit: 50 })).filter((l) => l.msg === "call");
      return got.length && got;
    });
    const withWhy = lines.filter((l) => String(l.why ?? "").startsWith(REFUSED) && String(l.why).includes("): "));
    if (withWhy.length !== lines.length) throw new Failed(`строк вызова с отказом ${lines.length}, с причиной ${withWhy.length}`);
    return `строк вызова с отказом ${lines.length}, с причиной ${withWhy.length}`;
  });
});
