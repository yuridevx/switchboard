// @memory/core — формат записи памяти и текст сообщения памяти. Без среды: один и тот же код идёт в Node и в Worker.
export { keyOf, parse, fixed, sectionText, words, type Head, type Section, type MemoryRecord } from "./record.ts";
export { index, memoryMessage, memoryChanged, skillsOf, type Entry, type Memory, type Skill } from "./message.ts";
export { FLEET, home, inRoot, layout, placed, type Place } from "./layout.ts";
export { check, QUEUE_DAYS, queueMax, type Write, type Verdict, type Refusal, type Mark, type Note } from "./check.ts";
export { page, type Page, type PagePart } from "./page.ts";
export { SERVICE, TEXT_MAX } from "./notes.ts";
export { siteNotes } from "./site.ts";
export { say } from "./word.ts";
export { LINE_MAX, undoes } from "./notes.ts";
