// Весь разговор сессии (карточка coverage host/core/history): подшивка границы сжатия. Вход — зафиксированные записи разговора и поддельные
// функции SDK: importSessionToStore кладёт записи в копию, getSessionMessages читает их из копии — так видно, что ядро отдало SDK.
// Источник свойств — нынешнее поведение кода, «чьё: код».
import { describe, expect, it } from "vitest";
import { hasConversation, wholeConversation } from "../src/core/history.ts";

type Json = Record<string, any>;
const ID = "11111111-1111-4111-8111-111111111111";
const DIR = "/work/site";

const user = (uuid: string, parentUuid: string | null): Json => ({ type: "user", uuid, parentUuid, message: { role: "user", content: uuid } });
const assistant = (uuid: string, parentUuid: string | null, extra: Json = {}): Json => ({ type: "assistant", uuid, parentUuid, message: { role: "assistant", content: uuid }, ...extra });
/** Граница сжатия, как её пишет claude: родителя нет, прежнее сообщение названо в logicalParentUuid. */
const boundary = (uuid: string, extra: Json = {}): Json => ({ type: "system", subtype: "compact_boundary", uuid, parentUuid: null, compactMetadata: { trigger: "auto", preTokens: 180_000 }, ...extra });

/** Поддельный SDK: разговор на диске — entries. Ответ getSessionMessages — то, что отдала копия разговора. */
function sdk(entries: Json[], info: unknown = { sessionId: ID }) {
  const calls: Array<{ name: string; options: Json }> = [];
  const fn = {
    getSessionInfo: async (_id: string, options: Json) => (calls.push({ name: "getSessionInfo", options }), info),
    importSessionToStore: async (id: string, store: Json, options: Json) => {
      calls.push({ name: "importSessionToStore", options });
      // записи приходят двумя пачками, как их читает SDK из файла
      await store.append({ sessionId: id }, entries.slice(0, 2));
      await store.append({ sessionId: id }, entries.slice(2));
    },
    getSessionMessages: async (id: string, options: Json) => {
      calls.push({ name: "getSessionMessages", options });
      return options.sessionStore ? options.sessionStore.load({ sessionId: id }) : entries;
    },
  };
  return { fn, calls };
}
const whole = async (entries: Json[]) => (await wholeConversation(sdk(entries).fn, ID, { dir: DIR })) as Json[];
const byId = (out: Json[], uuid: string) => out.find((e) => e.uuid === uuid)!;

