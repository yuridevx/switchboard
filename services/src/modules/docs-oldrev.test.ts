// Эталон «прежняя версия документа читается своими словами»: текст прежней версии складывается из её файла целиком — и рабочий
// текст, и слова секций. Источник — находка 3 дек. (бэклог 17): чтение прежней версии отдавало её рабочий текст с нынешними словами
// секций из реестра частей — сессия видела не ту версию, которую просила (проект HardPhone, документ line-module, версия 13).
import { describe, expect, it } from "vitest";
import type { Reply, SessionRow } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { store } from "./files/contract.ts";

const CS = "design@laptop";
const session = (callsign: string, project: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project }, by: "~yuri@example.com", since: 1 });
const el = (id: string, title: string, line: string) => `<section data-block id="${id}" data-part="${id}"><h2>${title}</h2><svg viewBox="0 0 360 200"><rect width="10" height="10"/></svg><p>${line}</p></section>`;
const page = (body: string[], work: string) => `<!doctype html><html><head><title>План боя</title><meta name="description" content="Как идёт бой"><meta name="doc-place" content="fight"><meta name="doc-kind" content="design"></head><body>\n${body.join("\n")}\n<script type="text/markdown">\n${work}\n</script>\n</body></html>`;
async function put(s: Stand, html: string): Promise<Reply> {
  const f = await store(s.env, s.fleet, "plan.html", new TextEncoder().encode(html));
  return s.ask("doc.store", { callsign: CS, doc: "plan", hash: f.hash, size: f.size, why: "версия", words: "как идёт бой" }, "klaptop");
}
const md = async (s: Stand, rev?: number) => ((await s.ask("doc.get", { project: "site", doc: "plan", ...(rev ? { rev } : {}) })).result as { md: string; doc: { rev: number } });

describe("документы: прежняя версия", () => {
  it("секция переписана и секция убрана: версия 1 читается своими словами секций и своим рабочим текстом, нынешняя — нынешними", async () => {
    const { s } = await appliedFleet({ project: "site", posts: {}, on: [], kinds: [{ name: "design", title: "Дизайны", one: "дизайн" }], places: [{ path: "fight", title: "Бой" }], tags: [] });
    s.state.sessions = [session(CS, "site")];
    expect(await put(s, page([el("p1", "Уворот", "Уворот не прерывает удар"), el("p2", "Неуязвимость", "Неуязвимость — 0.3 с")], "Замер первый."))).toMatchObject({ ok: true });
    expect(await put(s, page([el("p1", "Уворот", "Уворот прерывает удар в начале")], "Замер второй."))).toMatchObject({ ok: true });
    const now = await md(s), was = await md(s, 1);
    expect(now.doc.rev).toBe(2);
    expect(now.md).toContain("Уворот прерывает удар в начале");
    expect(now.md).not.toContain("Неуязвимость — 0.3 с");
    expect(was.doc.rev).toBe(1);
    expect(was.md).toContain("Уворот не прерывает удар");
    expect(was.md).not.toContain("Уворот прерывает удар в начале");
    // секции, которой в реестре частей уже нет, — её слова из файла версии
    expect(was.md).toContain("Неуязвимость — 0.3 с");
    expect(was.md).toContain("Замер первый.");
    expect(was.md).not.toContain("Замер второй.");
  });
});
