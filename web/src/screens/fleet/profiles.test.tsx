// Профили: набор, клоны, репозитории.
import { createApi, profileList, profileSync, profileView, reposGet, reposSet, type Piece, type SessionRow } from "@sb/protocol";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { createMock, type Mock } from "../../mock/fleet.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { firstPick, itemMatches, memoryType, memoryWord, mergeTask, pieceMatches, Profiles, promptLayers, repoUse, summary, tabOfKind, VIEW_TABS } from "./Profiles.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("просмотр набора и клоны", () => {
  const T = 1_800_000_000_000;
  const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
  const ask = (m: Mock) => createApi(m.transport);
  it("просмотр набора: промпт, дерево, настройки с проигравшими, файлы и «не подключится»", async () => {
    const v = await ask(quiet()).call(profileView, { to: "@laptop", pieces: ["base", "web", "ops"] });
    expect(v.prompt?.agent).toMatchObject({ name: "architect", from: "base" });
    expect(v.prompt?.style?.found).toBe(false);
    expect(v.settings?.["includeCoAuthoredBy"]).toEqual({ value: false, from: "ops", lost: [{ value: true, from: "base" }] });
    expect(v.other).toContainEqual({ from: "web", path: "notes/todo.txt" });
    expect(Object.fromEntries(summary(v.items))).toMatchObject({ скилы: 6, агенты: 2, команды: 2 });
    for (const [, , kinds] of VIEW_TABS) for (const k of kinds) expect(["skill", "agent", "rule", "instructions", "mcp", "hook", "memory", "command"]).toContain(k);
    // чьё: код — мера индекса памяти приходит готовой вместе с набором: строки, байты и пределы считает машина
    expect(v.memory).toEqual([{ piece: "base", path: "memory/MEMORY.md", lines: 66, bytes: 12_100, maxLines: 200, maxBytes: 25_000, over: false }]);
  });
  it("клоны: состояние в списке; «свести сейчас» не трогает конфликт и ошибку", async () => {
    const api = ask(quiet());
    const before = (await api.call(profileList, { to: "@laptop" })).repos!;
    expect(before.map((r) => r.state)).toEqual(["ok", "ok", "conflict", "error"]);
    const after = (await api.call(profileSync, { to: "@laptop" })).repos;
    expect(after.map((r) => r.state)).toEqual(["ok", "ok", "conflict", "error"]);
    expect(after[0].at).toBe(T);
  });
  it("поиск кусочка — по имени, описанию и репозиторию", () => {
    const p = { id: "web", repo: "github.com/example/sb-web", title: "Веб", about: "Снимки экранов", ok: true };
    expect([pieceMatches(p, "снимки"), pieceMatches(p, "sb-web"), pieceMatches(p, " "), pieceMatches(p, "ops")]).toEqual([true, true, true, false]);
  });
});

describe("вход и поиск", () => {
  const piece = (id: string, ok = true): Piece => ({ id, repo: "team/p", ok });
  it("при входе отмечен base, если он годен, иначе первый годный; на машине без кусочков — ничего", () => {
    expect(firstPick([piece("web"), piece("base")])).toEqual(["base"]);
    expect(firstPick([piece("base", false), piece("ops")])).toEqual(["ops"]);
    expect(firstPick([])).toEqual([]);
    // прежний выбор держится, пока его кусочки есть на машине
    expect(firstPick([piece("web"), piece("base")], ["web", "gone"])).toEqual(["web"]);
  });
  // чьё: код — пределы индекса памяти считает машина; страница складывает слова из её чисел
  it("мера памяти: слова из чисел машины — строки и килобайты против её же пределов", () => {
    expect(memoryWord({ lines: 66, bytes: 12_100, maxLines: 200, maxBytes: 25_000 })).toBe("66 из 200 строк · 12,1 из 25 КБ");
    expect(memoryWord({ lines: 0, bytes: 0, maxLines: 200, maxBytes: 25_000 })).toBe("0 из 200 строк · 0 из 25 КБ");
    // предел другой — слова другие: своего числа у страницы нет
    expect(memoryWord({ lines: 3, bytes: 40_000, maxLines: 150, maxBytes: 32_000 })).toBe("3 из 150 строк · 40 из 32 КБ");
  });
  it("поиск внутри набора — по имени и описанию; задача сведения называет репозиторий, шаг и файлы", () => {
    expect(itemMatches({ name: "deploy", about: "Выкладка сайта" }, "выкл")).toBe(true);
    expect(itemMatches({ name: "deploy" }, "тест")).toBe(false);
    expect(itemMatches({ name: "deploy" }, " ")).toBe(true);
    const task = mergeTask({ repo: "team/profiles", op: "rebase", files: ["skills/a.md"] });
    expect(task).toContain("team/profiles");
    expect(task).toContain("«rebase»");
    expect(task).toContain("skills/a.md");
  });
});

