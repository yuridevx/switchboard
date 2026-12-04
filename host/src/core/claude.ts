// Версия SDK и команда claude. Файл claude Host не ищет: его путь даёт Keeper (SB_CLAUDE) — программа приходит планом машины.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { CALL_MS } from "@sb/protocol";
import type { Clock } from "./clock.ts";

/** Версия SDK собранного Host: её вшивает сборщик (tools/build/digest.mjs). */
declare const SB_SDK_VERSION: string | undefined;

/** Версия SDK: у собранного Host — из сборки; у Host из исходников (разработка, тесты) — из пакета рядом. */
export function sdkVersion(): string {
  if (typeof SB_SDK_VERSION === "string") return SB_SDK_VERSION;
  return (JSON.parse(readFileSync(join(createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk"), "..", "package.json"), "utf8")) as { version: string }).version;
}

/** Команда claude: вывод вместе, предел ms по часам ядра — потом убита. */
export const claudeCli =
  (bin: string | undefined, clock: Clock, ms = CALL_MS) =>
  (args: string[], env: Record<string, string | undefined>, input?: string): Promise<{ code: number | null; out: string }> => {
    if (!bin) return Promise.resolve({ code: null, out: "файла claude нет: Host запущен без SB_CLAUDE" });
    return new Promise((resolve) => {
      const p = spawn(bin, args, { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      let out = "";
      const timer = clock.setTimeout(() => {
        p.kill("SIGKILL");
        // ответ сейчас: close ждёт и потомков, которые держат вывод
        resolve({ code: null, out: `${out}claude не ответил за ${ms / 1000} с` });
      }, ms);
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (out += d));
      p.stdin.on("error", () => {});
      p.stdin.end(input);
      p.on("error", (e) => {
        clock.clearTimeout(timer);
        resolve({ code: null, out: String(e) });
      });
      p.on("close", (code) => {
        clock.clearTimeout(timer);
        resolve({ code, out });
      });
    });
  };
