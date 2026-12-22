/// <reference types="node" />
// Экран «Настройки → GitHub» на моке флота: при замене приложения владельца нового называет человек — поле стоит у кнопки замены.
import { reposSet } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Steps } from "../../shell/Page.tsx";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../../api.ts";
import type { Mock } from "../../mock/fleet.ts";
import { useFleet } from "../../store/fleet.ts";
import { GitHub, setupAsk } from "./Rest.tsx";

let mock: Mock;
let link: { close(): void } | null = null;

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  // первый кадр мока: waitFor двигает часы теста, пока он не придёт
  await waitFor(() => new Promise<void>((done) => {
    link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), done()) });
  }));
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), link?.close(), mock.stop()));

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

  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.) — список репозиториев читается и пишется у хозяина GitHub
  it("репозитории флота: отметка у репозитория приложения пишет repos.set списком целиком; снятие спрашивает и называет проекты, чья память в нём", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    const asked = () => spy.mock.calls.filter((c) => c[0] === reposSet).map((c) => c[1]);
    mock.state.projects.find((p) => p.id === "site")!.repo = "example/sb-base/site";
    await waitFor(() => apiModule.api.call(reposSet, { repos: ["example/sb-base", "example/sb-research"] }));
    render(<MantineProvider env="test"><QueryClientProvider client={new QueryClient()}><MemoryRouter><Steps /><GitHub /></MemoryRouter></QueryClientProvider></MantineProvider>);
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
