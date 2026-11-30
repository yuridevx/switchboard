// Эталоны машины «Документов»: оглавление проекта в контексте сессии в начале разговора и после его сжатия.
// Источник свойства — над каждым.
import { afterEach, describe, expect, it } from "vitest";
import { briefing, make as docs } from "../src/modules/docs/docs.ts";
import { stand, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const INDEX = "# Сайт\n\n## Действует здесь\n🔒 Срез проверяет не та сессия, что его писала — держится; документ «Устав фабрики» (page/charter)";
const BOOK = { docs: [{ id: "charter", place: "", kind: "charter", title: "Устав фабрики", state: "ok" }], parts: [{ id: "not-author", doc: "charter", place: "", text: "Срез проверяет не та сессия, что его писала", state: "ok" }], refs: [], index: INDEX };

/** Машина с модулем документов; службы знают проект «site». */
async function fleet(list: (f: Record<string, unknown>) => unknown) {
  st = await stand({ modules: [docs()] });
  st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
  st.services.handlers["doc.list"] = list as never;
  return st;
}
const added = (out: unknown[]) => (out[0] as { hookSpecificOutput?: { hookEventName?: string; additionalContext?: string } } | undefined)?.hookSpecificOutput;
const prompt = { hook_event_name: "UserPromptSubmit", prompt: "сделай срез" };
const again = (source: string) => ({ hook_event_name: "SessionStart", source });

describe("документы проекта в памяти сессии", () => {
  // эталон 1 — чьё: слово пользователя 30 нояб. («как закреплённое попадает в сессию до работы» — «на старте сессии»);
  // факт опыта 30 нояб. (SDK 0.3.332): на старте процесса хук начала сессии не зовётся, хук перед ходом — зовётся
  it("эталон 1 · первый ход процесса: в контекст ложится оглавление проекта от службы документов — закреплённое дословно; второй ход добавки не несёт", async () => {
    const s = await fleet(() => BOOK);
    const { proc } = await s.open("coder", { project: "site" });
    const out = added(await proc.hook("UserPromptSubmit", prompt));
    expect(out).toEqual({ hookEventName: "UserPromptSubmit", additionalContext: briefing("site", INDEX) });
    expect(out!.additionalContext).toContain("🔒 Срез проверяет не та сессия, что его писала");
    expect(s.services.of("doc.list").map((f) => f.project)).toEqual(["site"]);
    // оглавление в разговоре уже есть: ход не несёт его снова и службу не спрашивает
    expect(await proc.hook("UserPromptSubmit", prompt)).toEqual([{}]);
    expect(s.services.of("doc.list")).toHaveLength(1);
  });

  // эталон 2 — чьё: слово пользователя 30 нояб. (тот же ответ: «на старте и снова после сжатия контекста»);
  // факт опыта: после очистки и сжатия хук начала сессии зовётся и его добавка доходит до модели
  it("эталон 2 · после сжатия и очистки разговора оглавление приходит снова — свежее: службу спрашивают каждый раз", async () => {
    let n = 0;
    const s = await fleet(() => ({ ...BOOK, index: `${INDEX}\nверсия ${++n}` }));
    const { proc } = await s.open("coder", { project: "site" });
    await proc.hook("UserPromptSubmit", prompt);
    const compact = added(await proc.hook("SessionStart", again("compact")));
    const clear = added(await proc.hook("SessionStart", again("clear")));
    expect(compact).toMatchObject({ hookEventName: "SessionStart" });
    expect(compact!.additionalContext).toContain("версия 2");
    expect(clear!.additionalContext).toContain("версия 3");
  });

  // эталон 3 — чьё: код — проекту без документов и сессии без проекта сказать нечего
  it("эталон 3 · проект без документов — добавки нет; сессия без проекта — службу не спрашивают", async () => {
    const s = await fleet(() => ({ docs: [], parts: [], refs: [], index: "# Сайт" }));
    const withProject = await s.open("coder", { project: "site" });
    expect(await withProject.proc.hook("UserPromptSubmit", prompt)).toEqual([{}]);
    expect(s.services.of("doc.list")).toHaveLength(1);
    const free = await s.open("free", {});
    expect(await free.proc.hook("UserPromptSubmit", prompt)).toEqual([{}]);
    expect(s.services.of("doc.list")).toHaveLength(1);
  });

  // эталон 4 — чьё: устав («система ловит, агент чинит»: отказ — строка журнала с причиной, сессия идёт)
  it("эталон 4 · служба документов отказала: ход идёт без оглавления, в журнале машины строка с причиной; следующий ход спрашивает снова", async () => {
    let ok = false;
    const s = await fleet(() => { if (!ok) throw { word: "no_project", why: "проекта site нет" }; return BOOK; });
    const { proc } = await s.open("coder", { project: "site" });
    expect(await proc.hook("UserPromptSubmit", prompt)).toEqual([{}]);
    expect(s.journal().filter((l) => l.msg === "docs")).toMatchObject([{ callsign: "coder@laptop", project: "site", word: "no_project" }]);
    ok = true;
    expect(added(await proc.hook("UserPromptSubmit", prompt))!.additionalContext).toContain("🔒");
  });
});
