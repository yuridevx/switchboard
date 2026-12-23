// «Выпуски»: ход раскатки, закрепление пачкой, вид.
import type { MachineRow } from "@sb/protocol";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rollState, type Keeper } from "../../lib/roll.ts";
import { useFleet } from "../../store/fleet.ts";
import * as apiModule from "../../api.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { Machine } from "../Machine.tsx";
import { hostWord, Machines } from "./Machines.tsx";
import { bulkPlan, Releases } from "./Releases.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("ход раскатки", () => {
  /** Ответ службы машины: части host и proxy — сборки build, свой файл — от 409-й. more — что у частей иначе. */
  type Part = Keeper["parts"][number];
  const keeper = (build: number, more: Partial<Record<Part["name"], Partial<Part>>> = {}) => ({
    build: 409, os: "linux", host: { build, state: "running" as const },
    parts: ([["keeper", 409], ["host", build], ["proxy", build]] as const).map(([name, b]): Part => ({ name, state: "ready", build: b, print: name[0] + b, since: 0, ...more[name] })),
  });
  /** Файлы сборки: части host и proxy собраны в ней, Keeper — в 409-й. */
  const built = (host: number, proxy = host) => ([["host.tgz", host], ["proxy.tgz", proxy], ["keeper-linux-amd64", 409]] as const).map(([name, b]) => ({ name, sha256: "a".repeat(64), size: 1, print: name[0] + b, build: b, ...(name.endsWith(".tgz") ? { needs: [] } : {}) }));
  it("ход раскатки: без связи, ждёт план, обновляется, на сборке, сбой с причиной", () => {
    expect(rollState({ online: false, build: 410 }, 412)).toMatchObject({ lamp: "off", done: false });
    const at = (build: number) => ({ online: true, build });
    expect(rollState(at(411), 412, keeper(411), built(412))).toEqual({ lamp: "busy", word: "сборка 411, ждёт план 412", done: false });
    expect(rollState(at(411), 412, keeper(411, { host: { state: "installing" } }), built(412))).toMatchObject({ lamp: "busy", word: "обновляется: Keeper ставит 412" });
    expect(rollState(at(412), 412, keeper(412), built(412))).toEqual({ lamp: "idle", word: "на сборке 412", done: true });
    expect(rollState(at(411), 412, keeper(411, { host: { state: "failed", why: "дважды не запустился" } }), built(412))).toEqual({ lamp: "failed", word: "сбой: Host — дважды не запустился · стоит сборка 411", done: false });
    // Host упал, а служба машины жива: причину она знает; поднимается; ушла и служба — как без связи
    const down = { online: false, keeper: true, build: 411 };
    expect(rollState(down, 412, keeper(411, { host: { state: "failed", why: "дважды не запустился" } }), built(412))).toMatchObject({ lamp: "failed", word: "сбой: Host — дважды не запустился · стоит сборка 411" });
    expect([rollState(down, 411, keeper(411, { host: { state: "started" } }), built(411)), rollState(down, 411, keeper(411), built(411)), rollState({ ...down, keeper: false }, 411, keeper(411), built(411))].map((x) => [x.lamp, x.word])).toEqual([["busy", "Host поднимается"], ["off", "Host не на связи"], ["off", "без связи — обновится, когда вернётся"]]);
    // служба ещё не спрошена, служба не ответила
    expect([rollState(at(412), 412, undefined, built(412)).word, rollState(at(412), 412, null, built(412)).word]).toEqual(["…", "служба машины не отвечает"]);
  });
  // чьё: тикет w524 — выпуск без правок Host страница навсегда показывала неисполненным, а сбой посредника не показывала
  it("ход раскатки: сборка без правок Host называет прежний его файл — машина на сборке; посредник прежний — ждёт, упал — сбой", () => {
    const m = { online: true, build: 411 };
    expect(rollState(m, 412, keeper(411, { proxy: { build: 412, print: "p412" } }), built(411, 412))).toEqual({ lamp: "idle", word: "на сборке 412", done: true });
    expect(rollState(m, 412, keeper(411), built(411, 412))).toEqual({ lamp: "busy", word: "сборка 411, ждёт план 412", done: false });
    expect(rollState(m, 412, keeper(411, { proxy: { build: 412, print: "p412", state: "failed", why: "порт занят" } }), built(411, 412))).toEqual({ lamp: "failed", word: "сбой: Посредник — порт занят · стоит сборка 412", done: false });
  });
  it("ход раскатки, машина для скриптов: Host нет — сверяется отпечаток её Keeper с файлом Keeper сборки", () => {
    // ответ Keeper машины без Host: host.build 0 и «stopped», у строки картины сборки нет
    const alone = (print: string, why?: string) => ({ build: 409, os: "darwin", host: { build: 0, state: "stopped" as const }, parts: [{ name: "keeper" as const, state: "ready" as const, build: 409, print, since: 0, ...(why ? { why } : {}) }, { name: "host" as const, state: "none" as const, build: 0, since: 0 }] });
    const files = [{ name: "host.tgz", sha256: "a".repeat(64), size: 1, print: "h412", build: 412, needs: [] }, { name: "keeper-darwin-arm64", sha256: "b".repeat(64), size: 1, print: "k409", build: 409 }];
    const mac = { online: true, kind: "scripts" as const };
    // код Keeper с 409-й не менялся: сборка 412 называет прежний файл — план исполнен
    expect(rollState(mac, 412, alone("k409"), files)).toEqual({ lamp: "idle", word: "на сборке 412", done: true });
    expect(rollState(mac, 412, alone("k408"), files)).toEqual({ lamp: "busy", word: "Keeper сборки 409, ждёт план 412", done: false });
    expect(rollState(mac, 412, alone("k408", "файл Keeper не скачался"), files)).toMatchObject({ lamp: "failed", done: false, word: expect.stringContaining("файл Keeper не скачался") });
    expect(rollState({ ...mac, online: false }, 412, undefined, files)).toMatchObject({ lamp: "off", done: false });
  });
});

