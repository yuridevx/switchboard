// @memory/core — формат записи памяти и текст сообщения памяти. Без среды: один и тот же код идёт в Node и в Worker.
export { type Aim, linksOf, parse, wordsOf, type Head, type Section, type MemoryRecord } from "./record.ts";
export { index, memoryMessage, memoryChanged, PARTS, skillsOf, type Entry, type Memory, type Skill } from "./message.ts";
export { FLEET, home, inRoot, isDirection, layout, placed, type Place } from "./layout.ts";
export { check, MARKS, type Write, type Verdict, type Refusal, type Note } from "./check.ts";
export { aimsOf, visionOf } from "./direction.ts";
export { page, type Page } from "./page.ts";
export { LINE_MAX, SERVICE, tellNotes, TEXT_MAX, undoes } from "./notes.ts";
export { siteNotes } from "./site.ts";
