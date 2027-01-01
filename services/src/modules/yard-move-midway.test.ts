// Посреди переезда с мастерской на Верфь ничего не теряется, а оборвался — повтор его кончает: эталон 20 (page/d-workshop-lead) и стопы кругов совета. Сам переезд — yard-move.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Reply, YardMove } from "@sb/protocol";
import { act } from "../../test/coders.ts";
import { all, post, said, shop, YARD } from "../../test/yard-shop.ts";
import { cut, moored, read, shut } from "../../test/yard.ts";
import { event, hooked, prEvent } from "./work/contract.ts";

afterEach(() => { vi.useRealTimers(); cut.after = Infinity; });

describe("посреди переезда", () => {
  // чьё: десятый круг совета, 1 янв. 2027, 103 и B1 — между чтением и записью конца переезда событие пропадало, а после них вставало вторым делом
  it("событие того же ключа в любой миг переезда: дело одно, слова целы, и держательница их слышит", async () => {
    let hit = true;
    for (let at = 0; hit; at++) {
      const x = await shop(), id = (await said(x, "secret:db")).id;
      let n = 0;
      hit = false;
      x.need(await act(x.s, "coder@laptop", { do: "take", ticket: id }));
      const arm = () => void (cut.before = async () => { if (n++ < at) return arm(); hit = true; await event(x.s.env, x.outside, x.s.fleet, { project: "site", key: "secret:db", text: "звонок в 8", by: ".secrets", trace: "t2" }); });
      arm();
      const r = await x.apply({ move: true });
      cut.before = undefined;
      x.need(r);
      if (!hit) break;
      await x.run();
      const heard = x.m.read.filter((q) => q.to === "coder@laptop").map((q) => (q.frame as { text?: string }).text).join(), c = await x.get(id);
      expect([(await x.page()).cases.length, JSON.stringify([c.machine, c.lines]).includes("звонок в 8"), heard.includes("звонок в 8")], `запись ${at}`).toEqual([1, true, true]);
    }
  }, 120_000);
  // чьё: таблица «что хранится × что делают с делом», 1 янв. 2027 (w1760) — посреди переезда слова ревью пропадали молча, а CI получал отказ
  it.each(["ревью", "CI", "Закрывает"])("%s говорит о правке в любой миг переезда: держательница слышит это, и новых дел нет", async (who) => {
    let hit = true;
    for (let at = 0; hit; at++) {
      const x = await shop({ ...YARD, tags: [{ ...YARD.tags[0]!, hook: "ci" }, YARD.tags[1]!] }), id = await post(x, "root@laptop", { title: "Обойти столб" });
      x.need(await act(x.s, "coder@laptop", { do: "take", ticket: id, ...(who === "Закрывает" ? {} : { links: ["team/site#7"] }) }));
      let n = 0;
      hit = false;
      const arm = () => void (cut.before = async () => {
        if (n++ < at) return arm();
        hit = true;
        if (who === "CI") await hooked(x.s.env, x.outside, x.s.fleet, { project: "site", name: "ci", links: ["team/site#7"], by: ".hook", text: "дыра в крыше", trace: "t9" });
        else await prEvent(x.s.env, x.outside, x.s.fleet, ["site"], { pr: "team/site#7", by: "rev", ...(who === "ревью" ? { outcome: "changes", text: "дыра в крыше" } : { outcome: "merged", text: "", body: `${"а".repeat(12_000)}\nЗакрывает: ${id}` }) }, "t9");
      });
      arm();
      const r = await x.apply({ move: true });
      cut.before = undefined;
      x.need(r);
      if (!hit) break;
      await x.run();
      const c = await x.get(id), heard = x.m.read.filter((q) => q.to === "coder@laptop").map((q) => (q.frame as { text?: string }).text).join();
      expect([(await x.page()).cases.length, c.links, who === "Закрывает" || heard.includes("дыра в крыше"), (await x.db().all("SELECT id FROM later")).length], `запись ${at}`).toEqual([1, ["team/site#7"], true, 0]);
    }
  }, 120_000);
  // чьё: тринадцатый круг совета, 1 янв. 2027, 141–143 и B1
  it("посреди переезда пришло четыре события: разобраны по порядку до решений о делах, целиком, а отказ словом остальных не держит", async () => {
    const x = await moored({ hook: "ci", ready: [{ text: "правка слита", ask: "pr", code: true }] }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), ci = (e: object) => hooked(x.s.env, x.outside, x.s.fleet, { project: "site", name: "ci", by: ".hook", text: "упало", trace: "t9", ...e });
    const review = (e: object) => prEvent(x.s.env, x.outside, x.s.fleet, ["site"], { pr: "team/site#7", by: "rev", outcome: "changes", text: "", ...e }, "t9"), W = "site-y1@laptop";
    await x.run();
    await x.does(W, { do: "say", ticket: id, links: ["team/site#7", "team/site#8"] });
    x.need(await x.act(W, { do: "done", ticket: id, line: "готово" }));
    for (const n of [7, 8]) x.prs.set(n, shut(true));
    const [def] = await x.db().all<{ json: string }>("SELECT * FROM def"), keys = Object.keys(def!);
    await x.db().run("DELETE FROM def");
    await ci({ name: "нет такого", links: ["team/site#7"] });
    await review({ text: "дыра в крыше" });
    await review({ outcome: "merged" });
    await ci({ links: ["team/site#8"], text: "тест красный" });
    await x.db().run(`INSERT INTO def (${keys.join()}) VALUES (${keys.map(() => "?").join()})`, ...Object.values(def!));
    // определение уже есть, а прежние ещё не разобраны: новое встаёт за ними
    await ci({ key: "bank", text: `итог\n${"а".repeat(12_000)}\nхвост` });
    await x.run();
    const c = await x.get(id), bank = (await x.page()).cases.find((i) => i.title === "итог");
    // о слитой отказ снят, о второй — в силе: дело не кончено, работница слышит его
    expect([c.end, (await x.db().all<{ row: string }>("SELECT row FROM answers WHERE row LIKE '✕ %'")).map((a) => a.row), read(x, W).includes("team/site#8: тест красный"), (await x.get(bank!.id)).machine!.endsWith("хвост"), (await x.db().all("SELECT id FROM later")).length]).toEqual([undefined, ["✕ team/site#8"], true, true, 0]);
    expect(x.warns.join()).toContain("не легло");
  });
  // чьё: одиннадцатый круг совета, 1 янв. 2027, 121 — запись поверх снятого дела проходила молча, а слово ключа оставалось
  it("повтор прочёл временное дело, а склейка его сняла: слова — в переехавшем, и держательница их слышит; правка временного тоже у него", async () => {
    const x = await shop(), id = (await said(x, "secret:db")).id, get = x.s.env.RECORDS.get, more = (text: string) => event(x.s.env, x.outside, x.s.fleet, { project: "site", key: "secret:db", text, by: ".secrets", trace: "t2" });
    x.need(await act(x.s, "coder@laptop", { do: "take", ticket: id }));
    const gate = () => { let open = () => {}; return { wait: new Promise<void>((r) => (open = r)), open: () => open() }; }, read = gate(), go = gate();
    let step = 0, late: Promise<unknown> | undefined;
    x.s.env.RECORDS.get = (...a) => {
      const o = get(...a);
      return Object.assign(Object.create(o), { run: async (...b: Parameters<typeof o.run>) => {
        const sql = b[1].map(([q]) => String(q)).join();
        if (!step && sql.includes("UPDATE tasks SET sent = at")) { step = 1; await more("звонок в 4"); await x.db().run("UPDATE cases SET links = ? WHERE was IS NULL", JSON.stringify(["team/site#9"])); }
        if (step === 1 && sql.includes("f.machine AS text")) { step = 2; late = more("звонок в 8"); await read.wait; }
        if (step === 2 && sql.includes("SELECT text, at FROM events")) { step = 3; const r = await o.run(...b); read.open(); await go.wait; return r; }
        return o.run(...b);
      } }) as typeof o;
    };
    x.need(await x.apply({ move: true }));
    go.open();
    await late;
    x.s.env.RECORDS.get = get;
    await x.run();
    const c = await x.get(id);
    expect([step, (await x.page()).cases.length, c.links]).toEqual([3, 1, ["team/site#9"]]);
    for (const word of ["звонок в 4", "звонок в 8"]) expect([c.machine!.includes(word), x.m.read.some((r) => r.to === "coder@laptop" && (r.frame as { text?: string }).text?.includes(word))], word).toEqual([true, true]);
  });
  it("переезд оборвался до закрытия досок, и пришло событие того же ключа: повтор его слов не теряет, и держательница их слышит", async () => {
    const x = await shop(), id = (await said(x, "secret:db")).id, more = () => event(x.s.env, x.outside, x.s.fleet, { project: "site", key: "secret:db", text: "срочная правка\nзвонок в 8", by: ".secrets", trace: "t2" });
    x.need(await act(x.s, "coder@laptop", { do: "take", ticket: id }));
    cut.after = 7;
    expect((await x.apply({ move: true })).ok).toBe(false);
    cut.after = Infinity;
    expect(await x.db().all("SELECT n FROM cases WHERE was IS NOT NULL")).not.toEqual([]);
    await more();
    x.need(await x.apply({ move: true }));
    await x.run();
    expect([(await x.get(id)).machine, x.m.read.filter((r) => r.to === "coder@laptop").map((r) => (r.frame as { text?: string }).text).join()]).toEqual([expect.stringContaining("звонок в 8"), expect.stringContaining("звонок в 8")]);
    expect((await x.page()).cases).toHaveLength(1);
  });
  it("событие того же ключа посреди переезда: дело одно — переехавшее, слова обоих в нём", async () => {
    const x = await shop(), id = (await said(x, "secret:db")).id, sessions = x.s.platform.sessions;
    let calls = 0;
    x.s.platform.sessions = async (f) => { if (++calls === 2) await event(x.s.env, x.outside, x.s.fleet, { project: "site", key: "secret:db", text: "секрет снова не подошёл", by: ".secrets", trace: "t2" }); return sessions(f); };
    x.need(await x.apply({ move: true }));
    x.s.platform.sessions = sessions;
    const all = await x.db().all<{ n: number; was: string }>("SELECT n, was FROM cases WHERE key = 'secret:db' AND over IS NULL");
    expect(all.map((c) => c.was)).toEqual([id]);
    expect(JSON.stringify((await x.get(id)).lines)).toContain("секрет снова не подошёл");
  });
  // чьё: стоп совета 1 янв. 2027 — доски принимали правки и после смены модели: закрытое там «сделано» становилось «снято», а дело оставалось открытым
  it("эталон 20 · доски отказывают с первого мига переезда; начатое раньше доходит: заведённое и взятое переезжает как есть, закрытое «сделано» им и остаётся", async () => {
    const x = await shop(), first = await post(x, "root@laptop", { title: "Обойти столб" }), done = await post(x, "root@laptop", { title: "Открыть дверь" }), sessions = x.s.platform.sessions, refused: Reply[] = [];
    const gate = () => { let open = () => {}; return { wait: new Promise<void>((r) => (open = r)), open: () => open() }; };
    // трое начали до переезда и стоят на чтении картины флота, пока переезд не прочёл доски
    const all3 = gate(), go = gate(), ours: Promise<Reply>[] = [];
    let calls = 0;
    x.s.platform.sessions = async (f) => {
      const n = ++calls;
      if (n <= 3) { if (n === 3) all3.open(); await go.wait; }
      // переезд читает картину дважды за круг: перед досками и, прочитав их, — перед делами
      if (n === 5) { go.open(); await Promise.all(ours); refused.push(await act(x.s, "root@laptop", { do: "add", ticket: first, line: "после" }), await x.s.ask("board.get", { project: "site" })); }
      return sessions(f);
    };
    ours.push(act(x.s, "coder@laptop", { do: "post", board: "problems", title: "Заведён посреди" }), act(x.s, "coder@laptop", { do: "take", ticket: first }), x.s.ask("board.do", { project: "site", do: "close", ticket: done, outcome: "done", line: "починено" }));
    await all3.wait;
    // первый круг читает картину четвёртым и пятым
    const { moved } = x.need<{ moved: YardMove }>(await x.apply({ move: true }));
    x.s.platform.sessions = sessions;
    const [late, taken, closed] = (await Promise.all(ours)) as [Reply, Reply, Reply];
    expect([late, taken, closed, ...refused]).toMatchObject([{ ok: true }, { ok: true }, { ok: true }, { ok: false, error: "other_model" }, { ok: false, error: "other_model" }]);
    expect([moved.cases, (await all(x)).map((c) => c.was)]).toEqual([2, [first, (late.result as { id: string }).id]]);
    expect(await x.get(first)).toMatchObject({ state: "go", who: "coder@laptop" });
    expect(await x.get(done)).toMatchObject({ id: done, state: "over", step: "сделано" });
  });

  // чьё: стоп совета 1 янв. 2027 — после обрыва проект жил в двух моделях разом: книга падала, задачу дочери не принимали, доски работали
  it.each([0, 1, 2, 3])("эталон 20 · обрыв на любой записи: до повтора проект у всех один — на мастерской, переезжает или на Верфи; повтор кончает переезд, и всё при своём (четверть %i)", async (part) => {
    const met = new Set<string>();
    let n = part;
    for (; n < 60; n += 4) {
      const x = await shop(), one = await post(x, "root@laptop", { title: "Обойти столб", ready: "обходит" }), two = await post(x, "root@laptop", { title: "Открыть дверь", links: [one] }), three = await post(x, "root@laptop", { board: undefined, to: "coder@laptop", title: "Посчитай прогоны", ready: "число" }), at = `обрыв на записи ${n}`;
      x.need(await act(x.s, "coder@laptop", { do: "take", ticket: two }));
      cut.after = n;
      const r = await x.apply({ move: true });
      cut.after = Infinity;
      if (!r.ok) {
        const [board, own, book, give, back] = [await x.s.ask("board.do", { project: "site", do: "add", ticket: one, line: "слово" }), await x.s.ask("yard.get", { project: "site" }), await x.s.ask("book.get", { project: "site" }),
          await x.s.ask("work.give", { project: "site", to: "coder-2@laptop", asker: "root@laptop", title: "Задача дочери", text: "" }, "klaptop"), await x.s.ask("work.dictionary", { project: "site" })];
        const on = own.ok ? "Верфь" : own.why!.includes("переезжает") ? "переезжает" : "мастерская";
        met.add(on);
        expect([own.error ?? "", board.error ?? "", book.error ?? "", give.error ?? "", back.ok], at).toEqual([...{ Верфь: ["", "other_model", "", ""], переезжает: ["no_yard", "other_model", "no_yard", "no_yard"], мастерская: ["no_yard", "", "", ""] }[on], true]);
        if (on === "мастерская") x.need(await x.s.ask("board.do", { project: "site", do: "close", ticket: (give.result as { id: string }).id, outcome: "dropped", line: "проба" }));
        // что перевёз оборванный, повтор называет вместе со своим; переезд дошёл до определения — повтор уже обычное применение
        const again = x.need<{ moved?: YardMove }>(await x.apply({ move: true })).moved;
        if (on === "Верфь") expect(again, at).toBeUndefined(); else expect(again, at).toMatchObject({ cases: 2, errands: 1, goals: { problems: 2 } });
      }
      expect((await all(x)).map((c) => c.was), at).toEqual([one, two, three]);
      const [a, b, c] = [await x.get(one), await x.get(two), await x.get(three)];
      expect(a, at).toMatchObject({ state: "wait", ready: [{ text: "обходит", ask: "session" }] });
      expect(b, at).toMatchObject({ state: "go", who: "coder@laptop", ready: [{ ask: a.id }] });
      expect(c, at).toMatchObject({ state: "go", who: "coder@laptop", asker: "root@laptop" });
      expect(await act(x.s, "coder@laptop", { do: "give", ticket: two, line: "сдала" }), at).toMatchObject({ error: "other_model", why: expect.stringContaining(b.id) });
      // держащую переезд не будит
      x.heard();
      await x.run();
      expect(x.heard().filter((h) => h.to === "coder@laptop"), at).toEqual([]);
      if (r.ok) break;
    }
    expect(n).toBeLessThan(60);
    expect(met).toContain("переезжает");
  }, 180_000);
});
