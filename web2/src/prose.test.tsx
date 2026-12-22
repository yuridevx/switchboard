// Позывной живой сессии в тексте — ссылка на её разговор, и в конце предложения тоже.
import { act, cleanup, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import { openFleet } from "./fleet.ts";
import { C, testWire } from "./test-wire.ts";
import { Prose } from "./ui.tsx";

const wire = testWire();
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));

test("ссылкой становится позывной живой сессии; точка после него не мешает, почта и чужое имя остаются текстом", async () => {
  await connect();
  openFleet();
  await act(async () => wire.picture());
  for (const [text, links] of [[`Ведёт ${C}.`, 1], [`${C}, \`${C}\``, 2], ["site@box.com", 0], [`${C}-2`, 0], ["none@box", 0]] as const) {
    render(<Prose text={text} />);
    expect(screen.queryAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("#/session/")).length, text).toBe(links);
    cleanup();
  }
});
