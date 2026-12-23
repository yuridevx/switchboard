// Машины: установка, числа Host, экран машины.
import { MantineProvider } from "@mantine/core";
import { HostMetrics } from "@sb/protocol";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { journalWord } from "../../lib/journal.ts";
import { hostLine, HostNumbers, seriesPoints, sessionsWord } from "../../lib/metrics.tsx";
import { useFleet } from "../../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { Machine } from "../Machine.tsx";
import { installCommand, Machines, osWord } from "./Machines.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("установка и журнал словами", () => {
  it("система машины — словом, как бы её ни назвали Host и Keeper; незнакомая — как есть", () => {
    // чьё: факт — дев-флот 23 дек.: «win32» в списке машин
    expect(["win32", "windows amd64", "linux", "linux amd64", "darwin", "Ubuntu 24.04", undefined].map(osWord)).toEqual(["Windows", "Windows", "Linux", "Linux", "macOS", "Ubuntu 24.04", "—"]);
  });
  it("команда установки: со ссылкой на Keeper сама его скачивает; приглашение идёт в stdin, не аргументом; на Windows — служба, пароль второй строкой stdin", () => {
    const link = { url: "https://f.example/builds/412/keeper-linux-amd64?sig=1", file: "keeper-linux-amd64" };
    const linux = installCommand("linux", "https://fleet.example", "home:k1:secret", link);
    expect(linux.split("\n")).toEqual(["curl -L -o keeper-linux-amd64 'https://f.example/builds/412/keeper-linux-amd64?sig=1'", "chmod +x keeper-linux-amd64 && echo 'home:k1:secret' | ./keeper-linux-amd64 install --base https://fleet.example"]);
    const win = installCommand("windows", "https://fleet.example", "home:k1:secret", { url: "https://f.example/k.exe", file: "keeper-windows-amd64.exe" });
    expect(win).toContain('curl.exe -L -o keeper-windows-amd64.exe "https://f.example/k.exe"');
    expect(win).toContain('$p = Read-Host "Пароль $env:USERNAME" -AsSecureString');
    expect(win).toContain('"home:k1:secret`n$([Net.NetworkCredential]::new(\'\', $p).Password)" | .\\keeper-windows-amd64.exe install --base https://fleet.example');
    expect(win).not.toContain("--logon");
    expect(win).not.toContain("--invite");
    // macOS: файл под Apple Silicon, приглашение — в stdin; пароль sudo установка спрашивает сама
    expect(installCommand("darwin", "https://fleet.example", "home:k1:secret", { url: "https://f.example/k", file: "keeper-darwin-arm64" }).split("\n")).toEqual(["curl -L -o keeper-darwin-arm64 'https://f.example/k'", "chmod +x keeper-darwin-arm64 && echo 'home:k1:secret' | ./keeper-darwin-arm64 install --base https://fleet.example"]);
    expect(installCommand("darwin", "https://fleet.example", "i")).toBe("chmod +x keeper-darwin-arm64 && echo 'i' | ./keeper-darwin-arm64 install --base https://fleet.example");
    // без ссылки — как раньше: файл кладут руками
    expect(installCommand("linux", "https://fleet.example", "i")).toBe("chmod +x keeper-linux-amd64 && echo 'i' | ./keeper-linux-amd64 install --base https://fleet.example");
    expect(installCommand("windows", "https://fleet.example", "i")).toBe('$p = Read-Host "Пароль $env:USERNAME" -AsSecureString\n"i`n$([Net.NetworkCredential]::new(\'\', $p).Password)" | .\\keeper-windows-amd64.exe install --base https://fleet.example');
  });
  it("строка журнала машины словами: запрос — имя, от кого, время, отказ с причиной; остальное — событие и сессия", () => {
    expect(journalWord({ msg: "request", type: "machine.dirs", from: "pult~a@b.c", ms: 1, ok: false, word: "bad_dir", why: "base: такой папки нет" })).toMatch(/^запрос machine.dirs от pult~a@b.c · 1 мс · отказ .+: base: такой папки нет$/);
    expect(journalWord({ msg: "request", type: "account.list", from: "pult~a@b.c", ms: 264, ok: true })).toBe("запрос account.list от pult~a@b.c · 264 мс");
    expect(journalWord({ msg: "launch", callsign: "site@laptop", start: "fork" })).toBe("launch · site@laptop");
    expect(journalWord({ msg: "host_start", build: 4 })).toBe("host_start · сборка 4");
    expect(journalWord({ msg: "ready" })).toBe("ready");
  });
});

