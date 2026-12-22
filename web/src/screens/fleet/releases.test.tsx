// «Выпуски»: ход раскатки, закрепление пачкой, вид.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rollState, type Keeper } from "../../lib/roll.ts";
import { useFleet } from "../../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { bulkPlan, Releases } from "./Releases.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("ход раскатки", () => {
  /** Ответ службы машины: части host и proxy — сборки build, свой файл — от 409-й. more — что у частей иначе. */
  type Part = NonNullable<Keeper["parts"]>[number];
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
