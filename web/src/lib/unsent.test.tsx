// Слова «новых записей здесь может не быть»: история флота неполна, пока Host на машине старше служб.
// чьё: факт — дев-флот, 23 дек. 2026: новые службы не брали журнал у прежнего Host, и у убранной сессии история молча отвечала пустым
// списком; решение code-chief — каталог и счёт молча неполными не бывают.
import type { MachineRow } from "@sb/protocol";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Archive } from "../screens/Archive.tsx";
import { Spend } from "../screens/Spend.tsx";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { reads } from "../reads.ts";
import { outdated, Unsent } from "./Unsent.tsx";

const m = (name: string, build: number | undefined, more: Partial<MachineRow> = {}) => ({ name, owner: "~a@b.c", online: true, since: 1, os: "linux", keeper: true, ...(build === undefined ? {} : { build }), ...more }) as MachineRow;
/** Сборка каталога; host — номер, которым она называет часть Host. */
const catalog = (stable: number, host: number) => ({ stable, builds: [{ build: stable, at: 1, parts: [{ name: "host.tgz", sha256: "c".repeat(64), size: 1, print: "h" + host, build: host, needs: [] }] }] }) as never;

describe("чей Host отстал от сборки флота", () => {
  it("на связи и старше части Host в сборке — отстал; сборка новее, а код Host прежний — нет; без связи, для скриптов и новее сборки — нет", () => {
    // 539 назвала Host прежним файлом сборки 538 (дев-флот, 23 дек.)
    expect(outdated([m("lin", 538), m("win", 537)], catalog(539, 538))).toEqual(["win"]);
    expect(outdated([m("off", 1, { online: false }), m("scr", undefined, { kind: "scripts" }), m("new", 9)], catalog(5, 5))).toEqual([]);
    expect(outdated([m("lin", 1)], undefined)).toEqual([]);
  });
});

describe("слова на экранах", () => {
  beforeEach(async () => { await fleetUp("sample"); reads.clear(); });
  afterEach(fleetDown);
  const said = () => screen.findByText(/ещё не обновил(ся: его|ись: их) новых записей здесь может не быть/);

  it("«Архив» и «Расход» называют компьютер; слова об одной машине — только когда отстала она", async () => {
    page(<Archive />, "/archive");
    expect((await said()).textContent).toBe("Компьютер anya-pc ещё не обновился: его новых записей здесь может не быть");
    cleanup();
    page(<Spend />, "/spend");
    await said();
    cleanup();
    page(<><Unsent machine="anya-pc" /><p>тут</p></>);
    await said();
    cleanup();
    page(<><Unsent machine="laptop" /><p>тут</p></>);
    await screen.findByText("тут");
    expect(screen.queryByText(/ещё не обновил/)).toBeNull();
  });

  it("компьютер обновился — слова ушли сами", async () => {
    page(<Archive />, "/archive");
    await said();
    const was = useFleet.getState().machines;
    useFleet.setState({ machines: { ...was, "anya-pc": { ...was["anya-pc"], build: 412 } } });
    await waitFor(() => expect(screen.queryByText(/ещё не обновил/)).toBeNull());
  });
});
