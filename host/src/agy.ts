// Программа agy закреплённой версии на машине. Пакета npm у agy нет: выпуск качается по адресу из манифеста официального установщика
// (https://antigravity.google/cli/install.sh) — адрес несёт версию и номер выпуска, рядом хэш sha512. Host кладёт программу в свою папку данных
// один раз на версию: `<папка данных>/agy-bin/<версия>/agy`. Самообновление у процесса выключено — версию меняет только правка: версия и номер сборки — в договоре (ANTIGRAVITY), адрес и хэш — PIN здесь.
// SB_AGY — готовый файл agy вместо скачивания: флот в коробке и раннеры берут его из своего кэша.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ANTIGRAVITY, type Logger } from "@sb/protocol";

/** Закреплённый выпуск: манифест установщика на 2 дек. 2026. В архиве Linux один файл — antigravity; у Windows выпуск — сам exe. */
export const PIN = {
  version: ANTIGRAVITY.version,
  files: {
    "linux-x64": { url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.22-5241614164164608/linux-x64/cli_linux_x64.tar.gz", sha512: "eeaee801572073a8fa8c1b9faaac62fd2d7e9b76e8b9bd27d5f14707cfa5c64ee8661e08e57ebba8a25efe0714c5fe9d029a29e0412c352eb6714c9699d1fb35" },
    "win32-x64": { url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.22-5241614164164608/windows-x64/cli_windows_x64.exe", sha512: "635c1024383e3779f3590a0e4462bc9ff1585c2eec4d6090f60ae5652f3a3b72d176449fbb064ec303e8c5df8785f8c7296fa85744ec929af334075b55f9b824" },
  } as Record<string, { url: string; sha512: string }>,
};
/** Предел скачивания: выпуск — сотни мегабайт. */
const FETCH_MS = 30 * 60_000;

/** file — файл программы, когда он есть на машине; fetch — скачать закреплённый выпуск, если его ещё нет: итог — строкой журнала,
 *  скачивание одно на запуск Host — второй вызов ждёт исхода первого; stop — оборвать идущее скачивание: Host останавливается. */
export function agyProgram(data: string, env: Record<string, string | undefined>, log: () => Logger | undefined) {
  const dir = join(data, "agy-bin", PIN.version);
  const file = join(dir, process.platform === "win32" ? "agy.exe" : "agy");
  const stopping = new AbortController();
  let fetching: Promise<void> | undefined;
  return {
    file: (): string | undefined => (env.SB_AGY ? env.SB_AGY : existsSync(file) ? file : undefined),
    stop: () => stopping.abort(),
    fetch: (): Promise<void> => (fetching ??= download()),
  };
  async function download(): Promise<void> {
    const pin = PIN.files[`${process.platform}-${process.arch}`];
    if (env.SB_AGY || existsSync(file)) return;
    if (!pin) return void log()?.warn("agy.fetch", { why: `выпуска agy для ${process.platform}-${process.arch} нет: сессии на аккаунтах Antigravity на этой машине не запускаются` });
    const t0 = Date.now(), tmp = join(dir, "download");
    try {
      mkdirSync(dir, { recursive: true });
      const res = await fetch(pin.url, { signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(FETCH_MS)]) });
      if (!res.ok || !res.body) throw new Error(`хранилище выпусков ответило ${res.status}`);
      const hash = createHash("sha512");
      await pipeline(Readable.fromWeb(res.body as never), async function* (chunks) { for await (const c of chunks) { hash.update(c as Buffer); yield c; } }, createWriteStream(tmp));
      if (hash.digest("hex") !== pin.sha512) throw new Error("хэш скачанного выпуска не совпал с закреплённым");
      if (pin.url.endsWith(".tar.gz")) {
        await new Promise<void>((done, fail) => execFile("tar", ["-xzf", tmp, "-C", dir, "antigravity"], (e) => (e ? fail(e) : done())));
        renameSync(join(dir, "antigravity"), file);
        rmSync(tmp, { force: true });
      } else renameSync(tmp, file);
      chmodSync(file, 0o755);
      log()?.info("agy.fetch", { version: PIN.version, ms: Date.now() - t0, why: `agy ${PIN.version} скачан за ${Math.round((Date.now() - t0) / 1000)} с` });
    } catch (e) {
      rmSync(tmp, { force: true });
      if (!stopping.signal.aborted) log()?.error("agy.fetch", { version: PIN.version, word: "fetch_failed", why: `agy ${PIN.version} не скачан: ${(e as Error).message} — сессии на аккаунтах Antigravity не запустятся до перезапуска Host` });
    }
  }
}
