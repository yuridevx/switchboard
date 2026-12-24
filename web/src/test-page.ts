// Страница теста — настоящая: соединение страницы (openPage) и кэш чтений (reads). Тест экрана, который пишет и ждёт перечитанного,
// получает кадр «изменилось» мока тем же путём, что страница у человека.
import { waitFor } from "@testing-library/react";
import { expect } from "vitest";
import { reads } from "./reads.ts";
import { useTalks } from "./session/index.ts";
import { closePage, openPage } from "./shell/link.ts";
import { emptyPicture, useFleet } from "./store/fleet.ts";

/** Открыть соединение и дождаться первого снимка картины: waitFor двигает часы теста, пока он не придёт. */
export async function pageUp(): Promise<void> {
  useFleet.setState({ ...emptyPicture, putting: {} });
  openPage();
  await waitFor(() => expect(useFleet.getState().you).not.toBeNull());
}

/** Закрыть соединение и забыть прочитанное и разговоры: следующий тест начинает с пустой страницы. */
export function pageDown(): void {
  closePage();
  reads.clear();
  useTalks.setState({}, true);
}