// чьё: договор состояний части (keeper.state) и слова, которыми страница называла Host до него
it("слова Host на экранах «Флота»: каждое состояние части — своим словом; части нет или служба молчит — сборка из картины", () => {
  const m = { name: "hub", online: true, build: 411 } as MachineRow;
  const word = (state: string, why?: string) => hostWord(m, { build: 409, os: "linux", parts: [{ name: "host", state, build: 412, since: 0, ...(why ? { why } : {}) }] } as unknown as Keeper);
  expect(["none", "installing", "started", "ready", "stopping", "failed"].map((s) => word(s))).toEqual(["остановлен", "обновляется", "обновляется", "работает", "обновляется", "сбой"].map((w) => `сборка 412 · ${w}`));
  expect(word("failed", "порт занят")).toBe("сборка 412 · сбой: порт занят");
  expect([hostWord(m), hostWord(m, { build: 409, os: "linux", parts: [] } as unknown as Keeper)]).toEqual(["сборка 411", "сборка 411"]);
});

describe("закрепление пачкой", () => {
  const machines = [{ name: "laptop", build: 411, online: true }, { name: "server", build: 412, online: true }, { name: "base2", build: 410, online: false }];
  it("закрепление пачкой касается только выбранных и только тех, где оно что-то меняет", () => {
    expect(bulkPlan(["laptop", "base2"], machines, { base2: 410 }, 412, 410)).toEqual([{ machine: "laptop", online: true, from: 411, to: 410, pinned: true }]);
    // снять закрепление: только там, где оно есть; машина вернётся к сборке флота
    expect(bulkPlan(["laptop", "base2"], machines, { base2: 410 }, 412, null)).toEqual([{ machine: "base2", online: false, from: 410, to: 412, pinned: false }]);
    expect(bulkPlan([], machines, {}, 412, 411)).toEqual([]);
  });
});

