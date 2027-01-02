// Дело правит, снимает и передаёт любая сессия проекта, а кого это задело, тот слышит: кто, что и почему.
// чьё: слово владельца 2 янв. 2027, после первого часа большого проекта на Верфи — сессия что-то делает, значит, её просили или есть причина; запрещать незачем, нужно сказать тем, кто делом занят.
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOUR, later, MIN, moored, session, type Site } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());
const R = "root@laptop", L = "road@laptop", H = "helper@laptop", A = "coder@laptop", B = "asker@laptop", W = "site-y1@laptop", J = "site-y1-judge@laptop";
const CLEAN = { text: "0 блокеров", ask: "session" };
const yard = () => moored({ tags: [{ name: "road", lead: {} }] }, [session(H, 6), session(A, 7), session(B, 8)]);
/** что прочла who с этого мига */
const since = (x: Site) => { const at = x.m.read.length; return (who: string) => x.m.read.slice(at).filter((r) => r.to === who).map((r) => (r.frame as { text?: string }).text ?? ""); };

describe("чужое дело", () => {
  it("соседка переписала, назвала час и сняла: работница слышит сразу, кто и почему, ведущая — сводкой, себе соседка не пишет", async () => {
    const x = await yard(), id = await x.does(R, { do: "case", title: "Обойти столб", tag: "road" });
    await x.run();
    const heard = since(x);
    await x.does(H, { do: "edit", ticket: id, gist: "Столб новый", line: "старый снесли" });
    await x.run();
    expect(heard(W).join()).toMatch(/helper@laptop — переписала: суть — старый снесли/);
    await x.does(H, { do: "say", ticket: id, in: "3h", or: "глянь на столб", line: "везут краску" });
    await x.run();
    expect([heard(W).join(), (await x.get(id)).tasks.at(-1)!.or]).toEqual([expect.stringMatching(/helper@laptop — ждёт до .*глянь на столб\nвезут краску/), "глянь на столб"]);
    await x.does(H, { do: "drop", ticket: id, line: "столба нет" });
    // «снято» она слышит раньше, чем её уберут: час спустя то и другое пришлось бы на один проход
    await x.run();
    await later(x, HOUR);
    expect(heard(W).join()).toMatch(/helper@laptop — снято: столба нет/);
    expect(heard(L).join()).toMatch(/правили другие[^]*переписала: суть — старый снесли[^]*сняла — столба нет/);
    expect([heard(H), (await x.get(id)).lines.filter((l) => l.by === H)]).toEqual([[], [expect.objectContaining({ text: "переписала: суть — старый снесли" }), expect.anything(), expect.anything(), expect.objectContaining({ text: "сняла — столба нет" })]]);
  });
  it("соседка отдала дело другой: прежняя слышит «не доделывай», новая — чьи это слова; приёмщице — что дело сменили", async () => {
    const x = await yard(), id = await x.does(R, { do: "case", title: "Обойти столб", ready: [CLEAN] });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "обошла", links: [] });
    await x.run();
    const heard = since(x);
    await x.does(H, { do: "edit", ticket: id, ready: [{ ...CLEAN, text: "0 царапин" }], line: "блокеры не о том" });
    await x.run();
    expect(heard(J).join()).toContain("helper@laptop — переписала: «готово» — блокеры не о том");
    await x.does(H, { do: "task", ticket: id, to: A, line: "обойди слева" });
    await x.run();
    expect([heard(J).join(), heard(A).join()]).toEqual([expect.stringMatching(/helper@laptop — задачу дали другую: «обойди слева»; эту не доделывай/), expect.stringContaining("helper@laptop: обойди слева")]);
    // и берёт его себе та, кому он не был дан
    await x.does(B, { do: "task", ticket: id, to: B, line: "доделаю сама" });
    await x.run();
    expect([(await x.get(id)).who, heard(A).at(-1)]).toEqual([B, expect.stringContaining("asker@laptop — задачу дали другую")]);
  });
  it("дело перевели в другую цель: слышат обе ведущие, по разу", async () => {
    const x = await yard(), id = await x.does(H, { do: "case", title: "Покрасить ряд", tag: "road", in: "5h" });
    await later(x, HOUR);
    const heard = since(x);
    await x.does(H, { do: "edit", ticket: id, tag: "project", line: "это о всём проекте" });
    await later(x, HOUR);
    expect([L, R].map((who) => heard(who).filter((t) => t.includes("переписала: цель — это о всём проекте")).length)).toEqual([1, 1]);
  });
});

describe("чужое поручение", () => {
  it("соседка поправила, отдала другой и сняла: делавшая слышит сразу, давшая — каждую правку и ответ, по разу", async () => {
    const x = await yard(), id = await x.does(B, { do: "task", to: A, title: "Посчитай прогоны" });
    await x.run();
    const heard = since(x);
    await x.does(H, { do: "edit", ticket: id, gist: "за неделю", line: "сутки мало" });
    await x.run();
    expect([heard(A), heard(B)]).toEqual([[expect.stringContaining("helper@laptop — переписала: суть — сутки мало")], [expect.stringContaining("helper@laptop — переписала: суть — сутки мало")]]);
    await x.does(H, { do: "task", ticket: id, to: R, title: "посчитай ты" });
    await x.run();
    expect([heard(A).length, heard(A).at(-1), heard(B).length, heard(B).at(-1)]).toEqual([2, expect.stringContaining("отдали другой: «посчитай ты»; эту не доделывай"), 2, expect.stringContaining("дала поручение заново: посчитай ты")]);
    await x.does(H, { do: "drop", ticket: id, line: "уже посчитали" });
    await x.run();
    expect([heard(R).at(-1), heard(B).length, heard(B).at(-1), heard(H)]).toEqual([expect.stringContaining("снято: уже посчитали"), 3, expect.stringContaining("helper@laptop — снято: уже посчитали"), []]);
  });
  it("ожидание себе сняла другая: ждавшая слышит один раз", async () => {
    const x = await yard(), id = await x.does(B, { do: "task", to: B, title: "жду сборку", in: "5h", or: "гляну" }), heard = since(x);
    await x.does(H, { do: "drop", ticket: id, line: "сборку отменили" });
    await x.run();
    expect(heard(B)).toEqual([expect.stringContaining("helper@laptop — снято: сборку отменили")]);
  });
});

it("сто правок подряд — ведущей не больше двух писем, и в них каждое дело; держателю — сразу; свои правки ей не пересказывают", async () => {
  const x = await yard(), ids: string[] = [];
  for (let i = 0; i < 100; i++) ids.push(await x.does(L, { do: "case", title: `Дело ${i}`, tag: "road", in: "9h" }));
  await x.does(L, { do: "drop", ticket: ids.pop()!, line: "лишнее" });
  await later(x, HOUR);
  const heard = since(x);
  for (const ticket of ids) { await x.does(H, { do: "drop", ticket, line: "перебор" }); await x.run(); }
  await later(x, 31 * MIN);
  await later(x, HOUR);
  const all = heard(L);
  expect([all.length <= 2, ids.filter((id) => !all.some((t) => new RegExp(`${id}\\b`).test(t))), all.join().includes("лишнее"), await x.db().all("SELECT id FROM says")]).toEqual([true, [], false, []]);
}, 60_000);
