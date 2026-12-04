// Проверка сборки посредника до остановки прежнего (--check): только чтение. Источник свойства — слово потока 4 (4 дек., тикет
// pmx6r0757-228): «файла корня нет — это ok (первый старт создаст); если есть, то не короче 32 байт; порт не брать, ничего не писать».
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkRoot, readRoot, ROOT_BYTES, StartError } from "../src/secret.ts";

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
