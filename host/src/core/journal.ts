// Журнал Host: строки формы LogLine в host-<дата>.jsonl папки журнала машины — той же, куда пишут Keeper, посредник и держатели.
import { logger, type Logger, type Sink } from "@sb/protocol";
import { dayFile } from "@sb/protocol/journal";

/** now — часы стенда; also — кому ещё отдать записанную строку. */
export const hostLogger = (dir: string, machine: string, fleet: string, now?: () => number, also?: Sink): Logger => logger("host", dayFile(dir, "host", now, also), { machine, fleet });
