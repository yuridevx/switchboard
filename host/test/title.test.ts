// Заголовок сессии — один, у ядра (запись сессии). Модуль разговора своего заголовка не держит: то, как разговор назвал харнес,
// он пишет в запись сессии. Источник — проблема владельца 3 дек.: «новый заголовок виден только после хода» — семь простаивающих
// сессий показывали прежний заголовок после переименования: в строке вклад модуля перекрывал заголовок ядра.
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
/** Харнес отвечает на getSessionInfo этим заголовком разговора. */
function named(s: Stand, info: () => unknown): void {
  (s.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionInfo" ? info() : name === "getSessionMessages" ? [] : {}) });
}
const title = (s: Stand) => (s.link.rows(CS).at(-1)!.row as { title?: string }).title;

describe("заголовок сессии", () => {
  // чьё: слово пользователя 3 дек. (бэклог, «новый заголовок сессии виден только после её хода»)
  it("после хода с заголовком харнеса session.update title виден в строке сразу, без нового хода", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    named(st, () => ({ summary: "Чинит шапку сайта" }));
    await st.request("message", { to: CS, text: "почини шапку" });
    await st.turn(CS, [], "сделано");
    await until(() => title(st!) === "Чинит шапку сайта", "заголовок харнеса в строке");
    expect(s.rec.title).toBe("Чинит шапку сайта");
    expect((await st.request("session.update", { to: CS, patch: { title: "sbdev · дизайн: шапка" } })).ok).toBe(true);
    expect(title(st)).toBe("sbdev · дизайн: шапка");
    expect(s.row().title).toBe("sbdev · дизайн: шапка");
  });

  // чьё: правило «без слепков» (слово пользователя 3 дек.) — имя из документа в записи не повторяется
  it("заголовок записан один раз: имя из документа — в документе, имя от харнеса — в записи; копии имени документа в записи нет", async () => {
    st = await stand({ modules: [chat()] });
    await st.request("session.open", { to: "@laptop", spec: { name: "named", cwd: st.dir, title: "sbdev · дизайн: шапка" }, prompt: "Почини шапку сайта" });
    const named1 = st.kernel.sessions.get("named@laptop")!;
    expect([named1.rec.spec.title, named1.rec.title, named1.row().title]).toEqual(["sbdev · дизайн: шапка", undefined, "sbdev · дизайн: шапка"]);
    // харнес переименовал разговор сессии без имени в документе: заголовок один — в записи
    const { s } = await st.open("site");
    named(st, () => ({ summary: "Чинит шапку сайта" }));
    await st.request("message", { to: CS, text: "почини шапку" });
    await st.turn(CS, [], "сделано");
    await until(() => title(st!) === "Чинит шапку сайта", "заголовок харнеса в строке");
    expect([s.rec.spec.title, s.rec.title]).toEqual([undefined, "Чинит шапку сайта"]);
    // человек назвал её в документе: запись имени не копирует, строка показывает имя документа
    expect((await st.request("session.update", { to: CS, patch: { title: "Шапка" } })).ok).toBe(true);
    expect([s.rec.spec.title, s.rec.title, title(st)]).toEqual(["Шапка", "Чинит шапку сайта", "Шапка"]);
  });

  // чьё: код — у сессии, названной в её документе, заголовок один: сводка харнеса его не затирает
  it("ход после переименования оставляет имя из документа сессии: сводка харнеса его не меняет", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    named(st, () => ({ summary: "Чинит шапку сайта" }));
    expect((await st.request("session.update", { to: CS, patch: { title: "sbdev · дизайн: шапка" } })).ok).toBe(true);
    await st.request("message", { to: CS, text: "почини шапку" });
    await st.turn(CS, [], "сделано");
    await st.proc(CS).settle();
    expect(s.row().title).toBe("sbdev · дизайн: шапка");
  });

  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.), эталон «имя сессии: записал · снял»
  it("title: null снимает имя из документа и строки: заголовок снова даёт харнес, прежнее имя на следующем ходе не возвращается", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    const asked: string[] = [];
    (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (asked.push(name), name === "getSessionInfo" ? { summary: "Чинит шапку сайта" } : name === "getSessionMessages" ? [] : {}) });
    expect((await st.request("session.update", { to: CS, patch: { title: "sbdev · дизайн: шапка" } })).ok).toBe(true);
    expect(s.row().title).toBe("sbdev · дизайн: шапка");
    expect((await st.request("session.update", { to: CS, patch: { title: null } })).ok).toBe(true);
    expect(s.rec.spec.title).toBeUndefined();
    expect(s.row().title).toBeUndefined();
    await st.request("message", { to: CS, text: "почини шапку" });
    await st.turn(CS, [], "сделано");
    await until(() => title(st!) === "Чинит шапку сайта", "заголовок харнеса в строке");
    // имя человека в разговор харнеса не писалось: вернуться оттуда ему неоткуда
    expect(asked).not.toContain("renameSession");
  });
});
