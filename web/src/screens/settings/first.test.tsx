// Новый проект и его первая сессия: создали проект — сразу форма, первая сессия становится корневой сама; корневую не снять, пока не назначена другая.
// чьё: дизайн «Корневая сессия проекта и перезапуск в другой папке», секции «Корневая всегда живая» и «Корневая сессия — одна, и записана у проекта»
// (слово владельца 23 дек.).
import { keysRoute, peopleList, projectSet, sessionOpen, sessionRemove, sessionStop, sessionUpdate, type SessionRow } from "@sb/protocol";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import type { Mock } from "../../mock/fleet.ts";
import { NewForm } from "../../shell/NewSession.tsx";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { People } from "./People.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock, spy: { mock: { calls: unknown[][] } };
beforeEach(async () => {
  mock = await fleetUp();
  spy = vi.spyOn(apiModule.api, "call");
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));
const sent = (def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1]);
/** Запрос мимо экрана: мок отвечает по часам теста. */
const ask = async (...a: Parameters<typeof apiModule.api.call>) => { const got = apiModule.api.call(...a).then((r) => r, (e: { word: string; why?: string }) => ({ word: e.word, why: e.why })); await vi.advanceTimersByTimeAsync(200); return got; };
const rootOf = async (id: string) => ((await ask(peopleList, {})) as { projects: Array<{ id: string; root?: string }> }).projects.find((p) => p.id === id)?.root;

let at = "";
/** Экран по адресу: список людей ведёт на форму тем же переходом, что в приложении. */
const Screens = () => { const l = useLocation(); at = l.pathname + l.search; return l.pathname === "/new" ? <NewForm /> : <People />; };

it("создали проект — форма его первой сессии; аккаунтов у проекта нет — их дают здесь же, и только тогда сессию открыть можно; она становится корневой", async () => {
  page(<Screens />, "/settings/people");
  fireEvent.change(await screen.findByRole("textbox", { name: "Новый проект" }), { target: { value: "Стенд" } });
  fireEvent.click(screen.getByRole("button", { name: "Создать проект" }));
  await waitFor(() => expect(at).toMatch(/^\/new\?project=p/));
  const id = (sent(projectSet)[0] as { project: string }).project;
  expect(at).toBe(`/new?project=${id}`);
  const open = () => screen.getByRole<HTMLButtonElement>("button", { name: /^(Открыть сессию|Создать папку и открыть)$/ });
  const give = await screen.findByRole("button", { name: "дать все" });
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Проект", { selector: "input" }).value).toBe("Стенд"));
  expect([screen.getByText(/Проекту не даны аккаунты/) !== null, open().disabled]).toEqual([true, true]);
  fireEvent.click(give);
  await waitFor(() => expect(open().disabled).toBe(false));
  expect(sent(keysRoute)).toEqual([{ project: id, all: true }]);
  expect(screen.queryByText(/не даны аккаунты/)).toBeNull();
  fireEvent.click(open());
  await waitFor(() => expect(Object.values(mock.state.sessions).some((s) => s.spec.project === id)).toBe(true));
  expect(await rootOf(id)).toBe(Object.values(mock.state.sessions).find((s) => s.spec.project === id)!.serial);
});

it("не админ аккаунтов не даёт: сказано, чего нет, кнопки нет", async () => {
  const { useFleet } = await import("../../store/fleet.ts");
  useFleet.setState((f) => ({ you: { ...f.you!, admin: false } }));
  mock.state.projects.push({ id: "bare", name: "Пустой", members: [] });
  page(<Screens />, "/new?project=bare");
  expect(await screen.findByText(/Проекту не даны аккаунты/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "дать все" })).toBeNull();
});

it("корневую не остановить, не убрать и не увести — отказ словами; назначили другую — прежняя обычная; остановленную и чужую не назначить", async () => {
  const own = Object.values(mock.state.sessions).filter((s) => s.spec.project === "site"), up = own.filter((s) => s.state !== "stopped" && s.state !== "failed");
  const [root, next] = up as [SessionRow, SessionRow];
  expect(await rootOf("site")).toBeUndefined();
  expect(await ask(projectSet, { project: "site", root: root.callsign })).toEqual({});
  expect(await rootOf("site")).toBe(root.serial);
  const no = { word: "root", why: `${root.callsign} — корневая проекта Сайт: сначала назначьте другую` };
  expect([await ask(sessionStop, { to: root.callsign }), await ask(sessionRemove, { to: root.callsign, after_turn: true }), await ask(sessionUpdate, { to: root.callsign, patch: { project: "infra" } })]).toEqual([no, no, no]);
  expect(mock.state.sessions[root.callsign]).toMatchObject({ state: root.state, spec: { project: "site" } });
  const stranger = Object.values(mock.state.sessions).find((s) => s.spec.project === "infra")!;
  expect(await ask(projectSet, { project: "site", root: stranger.callsign })).toMatchObject({ word: "not_found" });
  expect(await ask(projectSet, { project: "site", root: next.callsign })).toEqual({});
  expect(await rootOf("site")).toBe(next.serial);
  expect(await ask(sessionStop, { to: root.callsign })).toEqual({});
  expect(await ask(projectSet, { project: "site", root: root.callsign })).toMatchObject({ word: "stopped" });
});

it("папка корневой не становится: первая — та, что работает", async () => {
  mock.state.projects.push({ id: "bare", name: "Пустой", members: [] });
  const spec = { cwd: "~/x", key: "claude", model: "claude-opus-5-5", project: "bare" };
  await ask(sessionOpen, { to: "@laptop", spec: { ...spec, name: "shelf" }, stopped: true });
  expect(await rootOf("bare")).toBeUndefined();
  await ask(sessionOpen, { to: "@laptop", spec: { ...spec, name: "boss" } });
  expect(await rootOf("bare")).toBe(mock.state.sessions["boss@laptop"].serial);
});