describe("числа Host", () => {
  afterEach(cleanup);
  const T = 1_800_000_000_000, MIN = 60_000;
  const win = (at: number, o: Partial<HostMetrics> = {}): HostMetrics => ({ at, sessions: { busy: 1, idle: 2 }, queue: 0, provider: { n: 10, p50: 1000, p95: 3000, failed: 0, retries: 0 }, crashes: 0, resumes: 0, ...o });
  it("ряд по минутам складывается в отрезки: медиана — по вызовам, 95% — худший, сбои — суммой, сессии — на конец отрезка", () => {
    const rows = [
      win(T, { provider: { n: 10, p50: 1000, p95: 3000, failed: 1, retries: 0 }, crashes: 1, resumes: 1 }),
      win(T + MIN, { provider: { n: 30, p50: 2000, p95: 2500, failed: 0, retries: 2 }, sessions: { busy: 3, waiting: 1, stopped: 2 }, queue: 4 }),
      win(T + 10 * MIN),
    ];
    const pts = seriesPoints(rows, T, T + 20 * MIN, 2);
    expect(pts).toHaveLength(2);
    expect(pts[0]).toMatchObject({ at: T, p50: 1750, p95: 3000, calls: 40, failed: 1, retries: 2, crashes: 1, resumes: 1, busy: 3, waiting: 1, idle: 0, other: 2, queue: 4 });
    expect(pts[1]).toMatchObject({ at: T + 10 * MIN, calls: 10, busy: 1, idle: 2 });
  });
  it("отрезок без вызовов не даёт времени провайдера; строки вне периода не входят; пустые отрезки пропущены", () => {
    const pts = seriesPoints([win(T - MIN), win(T, { provider: { n: 0, p50: 0, p95: 0, failed: 0, retries: 0 } }), win(T + 59 * MIN)], T, T + 60 * MIN, 60);
    expect(pts.map((p) => p.at)).toEqual([T, T + 59 * MIN]);
    expect(pts[0]).toMatchObject({ p50: 0, p95: 0, calls: 0 });
  });
  it("сессии по состояниям — словами, только где кто-то есть", () => {
    expect(sessionsWord({ idle: 2, busy: 1, failed: 0, waiting: 1 })).toBe("работает 1 · ждёт ответа 1 · свободна 2");
    expect(sessionsWord({})).toBe("нет");
  });
  it("строка машины в сводке: только то, что есть — очередь, провайдер, сбои", () => {
    expect(hostLine(win(T))).toBe("работает 1 · свободна 2 · провайдер 95% 3 с");
    expect(hostLine(win(T, { sessions: {}, queue: 2, provider: { n: 0, p50: 0, p95: 0, failed: 0, retries: 0 }, crashes: 1 }))).toBe("сессий нет · в очереди ввода 2 · процесс вышел 1");
  });
  it("последнее окно словами: сессии, очередь, провайдер, сбои процессов", () => {
    render(<MantineProvider><HostNumbers m={win(T, { queue: 3, provider: { n: 12, p50: 800, p95: 4200, failed: 2, retries: 1 }, crashes: 2, resumes: 1 })} /></MantineProvider>);
    expect(screen.getByText("работает 1 · свободна 2")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText(/медиана 800 мс · 95% .* · вызовов 12 · отказов 2 · повторов 1/)).toBeTruthy();
    expect(screen.getByText("вышли сами 2 · возобновлено 1")).toBeTruthy();
  });
});

