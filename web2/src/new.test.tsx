// Новая сессия: проект, в котором сессий ещё нет, выбрать можно; без модели сессия не открывается.
import type { Model } from "@sb/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import { openFleet } from "./fleet.ts";
import { NewSession } from "./New.tsx";
import { testWire } from "./test-wire.ts";

let wire: ReturnType<typeof testWire>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));
afterEach(cleanup);

test("первая сессия проекта: проект назван адресом, модель выбирает человек, запрос несёт и то и другое", async () => {
  wire = testWire();
  wire.state.on["people.list"] = () => ({ people: [], projects: [{ id: "empty", name: "Пустой", members: [] }] });
  // модель и у вида аккаунтов, и у ключа провайдера; вид, чьи аккаунты выключены, — не провайдер
  wire.state.on["keys.list"] = () => ({ keys: [{ name: "claude/a@b.c", protocol: "claude" }, { name: "kimi", protocol: "anthropic" }, { name: "chatgpt/a@b.c", protocol: "chatgpt", channels: { codex: { mode: "off" } } }] });
  wire.state.on["keys.models"] = (f) => ({ models: [{ id: f.name === "claude" ? "claude-opus-5-6" : "k3.1-pro" } as Model] });
  wire.state.on["session.open"] = () => ({ callsign: "first-1@box" });
  await connect();
  openFleet();
  wire.picture();
  location.hash = "#/new/empty";
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  render(<NewSession rooms={[]} />);
  await act(async () => {});
  expect(screen.getByLabelText<HTMLSelectElement>("Проект").selectedOptions[0].text).toBe("Пустой");
  fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "first" } });
  const open = screen.getByText<HTMLButtonElement>("Открыть");
  expect(open.disabled).toBe(true);
  expect([...screen.getByLabelText("Модель").querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["Claude", "Kimi"]);
  fireEvent.change(screen.getByLabelText("Модель"), { target: { value: "claude claude-opus-5-6" } });
  await act(async () => void fireEvent.click(open));
  expect(wire.asked("session.open")[0]).toMatchObject({ to: "@box", spec: { name: "first", project: "empty", key: "claude", model: "claude-opus-5-6" } });
});
