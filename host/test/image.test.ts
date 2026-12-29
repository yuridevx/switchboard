// Что из строк снимка садится на другом компьютере: чего там не было, туда не едет. Снимок убранной без памяти и отметку архива держит wipe.test.ts,
// перенос и новый компьютер — move.test.ts и again.test.ts.
import { afterEach, expect, it } from "vitest";
import { landed } from "../src/core/image.ts";
import { type CoreRecord, CURSOR, KEEP, PART } from "../src/core/store.ts";
import { make as points, SAVE_MS } from "../src/modules/points/points.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(() => st?.stop());

// чьё: слепой архитектор 23 дек. (page/d-session-image) — таблица отвечает и за просьбы, которых компьютер не довёл, и за разделы самого ядра
it("садятся просьбы к сессии и разделы модулей; процесс прежнего компьютера, его ход, работы и место в его выводе — нет", () => {
  const asked = { remove: "~yuri@example.com", after: { op: "restart", at: 1 }, halt: { why: "asked", by: "~yuri@example.com" }, fresh: true } as const;
  const there = { state: "busy", turn: { since: 3 }, tasks: ["t1"], error: "упала", waits: ["sdk"], applied: "отпечаток", fork: "h1" } as const;
  const got = landed({ session: { serial: "s-1", ...asked, ...there } as unknown as CoreRecord, section: { "host-memory": { at: "c1" }, [CURSOR]: { start: 1, seen: 9 }, [KEEP]: { start: 1 }, [`${PART}tools`]: { start: 1 } } });
  expect(got).toEqual({ session: { serial: "s-1", ...asked }, section: { "host-memory": { at: "c1" } } });
});

// чьё: дизайн page/d-session-image, таблица условий — «субагенты: обычно не едут, при переносе и уходе едут»; что сессия отпущена, знает ядро
it("память субагентов — только в снимке сессии, которую отпускают на другую машину", async () => {
  st = await stand({ modules: [points()] });
  st.services.handlers["points.put"] = () => ({ upload: {}, done: true });
  const { s } = await st.open("site"), { memory } = st.kernel["engine"](s.rec.spec), files = memory.files.bind(memory), kids: boolean[] = [];
  memory.files = (id, k) => (kids.push(!!k), files(id, k));
  const save = (o: object) => st!.request("points.save", { to: s.callsign, ...o }, "pult~yuri@example.com");
  expect((await save({})).ok).toBe(true);
  expect(kids).not.toContain(true);
  expect((await save({ move: true })).ok).toBe(true);
  expect(kids.at(-1)).toBe(true);
});

// чьё: замечание приёмки 126-й выкладки, 29 дек. (pmx6r0757-w1611) — снимок срывался до архива молча, и своего срока сессия больше не получала
it("файл модуля пропал посреди снимка: причина в журнале, и следующий снимок идёт своим сроком", async () => {
  let lost = true;
  st = await stand({ modules: [points(), { name: "host-notes", files: () => (lost ? ["notes/нет.md"] : []) }] });
  const puts: unknown[] = [];
  st.services.handlers["points.put"] = (f) => (puts.push(f), { upload: {}, done: true });
  await st.open("site");
  await until(() => st!.journal().some((l) => l.msg === "point" && l.word === "memory_broken"), "причина в журнале");
  lost = false;
  await st.clock.due(SAVE_MS);
  await until(() => puts.length === 1, "следующий снимок");
});
