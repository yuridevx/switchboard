/// <reference types="node" />
// Вторая итерация экранов: выпуски пачкой и перезапуск Host, установка машины ссылкой, «пожар», журнал словами, профили, аккаунты,
// архив (сессии без архива, ветки), правила прокси (разница, вызов из архива), пуши без открытой страницы.
import { CLAUDE, type Account, type KeyRow, type Piece, type SessionRow } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Steps } from "../shell/Page.tsx";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { pageDown, pageUp } from "../test-page.ts";
import { columns } from "../lib/accounts.ts";
import { useFleet } from "../store/fleet.ts";
import { bareOf, branches } from "./Archive.tsx";
import { fireCount, installCommand } from "./fleet/Machines.tsx";
import { firstPick, itemMatches, memoryWord, mergeTask } from "./fleet/Profiles.tsx";
import { bulkPlan, Releases } from "./fleet/Releases.tsx";
import { journalWord } from "../lib/journal.ts";
import { inviteFor } from "./settings/People.tsx";
import { callRef, lineDiff } from "./settings/Proxy.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const T = 1_800_000_000_000;
const acc = (name: string, o: Partial<Account> = {}): Account => ({ name, ok: true, limits: [], ...o });
const row = (callsign: string, backup?: boolean) => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0], cwd: "~/p", ...(backup ? { backup } : {}) }, by: "~a@b.c", since: 0 }) as SessionRow;

describe("выпуски: пачкой и по машинам", () => {
  const machines = [{ name: "laptop", build: 411, online: true }, { name: "server", build: 412, online: true }, { name: "base2", build: 410, online: false }];
  it("закрепление пачкой касается только выбранных и только тех, где оно что-то меняет", () => {
    expect(bulkPlan(["laptop", "base2"], machines, { base2: 410 }, 412, 410)).toEqual([{ machine: "laptop", online: true, from: 411, to: 410, pinned: true }]);
    // снять закрепление: только там, где оно есть; машина вернётся к сборке флота
    expect(bulkPlan(["laptop", "base2"], machines, { base2: 410 }, 412, null)).toEqual([{ machine: "base2", online: false, from: 410, to: 412, pinned: false }]);
    expect(bulkPlan([], machines, {}, 412, 411)).toEqual([]);
  });
});

describe("машины", () => {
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
  it("«пожар»: у машины без связи считаются сессии, сохранявшие точки; у машины на связи — ноль", () => {
    const sessions = [row("a@base2", true), row("b@base2"), row("c@laptop", true)];
    expect(fireCount({ name: "base2", online: false }, sessions)).toBe(1);
    expect(fireCount({ name: "laptop", online: true }, sessions)).toBe(0);
  });
  it("строка журнала машины словами: запрос — имя, от кого, время, отказ с причиной; остальное — событие и сессия", () => {
    expect(journalWord({ msg: "request", type: "profile.view", from: "pult~a@b.c", ms: 1, ok: false, word: "no_profile", why: "base: такой папки нет" })).toMatch(/^запрос profile.view от pult~a@b.c · 1 мс · отказ .+: base: такой папки нет$/);
    expect(journalWord({ msg: "request", type: "account.list", from: "pult~a@b.c", ms: 264, ok: true })).toBe("запрос account.list от pult~a@b.c · 264 мс");
    expect(journalWord({ msg: "launch", callsign: "site@laptop", start: "fork" })).toBe("launch · site@laptop");
    expect(journalWord({ msg: "host_start", build: 4 })).toBe("host_start · сборка 4");
    expect(journalWord({ msg: "ready" })).toBe("ready");
  });
});

describe("профили", () => {
  const piece = (id: string, ok = true): Piece => ({ id, repo: "team/p", ok });
  it("при входе отмечен base, если он годен, иначе первый годный; на машине без кусочков — ничего", () => {
    expect(firstPick([piece("web"), piece("base")])).toEqual(["base"]);
    expect(firstPick([piece("base", false), piece("ops")])).toEqual(["ops"]);
    expect(firstPick([])).toEqual([]);
    // прежний выбор держится, пока его кусочки есть на машине
    expect(firstPick([piece("web"), piece("base")], ["web", "gone"])).toEqual(["web"]);
  });
  // чьё: код — пределы индекса памяти считает машина; страница складывает слова из её чисел
  it("мера памяти: слова из чисел машины — строки и килобайты против её же пределов", () => {
    expect(memoryWord({ lines: 66, bytes: 12_100, maxLines: 200, maxBytes: 25_000 })).toBe("66 из 200 строк · 12,1 из 25 КБ");
    expect(memoryWord({ lines: 0, bytes: 0, maxLines: 200, maxBytes: 25_000 })).toBe("0 из 200 строк · 0 из 25 КБ");
    // предел другой — слова другие: своего числа у страницы нет
    expect(memoryWord({ lines: 3, bytes: 40_000, maxLines: 150, maxBytes: 32_000 })).toBe("3 из 150 строк · 40 из 32 КБ");
  });
  it("поиск внутри набора — по имени и описанию; задача сведения называет репозиторий, шаг и файлы", () => {
    expect(itemMatches({ name: "deploy", about: "Выкладка сайта" }, "выкл")).toBe(true);
    expect(itemMatches({ name: "deploy" }, "тест")).toBe(false);
    expect(itemMatches({ name: "deploy" }, " ")).toBe(true);
    const task = mergeTask({ repo: "team/profiles", op: "rebase", files: ["skills/a.md"] });
    expect(task).toContain("team/profiles");
    expect(task).toContain("«rebase»");
    expect(task).toContain("skills/a.md");
  });
});

