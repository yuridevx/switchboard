// Секреты посредника. Корень — 32 случайных байта в своём файле; секрет названного — «<id>.<HMAC(корень, id)>»: хранить его не надо,
// после перезапуска он тот же, и процессы сессий, пережившие перезапуск, с ним узнаются. Кто назван — видно из самого секрета.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { SecretId } from "@sb/protocol";
import { ownerOnly, writeOwned } from "./files.ts";

export const ROOT_BYTES = 32;

/** Посредник не стартует: причина — словами для журнала и stderr. */
export class StartError extends Error {}

/** Корень из файла: нет файла — создаётся. Короткий корень — пустой или битый файл — дал бы вычислимые секреты сессий: посредник
 *  не стартует, файл не трогает, чинит агент. */
export function readRoot(file: string): Buffer {
  try {
    if (!existsSync(file)) writeOwned(file, randomBytes(ROOT_BYTES).toString("hex"));
    ownerOnly(file);
  } catch (e) {
    throw new StartError(`корень секретов ${file} не читается: ${(e as Error).message}`);
  }
  return rootOf(file);
}

/** Проверка корня без записи: файла нет — годно, первый старт его создаст; есть — он должен читаться и быть не короче положенного. */
export function checkRoot(file: string): void {
  if (existsSync(file)) rootOf(file);
}

/** Корень из существующего файла: не читается или короткий — отказ старта с причиной. */
function rootOf(file: string): Buffer {
  let root: Buffer;
  try {
    root = Buffer.from(readFileSync(file, "utf8").trim(), "hex");
  } catch (e) {
    throw new StartError(`корень секретов ${file} не читается: ${(e as Error).message}`);
  }
  if (root.length < ROOT_BYTES) throw new StartError(`корень секретов ${file}: ${root.length} байт вместо ${ROOT_BYTES} — файл пуст или побит; посредник его не пересоздаёт, чинит агент`);
  return root;
}

export type Secrets = { of(id: SecretId): string; who(given: string): SecretId | null };

export function secrets(root: Buffer): Secrets {
  const of = (id: string) => `${id}.${createHmac("sha256", root).update(id).digest("base64url")}`;
  return {
    of,
    /** Чей секрет предъявлен: id из него самого, подпись сверяется за постоянное время. Не по договору или подпись не сошлась — null. */
    who(given) {
      const id = SecretId.safeParse(given.slice(0, Math.max(0, given.lastIndexOf("."))));
      if (!id.success) return null;
      const got = Buffer.from(given), want = Buffer.from(of(id.data));
      return got.length === want.length && timingSafeEqual(got, want) ? id.data : null;
    },
  };
}