describe("экран машины", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  it("у машины на связи — её числа Host; у машины без связи блока нет", async () => {
    page(<Machine />, "/machine/laptop", "/machine/:name");
    await waitFor(() => expect(screen.getByText("Числа Host")).toBeTruthy());
    expect(screen.getByText("Очередь ввода")).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Период рядов" })).toBeTruthy();
    cleanup();
    page(<Machine />, "/machine/base2", "/machine/:name");
    await waitFor(() => expect(screen.getByText("Что на ней стояло")).toBeTruthy());
    expect(screen.queryByText("Числа Host")).toBeNull();
  });
  // чьё: условие code-front 23 дек. — строка та же, что в списке; карточки по наведению здесь нет, поэтому имя из позывного видно всегда
  it("сессии машины — строками списка: значок состояния, имя из позывного, несохранённая точка словами; ручки и тикета нет", async () => {
    page(<Machine />, "/machine/server", "/machine/:name");
    const line = await waitFor(() => document.querySelector<HTMLElement>('[data-call="migrate@server"]')!);
    expect(line.querySelector(".st")!.getAttribute("data-st")).toBe("stopped");
    expect([line.querySelector(".tag")!.textContent, line.querySelector(".said")!.textContent]).toEqual(["migrate", "точка не сохранилась · просьба остановить · lead@laptop"]);
    expect(document.querySelector(".here .handle, .here .tk")).toBeNull();
  });
});

// чьё: договор «Машины и места», раздел 2 — что компьютер погиб, говорит человек: кнопкой у машины без связи
describe("«Поставить заново»", () => {
  it("у машины без связи: имени и вида не спрашивает, приглашение уходит с again; у машины на связи кнопки нет", async () => {
    await fleetUp();
    try {
      const asked = vi.spyOn(apiModule.api, "call");
      page(<Machine />, "/machine/base2", "/machine/:name");
      fireEvent.click(await screen.findByRole("button", { name: "Поставить заново" }));
      fireEvent.click(await screen.findByRole("button", { name: "Выдать приглашение" }));
      expect(screen.queryByLabelText("Имя машины")).toBeNull();
      expect(await screen.findByRole("button", { name: "Скопировать команду" })).toBeTruthy();
      expect(asked.mock.calls.filter(([d]) => (d as { name: string }).name === "invite").map(([, input]) => input)).toEqual([{ addr: "@base2", again: true }]);
      cleanup();
      page(<Machine />, "/machine/laptop", "/machine/:name");
      expect(await screen.findByText("Сейчас")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Поставить заново" })).toBeNull();
    } finally {
      vi.restoreAllMocks();
      fleetDown();
    }
  });
});

describe("сессии в строке машины", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  // чьё: слово code-front 23 дек. по проходу дев-флота: шестьдесят имён занимали весь экран
  it("до пяти — именами; больше — одним числом, и оно ведёт на страницу машины", async () => {
    const like = Object.values(useFleet.getState().sessions)[0], on = (n: number) => act(() => useFleet.setState({ sessions: Object.fromEntries(Array.from({ length: n }, (_, i) => [`s${i}@laptop`, { ...like, callsign: `s${i}@laptop`, spec: { ...like.spec, name: `s${i}` } }])) }));
    page(<Routes><Route path="/fleet" element={<Machines />} /><Route path="/machine/:name" element={<i>страница машины</i>} /></Routes>, "/fleet");
    on(5);
    expect(screen.getAllByRole("button", { name: /^s\d$/ })).toHaveLength(5);
    on(6);
    expect(screen.queryByRole("button", { name: /^s\d$/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "6 сессий" }));
    expect(screen.getByText("страница машины")).toBeTruthy();
  });
});
