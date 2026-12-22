// Эталоны дизайна «Проверки вместо просьб» (слово пользователя 3 дек.), секция «Проверка стоит там, где текст кладут»:
// выкладка сайта отвечает замечаниями к страницам глазами человека; выкладку они не останавливают.
import { describe, expect, it } from "vitest";
import { SITE_CHECK, type Note, type Reply, type SessionRow } from "@sb/protocol";
import type { Stand } from "../../test/stand.ts";
import { appliedShop } from "../../test/workshop.ts";
import { store } from "./files/contract.ts";

const CS = "design@laptop", YURI = "~yuri@example.com";
const LINE = "Уворот не прерывает удар, который уже начат: игрок видит замах до конца и получает урон в срок.";
const TEXTY = [LINE, LINE.replace("Уворот", "Рывок"), LINE.replace("Уворот", "Прыжок"), LINE.replace("Уворот", "Блок")].map((l) => `<p>${l}</p>`).join("");
const NODE = `<svg viewBox="0 0 360 120"><g data-tip="Сессия кладёт страницу, запись отвечает замечаниями."><rect width="100" height="40"/><text>запись</text></g></svg>`;
const page = (body: string) => `<!doctype html><html><head><title>Отчёт</title><style>p { margin: 0 }</style></head><body>${body}</body></html>`;

describe("выкладка сайта отвечает замечаниями", () => {
  const session = (callsign: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: YURI, since: 1 });
  async function fleet(): Promise<Stand> {
    const { s } = await appliedShop();
    s.state.sessions = [session(CS)];
    return s;
  }
  const file = async (s: Stand, path: string, body: string) => { const f = await store(s.env, s.fleet, path, new TextEncoder().encode(body)); return { path, hash: f.hash, size: f.size }; };
  const put = async (s: Stand, files: unknown[]) => (await s.ask("sites.put", { name: "report", callsign: CS, files }, "klaptop")) as Reply & { result?: { url: string; notes: Note[] } };

  // чьё: слово пользователя 3 дек. (секция «Проверка стоит там, где текст кладут»: те же замечания при выкладке сайта)
  it("сайт выложен, в ответе — адрес и замечания к его страницам с путём страницы; чистая страница и не страница замечаний не дают", async () => {
    const s = await fleet();
    const r = await put(s, [
      await file(s, "index.html", page(`<section data-block id="top">${NODE}</section>`)),
      await file(s, "why/index.html", page(`<section data-block id="why">${NODE}${TEXTY}</section>`)),
      await file(s, "app.js", `const path = "services/src/modules/docs/page.ts";`),
    ]);
    expect(r).toMatchObject({ ok: true });
    expect(r.result!.url).toMatch(/^https:\/\/report-/);
    expect(r.result!.notes).toHaveLength(1);
    expect(r.result!.notes[0]).toMatchObject({ sign: "текст", block: "why" });
    expect(r.result!.notes[0]!.text).toContain("страница why/index.html");
  });

  // чьё: слово пользователя (секция «Проверка стоит там, где текст кладут»): страница, которую покажут человеку другим путём, получает те же замечания
  it("sites.check: те же замечания по тексту страниц без выкладки — сайта нет, в хранилище ничего; счёта выкладок не растит; страниц больше предела — отказ", async () => {
    const s = await fleet();
    const html = page(`<section data-block id="why">${NODE}${TEXTY}</section>`);
    const check = async () => (await s.ask("sites.check", { callsign: CS, pages: [{ path: "why.html", text: html }] }, "klaptop")) as Reply & { result?: { notes: Note[] } };
    const stored = async () => (await s.env.FILES.list()).objects.map((o) => o.key).sort();
    const before = await stored();
    const first = await check();
    expect(first).toMatchObject({ ok: true });
    expect(first.result!.notes).toMatchObject([{ sign: "текст", block: "why" }]);
    expect(await s.ask("site.get", { name: "report" })).toMatchObject({ ok: false });
    expect(await stored()).toEqual(before);
    // вторая проверка — то же замечание без слов «стоит выкладок подряд»; настоящая выкладка после проверок — первая
    expect((await check()).result!.notes[0]!.text).toBe(first.result!.notes[0]!.text);
    expect((await put(s, [await file(s, "why.html", html)])).result!.notes[0]!.text).toBe(first.result!.notes[0]!.text);
    // чьё: совет по выкладке прода 9 дек. — страниц больше предела договора — отказ словом
    expect(await s.ask("sites.check", { callsign: CS, pages: Array.from({ length: 11 }, (_, n) => ({ path: `p${n}.html`, text: html })) }, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
    // страница длиннее предела договора — тот же отказ: служба её не разбирает
    expect(await s.ask("sites.check", { callsign: CS, pages: [{ path: "long.html", text: "x".repeat(SITE_CHECK.bytes + 1) }] }, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("sites.check", { callsign: CS, pages: [{ path: "edge.html", text: "x".repeat(SITE_CHECK.bytes) }] }, "klaptop")).toMatchObject({ ok: true });
  });

  // чьё: слово пользователя 2 нояб. («у всех операций должен быть лимит»): проверка читает первые страницы, остальные не трогает
  it("предел: страниц с замечанием 12 — прочитаны первые 10; файла страницы нет в хранилище — выкладка проходит без замечания к нему", async () => {
    const s = await fleet();
    const pages = await Promise.all(Array.from({ length: 12 }, (_, n) => file(s, `p${String(n).padStart(2, "0")}.html`, page(`<section data-block id="b${n}">${NODE}${TEXTY}</section>`))));
    const r = await put(s, [...pages]);
    expect(r.result!.notes).toHaveLength(10);
    const lost = await put(s, [{ path: "index.html", hash: "0".repeat(64), size: 10 }]);
    expect(lost).toMatchObject({ ok: true, result: { notes: [] } });
  });
});
