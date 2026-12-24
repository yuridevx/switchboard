// Экран «Документы» в тестах: те же адреса, что в приложении, и рамка страницы, у которой в happy-dom своего окна нет.
import { message } from "@sb/protocol";
import { act, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { Route, Routes, type NavigateFunction, useLocation, useNavigate } from "react-router";
import { expect, vi } from "vitest";
import * as apiModule from "./api.ts";
import type { Mock } from "./mock/fleet.ts";
import { Docs } from "./screens/Docs.tsx";
import { page } from "./test-fleet.tsx";

export const DOCS = ["docs/:project?", "docs/:project/at/*", "docs/:project/page/:page"];
let nav: NavigateFunction;
/** Уйти по адресу, не собирая экран заново, — как по ссылке в шапке. */
export const go = (to: string) => act(async () => void (await nav(to)));
/** Где страница. */
export const At = () => { nav = useNavigate(); const { pathname, search } = useLocation(); return <output data-testid="at">{pathname + search}</output>; };
export const at = () => document.querySelector<HTMLElement>('[data-testid="at"]')!;
/** Открыть «Документы» по адресу; more — маршруты соседей, куда экран уводит. */
export const docs = (to: string, more: ReactNode = null) => page(
  <><At /><Routes>
    {DOCS.map((p) => <Route key={p} path={p} element={<Docs />} />)}
    {more}
    <Route path="*" element={null} />
  </Routes></>, to);

export const called = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);
export const one = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T & HTMLElement>(sel);
export const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T & HTMLElement>(sel)];
/** Корневая проекта: ей идут слова и комментарии, пока человек не выбрал другую. */
export const crown = (mock: Mock, project: string, callsign: string) => void (mock.state.projects.find((p) => p.id === project)!.root = mock.state.sessions[callsign].serial);
/** Рабочая сессия «Бота» поправила запись по комментарию человека: у записи новая версия, служба сказала «изменилось». */
export async function redrawn(mock: Mock, id: string) {
  await waitFor(() => apiModule.api.call(message, { to: "show@server", text: `[Бот / ${id} · page/${id}]\n«Начало»: короче` }));
  await waitFor(() => { mock.tick(); expect(mock.state.sessions["show@server"].state).toBe("idle"); });
}
/** Рамка страницы sel: её окно — подставное; post — сообщение экрану от страницы (origin — рамка ушла на чужой сайт), sent — что экран сказал странице. */
export async function frameOf(sel: string) {
  const frame = await waitFor(() => { const el = one<HTMLIFrameElement>(sel); expect(el).toBeTruthy(); return el!; });
  const win = { postMessage: vi.fn() };
  Object.defineProperty(frame, "contentWindow", { configurable: true, value: win });
  const post = (data: object, origin = new URL(frame.src).origin) => act(() => void dispatchEvent(new MessageEvent("message", { data, origin, source: win as unknown as Window })));
  return { frame, win, post, sent: () => win.postMessage.mock.calls.map((c) => c[0] as { sb: string }) };
}
