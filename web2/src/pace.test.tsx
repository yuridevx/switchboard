// Недобор ресурса: черту ведёт темп службы; у окна, которому служба темпа не назвала, ни отметки, ни недобора нет.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import { FleetPage } from "./Fleet.tsx";
import { testWire } from "./test-wire.ts";

let wire: ReturnType<typeof testWire>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));
afterEach(cleanup);

test("недобор — потрачено меньше темпа, без своего порога; у окна Fable темпа нет", async () => {
  const resets = Date.now() + 3_600_000;
  const account = (name: string, used: number) => ({ name: `claude/${name}@example.com`, kind: "claude", ok: true, limits: [{ name: "seven_day", used, resets, pace: 0.6 }, { name: "seven_day_overage_included", used: 0.1, resets }] });
  wire = testWire();
  wire.state.on["account.list"] = () => ({ accounts: [account("under", 0.55), account("over", 0.65)] });
  wire.state.on["keys.list"] = () => ({ keys: [] });
  wire.state.on["strategy.get"] = () => ({ accounts: [] });
  await connect();
  render(<FleetPage />);
  await act(async () => {});
  const bars = [...document.querySelectorAll<HTMLElement>(".bar")].map((b) => [b.firstElementChild!.textContent, !!b.dataset.under, b.style.getPropertyValue("--pace")]);
  expect(bars).toEqual([["Fable", false, ""], ["Неделя", true, "0.6"], ["Fable", false, ""], ["Неделя", false, "0.6"]]);
});
