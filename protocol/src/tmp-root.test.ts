import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import tmpRoot from "../testing/tmp-root.ts";

// чьё: тикет pmx6r0757-w754 — тесты Host оставили на машине 207 тысяч папок за 7 часов
let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "sb2-root-"));
  for (const v of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(v, base);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

it("папки тестов ложатся в папку прогона и уходят вместе с ней; временная — снова прежняя", async () => {
  const done = await tmpRoot();
  const mine = mkdtempSync(join(tmpdir(), "sb2-host-"));
  writeFileSync(join(mine, "a"), "1");
  expect(readdirSync(base)).toHaveLength(1);
  await done();
  expect([readdirSync(base), tmpdir()]).toEqual([[], base]);
});

it("папку прогона, не дошедшего до уборки, убирает следующий, когда ей больше суток; свежую и чужую не трогает", async () => {
  for (const [name, hours] of [["sb2-run-old", 25], ["sb2-run-live", 1], ["sb2-shell-x", 25]] as const) {
    mkdirSync(join(base, name, "in"), { recursive: true });
    const at = Date.now() / 1000 - hours * 3600;
    utimesSync(join(base, name), at, at);
  }
  await (await tmpRoot())();
  expect(readdirSync(base).sort()).toEqual(["sb2-run-live", "sb2-shell-x"]);
});

it("KEEP=1 — папка прогона остаётся, путь назван", async () => {
  vi.stubEnv("KEEP", "1");
  const said = vi.spyOn(console, "log").mockImplementation(() => {});
  await (await tmpRoot())();
  const path = String(said.mock.calls[0]![0]).split(": ")[1]!;
  said.mockRestore();
  expect(existsSync(path)).toBe(true);
});
