// Эталоны «запись с устаревшим основанием — отказ, а не затирание» (разбор «качество по модулям», службы А, задача svca-docs-1;
// решение совета группы 3 дек.). Версию принимает реестр: документ ушёл вперёд с версии, с которой взят файл, — отказ stale, чужая
// версия цела; страница на адресе проекта и реестр называют один файл. Версию кладёт машина так же, как в жизни: файл — в
// хранилище флота, запись — doc.store.
import { describe, expect, it } from "vitest";
import type { Entity, LogEntry, Reply, SessionRow } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { store } from "./files/contract.ts";
import { published } from "./sites/contract.ts";

const CH = { CH_URL: "https://ch.test:8443/", CH_USER: "sb", CH_PASSWORD: "pw" };
const CS = "design@laptop", OTHER = "coder@laptop", LEAD = "lead@laptop", YURI = "~yuri@example.com";
/** Слово человека ведущей: по ссылке на него кладут обе сессии гонки. */
const AT = { session: LEAD, id: "m-yes" };

const session = (callsign: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: YURI, since: 1 });
/** Флот с уставом проекта «site» и историей флота, где есть слово человека. Ответ истории — за барьером: запись, которая сверяет
 *  слово, уже прочла реестр и ждёт; barrier(n) отпускает ответы, когда их ждут n записей. */
async function fleet() {
  const { s } = await appliedFleet({ project: "site", posts: {}, on: [], kinds: [{ name: "design", title: "Дизайны", one: "дизайн" }], places: [{ path: "fight", title: "Бой" }], tags: [] }, CH);
  s.state.sessions = [session(CS), session(OTHER), session(LEAD)];
  const rest = s.state.net!, held: Array<() => void> = [];
  let need = 1;
  s.state.net = (url, init) => {
    if (new URL(url).host !== "ch.test:8443") return rest(url, init);
    return new Promise<Response>((answer) => {
      held.push(() => answer(Response.json({ data: [{ data: JSON.stringify({ kind: "in", id: AT.id, from: `pult${YURI}`, text: "да" }) }] })));
      if (held.length >= need) for (const go of held.splice(0)) go();
    });
  };
  return { s, barrier: (n: number) => void (need = n) };
}
const page = (text: string) => `<!doctype html><html><head><title>План боя</title><meta name="description" content="Как идёт бой"><meta name="doc-place" content="fight"><meta name="doc-kind" content="design"></head><body>\n<p>${text}</p>\n</body></html>`;
async function put(s: Stand, doc: string, text: string, fields: Record<string, unknown> = {}, callsign = CS): Promise<Reply & { hash: string }> {
  const f = await store(s.env, s.fleet, `${doc}.html`, new TextEncoder().encode(page(text)));
  return { ...(await s.ask("doc.store", { callsign, doc, hash: f.hash, size: f.size, why: text, ...fields }, "klaptop")), hash: f.hash };
}
const got = async (s: Stand, doc: string) => (await s.ask("doc.get", { project: "site", doc })).result as { doc: Entity; md: string };
const drew = async (s: Stand, doc: string) => ((await s.ask("doc.log", { project: "site", doc })).result as { log: LogEntry[] }).log.filter((e) => e.what === "drew").map((e) => e.text);
/** Хэш файла, который стоит на адресе проекта под именем документа. */
const placed = async (s: Stand, doc: string) => (await published(s.env, s.fleet, "docs-site"))?.site.files[`${doc}.html`]?.hash;

describe("документы: запись с основанием", () => {
  // чьё: решение совета группы «службы А» 3 дек. (svca-docs-1)
  it("две сессии взяли версию 1, первая положила — вторая с основанием 1 получает stale: версии нет, текст первой цел, на адресе её файл", async () => {
    const { s } = await fleet();
    expect(await put(s, "plan", "версия первая")).toMatchObject({ ok: true, result: { rev: 1 } });
    const first = await put(s, "plan", "правка первой сессии", { base: 1 }, OTHER);
    expect(first).toMatchObject({ ok: true, result: { rev: 2 } });
    const late = await put(s, "plan", "правка второй сессии", { base: 1 });
    expect(late).toMatchObject({ ok: false, error: "stale" });
    // отказ называет последнюю версию и что делать
    expect(late.why).toContain("последняя версия — 2");
    expect(late.why).toContain("doc_take");
    const now = await got(s, "plan");
    expect(now.doc).toMatchObject({ rev: 2, hash: first.hash });
    expect(now.md).toContain("правка первой сессии");
    expect(await drew(s, "plan")).toEqual(["правка первой сессии", "версия первая"]);
    expect(await placed(s, "plan")).toBe(first.hash);
    // взяла заново — основание 2 — версия принята
    expect(await put(s, "plan", "правка второй поверх первой", { base: 2 })).toMatchObject({ ok: true, result: { rev: 3 } });
    // основание названо, а документа нет — тоже отказ: файл взят с версии, которой больше нет
    expect(await put(s, "gone", "документ убрали", { base: 1 })).toMatchObject({ ok: false, error: "stale" });
    expect(await placed(s, "gone")).toBeUndefined();
  });

  // чьё: решение совета группы «службы А» 3 дек. (svca-docs-1)
  it("обе записи прочли одно основание до записи — принята одна, вторая stale; файл на адресе — принятой версии. Так же у нового документа", async () => {
    const { s, barrier } = await fleet();
    expect(await put(s, "plan", "версия первая")).toMatchObject({ ok: true, result: { rev: 1 } });
    barrier(2);
    for (const [doc, base, rev] of [["plan", { base: 1 }, 2], ["fresh", {}, 1]] as const) {
      const pair = await Promise.all([put(s, doc, `${doc}: запись А`, { ...base, word: AT }), put(s, doc, `${doc}: запись Б`, { ...base, word: AT }, OTHER)]);
      const won = pair.filter((r) => r.ok), lost = pair.filter((r) => !r.ok);
      expect([doc, won.length, lost.map((r) => r.error)]).toEqual([doc, 1, ["stale"]]);
      expect(won[0]!.result).toMatchObject({ rev });
      expect(lost[0]!.why).toContain(`последняя версия — ${rev}`);
      const now = await got(s, doc);
      expect(now.doc).toMatchObject({ rev, hash: won[0]!.hash });
      expect(await drew(s, doc)).toHaveLength(rev);
      expect(await placed(s, doc)).toBe(won[0]!.hash);
    }
  });
});