describe("аккаунты", () => {
  const key = (name: string, o: Partial<KeyRow> = {}): KeyRow => ({ name, protocol: CLAUDE, at: T, tail: "…", ...o });
  it("строки стоят в порядке ответа машины, а не ключей; ключ без ответа — за ними; негодный токен — в конце", () => {
    // источник: слово пользователя 30 нояб. — сверху вниз в порядке траты; порядок считает машина
    const week = (resets: number) => [{ name: "seven_day", used: 0.3, resets }];
    const cols = columns([key("a@b.c"), key("b@b.c"), key("c@b.c"), key("d@b.c")], [acc("c@b.c", { ok: false, why: "Claude не принял токен", limits: week(T + 10) }), acc("b@b.c", { limits: week(T + 5000) }), acc("a@b.c", { limits: week(T + 1000) })]);
    expect(cols.map((c) => c.name)).toEqual(["b@b.c", "a@b.c", "d@b.c", "c@b.c"]);
  });
  it("аккаунт — ключ флота: в строки идут только ключи с протоколом claude; режимы каналов — из ключа, канал не назван — по счёту; срок, темп и «полон» — от машины", () => {
    // чьё: код — строки экрана собирает columns из ключей и ответа машины
    // срок и темп машина называет у окна недели аккаунта
    const limits = [{ name: "five_hour", used: 0.1 }, { name: "seven_day", used: 0.3, due: T + 5000, pace: 0.4 }];
    const cols = columns([key("a@b.c", { channels: { fable: { mode: "off" } } }), { name: "orca", protocol: "anthropic", at: T, tail: "…" }], [acc("a@b.c", { limits }), acc("gone@b.c")]);
    expect(cols).toEqual([{ name: "a@b.c", kind: "claude", ok: true, channels: { fable: { mode: "off" }, other: { mode: "auto" } }, keep: false, limits }]);
    // метка «беречь Fable» и тариф — из записи ключа
    expect(columns([key("p@b.c", { keep: true, tier: "5x" })], [acc("p@b.c")])[0]).toMatchObject({ keep: true, tier: "5x" });
  });
});

describe("архив", () => {
  it("сводка: какие живые сессии точек не сохраняют", () => {
    expect(bareOf([row("z@l"), row("a@l", true), row("b@l")])).toEqual(["b@l", "z@l"]);
  });
  it("ветки линии точек: точка с основой не из предыдущей — ветка с отступом; продолжение ветки держит отступ", () => {
    const t = branches([{ point: "p1" }, { point: "p2", base: "p1" }, { point: "p3", base: "p2" }, { point: "p4", base: "p1" }, { point: "p5", base: "p4" }]);
    expect(t.p2).toEqual({ depth: 0 });
    expect(t.p4).toEqual({ depth: 1, from: "p1" });
    expect(t.p5).toEqual({ depth: 1 });
  });
});

describe("правила прокси", () => {
  it("разница построчно: убранное и поставленное; одинаковое — как есть", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc")).toEqual([{ kind: "same", text: "a" }, { kind: "del", text: "b" }, { kind: "add", text: "B" }, { kind: "same", text: "c" }]);
    expect(lineDiff("a\nb", "a")).toEqual([{ kind: "same", text: "a" }, { kind: "del", text: "b" }]);
    expect(lineDiff("x", "x").every((l) => l.kind === "same")).toBe(true);
  });
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: вызов модели — запись ответа разговора; в адресе — разговор и её место
  it("вызов из архива в адресе: разговор и место записи ответа; обрубок — не ссылка", () => {
    expect(callRef("talk-site@laptop", "12")).toEqual({ talk: "talk-site@laptop", seq: 12 });
    for (const [talk, seq] of [[null, "12"], ["t", null], ["t", ""], ["t", "0"], ["t", "1.5"], ["t", "c3"], ["", "3"]] as const) expect(callRef(talk, seq)).toBeNull();
  });
});

describe("люди", () => {
  it("приглашение из строки человека: устройство — имя~почта, машина — @имя с владельцем", () => {
    expect(inviteFor("~anya@example.com", "device", "phone")).toEqual({ addr: "phone~anya@example.com" });
    expect(inviteFor("~anya@example.com", "machine", "anya-pc")).toEqual({ addr: "@anya-pc", owner: "~anya@example.com" });
  });
});

describe("экраны второй итерации в отрисовке", () => {
  function page(ui: ReactNode, at = "/fleet/releases") {
    reads.clear(); // каждая отрисовка страницы теста читает заново
    return render(<MantineProvider><QueryClientProvider client={reads}><MemoryRouter initialEntries={[at]}><Steps /><Routes><Route path="*" element={ui} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
  }
  beforeEach(async () => {
    localStorage.clear();
    apiModule.connect();
    await pageUp();
  });
  afterEach(() => (cleanup(), pageDown()));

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