describe("«Выпуски» — экран", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  it("«Выпуски»: вид «По машинам» — строка на машину; выбор галочкой открывает закрепление пачкой; вид «Сборки» помнится на устройстве", async () => {
    page(<Releases />);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Выбрать laptop" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Закрепить выбранные…" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Выбрать laptop" }));
    expect(screen.getByRole("button", { name: "Закрепить выбранные…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "К сборке флота" })).toBeTruthy();
    // у машины с Host на связи есть перезапуск Host; у машины без связи и у машины для скриптов — нет
    expect(screen.getAllByRole("button", { name: "Перезапустить Host" }).length).toBe(Object.values(useFleet.getState().machines).filter((m) => m.online && m.kind !== "scripts").length);
    fireEvent.click(screen.getByRole("radio", { name: "Сборки" }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Закрепить машину" }).length).toBeGreaterThan(0));
    expect(localStorage.getItem("sb2.ui.releases.view")).toBe('"builds"');
  });
});

// чьё: находка code-keeper 23 дек. (w784) — упал Host, и страница прятала и причину, и кнопку, хотя служба машины жива
describe("Host упал, служба машины на связи", () => {
  const WHY = "дважды не запустился: порт занят";
  /** hub без Host; служба машины: up — жива и называет причину, иначе ушла. */
  async function drop(up: boolean) {
    await fleetUp();
    const real = apiModule.api.call.bind(apiModule.api), asked: Array<[string, unknown]> = [];
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: { name: string }, input: { to?: string }) => {
      asked.push([def.name, input]);
      if (def.name === "part.restart") return {};
      const r: any = await real(def as never, input as never);
      return def.name === "keeper.state" && input.to === ".keeper@hub" ? { ...r, parts: r.parts.map((p: any) => (p.name === "host" ? { ...p, state: "failed", why: WHY } : p)) } : r;
    }) as never);
    const { machines } = useFleet.getState();
    useFleet.setState({ machines: { ...machines, hub: { ...machines.hub, online: false, keeper: up } } });
    return asked;
  }
  afterEach(() => (vi.restoreAllMocks(), fleetDown()));
  /** Нажать «Перезапустить Host» и подтвердить: просьба ушла службе машины. */
  async function restart(button: HTMLElement, asked: Array<[string, unknown]>) {
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("button", { name: "Перезапустить" }));
    await waitFor(() => expect(asked.filter(([n]) => n === "part.restart").map(([, i]) => i)).toEqual([{ to: ".keeper@hub", part: "host" }]));
  }

  it("«Выпуски»: причина сбоя и кнопка; ушла и служба машины — ни того, ни другого", async () => {
    const asked = await drop(true), row = () => screen.getByRole("checkbox", { name: "Выбрать hub" }).closest("tr")!;
    page(<Releases />);
    await waitFor(() => expect(row().textContent).toContain(`сбой: Host — ${WHY}`));
    await restart(within(row()).getByRole("button", { name: "Перезапустить Host" }), asked);
    fleetDown();
    vi.restoreAllMocks();
    await drop(false);
    page(<Releases />);
    await waitFor(() => expect(row().textContent).toContain("без связи"));
    expect(within(row()).queryByRole("button", { name: "Перезапустить Host" })).toBeNull();
  });

  it("экран машины: причина и кнопка вместо «Поставить заново» — компьютер не погиб; ушла служба — наоборот", async () => {
    const asked = await drop(true);
    page(<Machine />, "/machine/hub", "/machine/:name");
    expect(await screen.findByText(new RegExp(`сбой: ${WHY}`))).toBeTruthy();
    expect([screen.getByText(/^Host не на связи с/) && true, screen.queryByRole("button", { name: "Поставить заново" })]).toEqual([true, null]);
    await restart(screen.getByRole("button", { name: "Перезапустить Host" }), asked);
    fleetDown();
    vi.restoreAllMocks();
    const quiet = await drop(false);
    page(<Machine />, "/machine/hub", "/machine/:name");
    expect(await screen.findByRole("button", { name: "Поставить заново" })).toBeTruthy();
    expect([screen.queryByRole("button", { name: "Перезапустить Host" }), quiet.filter(([n]) => n === "keeper.state")]).toEqual([null, []]);
  });

  it("список машин: причина в строке, а не «без связи»; машина для скриптов без связи Host не ждёт", async () => {
    await drop(true);
    const { machines } = useFleet.getState();
    useFleet.setState({ machines: { ...machines, mac: { ...machines.mac, online: false, keeper: false } } });
    page(<Machines />);
    const card = (name: string) => screen.getByText(name).closest(".card")!;
    await waitFor(() => expect(card("hub").textContent).toContain(`сбой: ${WHY}`));
    expect([card("hub").textContent.includes("Host не на связи"), card("hub").textContent.includes("без связи"), card("mac").textContent.includes("без связи"), card("mac").textContent.includes("Host")]).toEqual([true, false, true, false]);
    cleanup();
  });
});