describe("слои и репозитории", () => {
  afterEach(cleanup);
  const row = (callsign: string, spec: Partial<SessionRow["spec"]> = {}, o: Partial<SessionRow> = {}): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0], cwd: "~/p", ...spec }, by: "~a@b.c", since: 0, ...o });
  const pieces = [{ id: "base", repo: "team/profiles", ok: true }, { id: "web", repo: "team/profiles", ok: true }, { id: "ops", repo: "team/ops", ok: true }] as Piece[];
  it("за репозиторием — его кусочки и сессии, у которых они в документе", () => {
    const use = repoUse("team/profiles", pieces, [row("site@laptop", { pieces: ["base", "web"] }), row("deploy@server", { pieces: ["ops"] }), row("bare@laptop")]);
    expect(use).toEqual({ pieces: ["base", "web"], sessions: ["site@laptop"] });
  });
  it("вид строки набора ведёт на свою вкладку", () => {
    expect([tabOfKind("skill"), tabOfKind("instructions"), tabOfKind("memory"), tabOfKind("setting"), tabOfKind("неизвестный")]).toEqual(["skills", "rules", "memory", "settings", undefined]);
  });
  it("слои промпта: основа, агент, стиль, добавка, инструкции и индекс памяти — с размером, где он известен", () => {
    const layers = promptLayers({
      prompt: { agent: { name: "reviewer", from: "base", path: "agents/reviewer.md" }, append: "Пиши по-русски" },
      files: { base: [{ path: "agents/reviewer.md", size: 2048 }, { path: "CLAUDE.md", size: 700 }, { path: "memory/MEMORY.md", size: 300 }] },
      items: [{ kind: "instructions", name: "CLAUDE.md", piece: "base", path: "CLAUDE.md" }, { kind: "memory", name: "MEMORY.md", piece: "base", path: "memory/MEMORY.md" }, { kind: "skill", name: "deploy", piece: "base" }],
    });
    expect(layers.map((l) => l.layer)).toEqual(["основа", "агент", "добавка", "инструкции", "индекс памяти"]);
    expect(layers[1]).toEqual({ layer: "агент", name: "reviewer", bytes: 2048 });
    expect(layers[2].bytes).toBe(new TextEncoder().encode("Пиши по-русски").length);
    expect(layers[0].bytes).toBeUndefined();
  });
  it("тип записи памяти — названный, из описания или из имени файла; иначе «прочее»", () => {
    expect([memoryType({ type: "user" }), memoryType({ about: "feedback: не писать числа" }), memoryType({ path: "memory/project_v2.md" }), memoryType({ about: "заметка" })]).toEqual(["user", "feedback", "project", "прочее"]);
  });
});

describe("«Профили → Репозитории»", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  /** Запросы страницы за тест: что и с чем она звала. */
  const calls = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);
  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.) — список репозиториев читается и пишется у хозяина GitHub
  it("«Профили → Репозитории»: список — из repos.get; «убрать» и «добавить» пишут repos.set списком целиком", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    page(<Profiles />, "/fleet/profiles");
    fireEvent.click((await screen.findByText("Репозитории")).closest("button")!);
    const field = await screen.findByLabelText("Добавить репозиторий");
    await waitFor(() => expect(screen.getByLabelText("Убрать репозиторий example/sb-web")).toBeTruthy());
    fireEvent.change(field, { target: { value: "team/extra" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(screen.getByLabelText("Убрать репозиторий team/extra")).toBeTruthy());
    expect(calls(spy, reposSet).at(-1)).toEqual({ repos: ["example/sb-base", "example/sb-web", "example/sb-ops", "example/sb-research", "team/extra"] });
    expect((await waitFor(() => apiModule.api.call(reposGet, {}))).repos).toContain("team/extra");
  });
});
