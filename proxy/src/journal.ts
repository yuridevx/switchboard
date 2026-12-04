// Журнал посредника: строки формы LogLine в proxy-<дата>.jsonl папки журнала машины — той же, куда пишут Keeper и Host.
import { logger, type Logger, type LogLine } from "@sb/protocol";
import { dayFile } from "@sb/protocol/journal";

export const PART = "proxy";

export const journal = (dir: string, base: Partial<LogLine>): Logger => logger(PART, dayFile(dir, PART), base);
