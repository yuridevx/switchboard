// @memory/core — формат записи памяти и текст сообщения памяти. Без среды: один и тот же код идёт в Node и в Worker.
export { head, parse, fixed, sectionText, words, type Head, type Section, type MemoryRecord } from "./record.ts";
export { index, memoryMessage, memoryChanged, type Entry, type Memory } from "./message.ts";
