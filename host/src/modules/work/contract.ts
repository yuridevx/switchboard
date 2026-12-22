// Договор модуля работы для соседей: словарь проекта — из применённого определения его мастерской. Читается в момент вопроса, копии у машины нет.
import { type Dictionary, READ_MS, within, workDictionary } from "@sb/protocol";
import type { HostApi } from "../../core/contract.ts";

/** Не ответили в предел или отказали — отказ словом: что тогда делать, решает спросивший. */
export const dictionaryOf = (host: HostApi, project: string): Promise<Dictionary> =>
  within(host.call(workDictionary, { project }), READ_MS, "работа проекта не отдала словарь в предел", host.clock);
