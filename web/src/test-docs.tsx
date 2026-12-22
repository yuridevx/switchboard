// Экран «Документы» в тестах: те же адреса, что в приложении, и рамка страницы, у которой в happy-dom своего окна нет.
import { act, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { Route, Routes, useLocation } from "react-router";
import { expect, vi } from "vitest";
import { Docs } from "./screens/Docs.tsx";
import { page } from "./test-fleet.tsx";

export const DOCS = ["docs/:project?", "docs/:project/at/*", "docs/:project/page/:page", "docs/:project/tag/:tag"];
/** Где страница и с каким состоянием перехода: часть, которую документ покажет. */
export const At = () => { const l = useLocation(); return <output data-testid="at" data-sel={(l.state as { sel?: string } | null)?.sel ?? ""}>{l.pathname}</output>; };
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
/** Рамка страницы sel: её окно — подставное; post — сообщение экрану от страницы, sent — что экран сказал странице. */
export async function frameOf(sel: string) {
  const frame = await waitFor(() => { const el = one<HTMLIFrameElement>(sel); expect(el).toBeTruthy(); return el!; });
  const win = { postMessage: vi.fn() };
  Object.defineProperty(frame, "contentWindow", { configurable: true, value: win });
  const post = (data: object) => act(() => void dispatchEvent(new MessageEvent("message", { data, source: win as unknown as Window })));
  return { frame, win, post, sent: () => win.postMessage.mock.calls.map((c) => c[0] as { sb: string; id: string | null; text: string }) };
}
