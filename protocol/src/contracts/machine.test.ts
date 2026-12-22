import { describe, expect, it } from "vitest";
import { openPort, splitPiece } from "./machine.ts";

describe("имя кусочка", () => {
  it("репозиторий и папка в нём; вложенная папка — целиком", () => {
    expect(splitPiece("team/profiles/ops")).toEqual({ repo: "team/profiles", folder: "ops" });
    expect(splitPiece("team/profiles/ops/night")).toEqual({ repo: "team/profiles", folder: "ops/night" });
  });
  it("короткое имя — не кусочек", () => {
    for (const id of ["", "team", "team/profiles", "team/profiles/", "team//ops"]) expect(splitPiece(id)).toBeNull();
  });
  it("выход из папки — не кусочек", () => {
    for (const id of ["team/profiles/..", "team/profiles/../other", "team/profiles/ops/../..", "../profiles/ops", "team/profiles/."]) expect(splitPiece(id)).toBeNull();
  });
});

// чьё: факт рабочего флота 27 нояб. (hz-win11, четыре отказа старта) — тикет pmx6r0757-w573: порт двери из временных портов ОС за время
// смены сборок занимало чужое соединение
describe("порт двери", () => {
  /** Сервер, которому порт достаётся по слову says: код отказа или ничего. */
  const server = (says: (tried: number) => string | undefined) => {
    const ports: number[] = [], failed = new Set<(e: Error) => void>();
    return {
      ports,
      once: (_: string, on: (e: Error) => void) => failed.add(on),
      off: (_: string, on: (e: Error) => void) => failed.delete(on),
      listen(port: number, _host: string, on: () => void) {
        ports.push(port);
        const code = says(ports.length);
        if (!code) return on();
        for (const f of [...failed]) (failed.delete(f), f(Object.assign(new Error(code), { code })));
      },
    };
  };

  it("первый старт: порт ниже тех, что раздаёт ОС; занятый и запрещённый системой пропущены", async () => {
    const s = server((n) => ["EADDRINUSE", "EACCES"][n - 1]);
    expect(await openPort(s, 0)).toBe(s.ports[2]);
    expect(s.ports).toHaveLength(3);
    for (const p of s.ports) expect(p >= 20_000 && p < 30_000).toBe(true);
  });
  it("прежний порт — единственный: не достался — отказ, другой не пробуется", async () => {
    const s = server(() => "EADDRINUSE");
    await expect(openPort(s, 41_547)).rejects.toMatchObject({ code: "EADDRINUSE" });
    expect(s.ports).toEqual([41_547]);
  });
  it("перебор кончается: свободного нет или беда не в порте — отказ", async () => {
    const all = server(() => "EADDRINUSE"), other = server(() => "EADDRNOTAVAIL");
    await expect(openPort(all, 0)).rejects.toMatchObject({ code: "EADDRINUSE" });
    expect(all.ports).toHaveLength(50);
    await expect(openPort(other, 0)).rejects.toMatchObject({ code: "EADDRNOTAVAIL" });
    expect(other.ports).toHaveLength(1);
  });
});
