// Проверка сборки посредника до остановки прежнего (--check): только чтение. Источник свойства — слово потока 4 (4 дек., тикет
// pmx6r0757-228): «файла корня нет — это ok (первый старт создаст); если есть, то не короче 32 байт; порт не брать, ничего не писать».
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkRoot, readRoot, ROOT_BYTES, StartError } from "../src/secret.ts";

describe("посредник --check процессом, как его зовёт служба машины", () => {
  const { SB_DATA: _data, ...rest } = process.env; // папка данных — по умолчанию, в папке флота теста
  const check = (home: string) => {
    const r = spawnSync(process.execPath, [join(import.meta.dirname, "../src/main.ts"), "--check"], { env: { ...rest, SB_HOME: home, SB_BASE: "http://127.0.0.1:1" }, encoding: "utf8", timeout: 30_000 });
    return { code: r.status, out: JSON.parse(r.stdout.trim()) as { ok: boolean; why?: string } };
  };
  it("пропуск читается — одна строка {ok:true}, код 0, на диск ничего не записано; пропуска нет — {ok:false, why}, код 1", () => {
    const home = mkdtempSync(join(tmpdir(), "sb-proxy-check-"));
    expect(check(home)).toMatchObject({ code: 1, out: { ok: false, why: expect.stringContaining("пропуск машины не читается") } });
    writeFileSync(join(home, "machine.key"), "home:k1:0123456789abcdef0123\n");
    expect(check(home)).toEqual({ code: 0, out: { ok: true } });
    expect(readdirSync(home)).toEqual(["machine.key"]);
  });
});

describe("проверка корня без записи", () => {
  it("файла нет — годно, и файл не создан; годный корень — годно; короткий — отказ старта теми же словами, что у старта", () => {
    const file = join(mkdtempSync(join(tmpdir(), "sb-proxy-check-")), "secret");
    checkRoot(file);
    expect(existsSync(file)).toBe(false);
    readRoot(file); // первый старт создаёт корень
    checkRoot(file);
    writeFileSync(file, "ab".repeat(ROOT_BYTES - 1));
    expect(() => checkRoot(file)).toThrow(StartError);
    expect(() => checkRoot(file)).toThrow(`${ROOT_BYTES - 1} байт вместо ${ROOT_BYTES}`);
    expect(() => readRoot(file)).toThrow(`${ROOT_BYTES - 1} байт вместо ${ROOT_BYTES}`);
  });
});
