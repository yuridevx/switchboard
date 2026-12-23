/// <reference types="node" />
// Экран «Настройки → GitHub» на моке флота: при замене приложения владельца нового называет человек — поле стоит у кнопки замены.
import { githubApp, reposSet } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { reads } from "../../reads.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import { GitHub, setupAsk } from "./Rest.tsx";

beforeEach(() => fleetUp());
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("«Настройки → GitHub»", () => {
  // чьё: факт (приложение флота может жить в личном аккаунте, а стоять на организации: при замене формы без организации приложение на неё не встанет)
  it("замена приложения называет организацию: поле стоит у кнопки замены, запрос несёт её и слово замены", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MantineProvider><QueryClientProvider client={qc}><GitHub /></QueryClientProvider></MantineProvider>);
    // приложение уже установлено: админ видит замену и поле организации рядом с ней
    expect(await screen.findByRole("button", { name: "Заменить приложение" })).toBeTruthy();
    expect(screen.getByLabelText("Организация")).toBeTruthy();
    const at = { origin: "https://f.example", pathname: "/" };
    expect(setupAsk(" team ", true, at)).toEqual({ redirect: "https://f.example/?open=settings/github", org: "team", replace: true });
    expect(setupAsk("", false, at)).toEqual({ redirect: "https://f.example/?open=settings/github" });
  });

  // чьё: код — служба отдаёт адрес установки целиком (github.ts, installUrl)
  it("обе кнопки доступа ведут ровно на адрес, который отдала служба", async () => {
    const app = await waitFor(() => apiModule.api.call(githubApp, {})), real = apiModule.api.call.bind(apiModule.api);
    expect(app.url).toMatch(/\/installations\/new$/);
    const { unmount } = page(<GitHub />);
    expect((await screen.findByRole("link", { name: "Доступ на GitHub" })).getAttribute("href")).toBe(app.url);
    unmount();
    reads.clear();
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === githubApp ? Promise.resolve({ installed: false, name: app.name, url: app.url }) : real(def, input))) as never);
    page(<GitHub />);
    expect((await screen.findByRole("link", { name: "Дать доступ к репозиториям" })).getAttribute("href")).toBe(app.url);
  });

  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.) — список репозиториев читается и пишется у хозяина GitHub
  it("репозитории флота: отметка у репозитория приложения пишет repos.set списком целиком; снятие спрашивает и называет проекты, чья память в нём", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    const asked = () => spy.mock.calls.filter((c) => c[0] === reposSet).map((c) => c[1]);
    apiModule.mock!.state.projects.find((p) => p.id === "site")!.repo = "example/sb-base/site";
    await waitFor(() => apiModule.api.call(reposSet, { repos: ["example/sb-base", "example/sb-research"] }));
    page(<GitHub />);
    const box = (name: string) => screen.findByRole<HTMLInputElement>("checkbox", { name });
    expect([(await box("example/sb-base")).checked, (await box("example/sb-web")).checked]).toEqual([true, false]);
    // приложение к нему не допущено, а в списке он есть
    expect(within(screen.getByRole("group", { name: "Репозитории флота" })).getByText("у приложения нет доступа")).toBeTruthy();
    fireEvent.click(await box("example/sb-web"));
    await waitFor(() => expect(asked().at(-1)).toEqual({ repos: ["example/sb-base", "example/sb-research", "example/sb-web"] }));
    fireEvent.click(await box("example/sb-base"));
    expect(await screen.findByText(/Без памяти и определения останутся проекты: /)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Убрать" }));
    await waitFor(() => expect(asked().at(-1)).toEqual({ repos: ["example/sb-research", "example/sb-web"] }));
  });
});
