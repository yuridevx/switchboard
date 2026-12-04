// Журнал посредника: строки формы LogLine в proxy-<дата>.jsonl папки журнала машины — той же, куда пишут Keeper и Host.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { logger, type Logger, type LogLine } from "@sb/protocol";

export const PART = "proxy";

export function journal(dir: string, base: Partial<LogLine>): Logger {
  mkdirSync(dir, { recursive: true });
  return logger(PART, (l) => appendFileSync(join(dir, `${PART}-${new Date(l.t).toISOString().slice(0, 10)}.jsonl`), JSON.stringify(l) + "\n"), base);
}