describe("wholeConversation: подшивка границы сжатия", () => {
  it("граница называет родителя — он и становится её родителем, а не последнее сообщение", async () => {
    const out = await whole([user("u1", null), assistant("a1", "u1"), assistant("a2", "a1"), boundary("b1", { logicalParentUuid: "a1" }), user("u2", "b1")]);
    expect(byId(out, "b1").parentUuid).toBe("a1");
    expect(out.map((e) => e.uuid)).toEqual(["u1", "a1", "a2", "b1", "u2"]);
  });

  it("граница не называет родителя — родитель — предыдущее сообщение главной цепочки; ветка субагента и служебные записи не в счёт", async () => {
    const out = await whole([
      user("u1", null),
      assistant("a1", "u1"),
      assistant("s1", "a1", { isSidechain: true }),
      { type: "system", subtype: "informational", uuid: "i1", parentUuid: "a1" },
      boundary("b1"),
      user("u2", "b1"),
    ]);
    expect(byId(out, "b1").parentUuid).toBe("a1");
  });

  it("граница называет сообщение, которого в разговоре нет, — родитель — предыдущее сообщение главной цепочки", async () => {
    const out = await whole([user("u1", null), assistant("a1", "u1"), boundary("b1", { logicalParentUuid: "gone" }), user("u2", "b1")]);
    expect(byId(out, "b1").parentUuid).toBe("a1");
  });

  it("служебная запись без номера в разговоре: граница без названного родителя подшита, цепочка от последнего сообщения доходит до первого", async () => {
    const out = await whole([{ type: "custom-title", customTitle: "site" }, user("u1", null), assistant("a1", "u1"), boundary("b1"), user("u2", "b1"), assistant("a2", "u2")]);
    const chain: string[] = [];
    for (let at: string | null | undefined = "a2"; at; at = byId(out, at).parentUuid) chain.push(at);
    expect(chain).toEqual(["a2", "u2", "b1", "a1", "u1"]);
  });

  it("две границы: у каждой свой родитель — сообщение перед ней", async () => {
    const out = await whole([user("u1", null), assistant("a1", "u1"), boundary("b1"), user("u2", "b1"), assistant("a2", "u2"), boundary("b2"), user("u3", "b2")]);
    expect(byId(out, "b1").parentUuid).toBe("a1");
    expect(byId(out, "b2").parentUuid).toBe("a2");
  });

  it("граница первой записью: подшивать не к чему — родителя нет", async () => {
    const out = await whole([boundary("b1"), user("u1", "b1"), assistant("a1", "u1")]);
    expect(byId(out, "b1").parentUuid).toBeUndefined();
  });

  it("сведения о сохранённых убраны, остальные сведения границы на месте; у границы без сведений они пустые", async () => {
    const kept = { preservedSegment: { headUuid: "u1", anchorUuid: "b1", tailUuid: "a1" }, preservedMessages: ["u1", "a1"] };
    const out = await whole([user("u1", null), assistant("a1", "u1"), boundary("b1", { compactMetadata: { trigger: "manual", preTokens: 212_000, ...kept } }), user("u2", "b1"), { type: "system", subtype: "compact_boundary", uuid: "b2", parentUuid: null }]);
    expect(byId(out, "b1").compactMetadata).toEqual({ trigger: "manual", preTokens: 212_000 });
    expect(byId(out, "b2").compactMetadata).toEqual({});
  });

  it("остальные записи идут как есть, записи разговора не меняются — правится копия", async () => {
    const entries = [user("u1", null), assistant("a1", "u1"), boundary("b1", { logicalParentUuid: "a1", compactMetadata: { trigger: "auto", preservedMessages: ["a1"] } }), user("u2", "b1")];
    const before = structuredClone(entries);
    const out = await whole(entries);
    expect(entries).toEqual(before);
    for (const uuid of ["u1", "a1", "u2"]) expect(byId(out, uuid)).toBe(byId(entries, uuid));
    expect(byId(out, "b1")).toEqual({ ...before[2], parentUuid: "a1", compactMetadata: { trigger: "auto" } });
  });

  it("SDK получает папку разговора, без субагентов, и копию разговора вместе с параметрами вызова", async () => {
    const { fn, calls } = sdk([user("u1", null), assistant("a1", "u1")]);
    await wholeConversation(fn, ID, { dir: DIR, limit: 50 });
    expect(calls.map((c) => c.name)).toEqual(["getSessionInfo", "importSessionToStore", "getSessionMessages"]);
    expect(calls[0]!.options).toEqual({ dir: DIR });
    expect(calls[1]!.options).toEqual({ dir: DIR, includeSubagents: false });
    expect(calls[2]!.options).toMatchObject({ dir: DIR, limit: 50, sessionStore: { append: expect.any(Function), load: expect.any(Function) } });
  });

  it("записей ещё нет — пустой разговор, копия не собирается", async () => {
    const { fn, calls } = sdk([], null);
    expect(await wholeConversation(fn, ID, { dir: DIR })).toEqual([]);
    expect(calls.map((c) => c.name)).toEqual(["getSessionInfo", "getSessionMessages"]);
  });
});

describe("hasConversation: есть ли у разговора записи", () => {
  it.each([
    ["сведения о сессии есть", { sessionId: ID }, [], true],
    ["сведений нет, записи есть — разговор начат задачей другой сессии", null, [user("u1", null)], true],
    ["ни сведений, ни записей", null, [], false],
  ])("%s", async (_name, info, entries, want) => {
    expect(await hasConversation(sdk(entries, info).fn, ID, { dir: DIR })).toBe(want);
  });
});
