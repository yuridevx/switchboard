// Эталоны «Мастерской»: чего ждёт тикет и какой факт его закрывает — запрос на слияние, проверка, число книги, другой тикет, слитый дубль.
import { describe, expect, it, vi } from "vitest";
import { fail, ok, utcWord, type WsBoard, type WsTicket } from "@sb/protocol";
import { post as event } from "./workshop/contract.ts";
import { act, apply, as, DEF, github, hook, MIN, nudges, NUMBERED, post, refused, sent, session, shop, ticket, wakes, WORKERS } from "../../test/coders.ts";
import { fire } from "../../test/stand.ts";
import { alike, movedAt, outside } from "../../test/workshop.ts";

describe("мастерская: чего ждёт тикет и чем закрывается", () => {
  // чьё: закреплённое дизайна мастерской — факт «сделано»: команда проверки вернула «да»; кусок сессии дизайна 11 дек.
  // (проект без запросов на слияние сводит код своим скриптом)
  it("тикет со ссылкой на проверку проекта: команда ответила «да» — «сделано» держателя принято, факт называет проверку; «нет» — no_fact с её выводом; проверки нет в определении — no_fact; открытый запрос в ссылках — команда не зовётся; человек закрывает как прежде", async () => {
    const { s } = await shop({ ...DEF, checks: { landed: { title: "код в стволе", at: "@laptop", run: "bash tools/landed.sh {id} {holder}", for: "60s", cwd: "~/bot" } } });
    expect((await apply(s)).ok).toBe(true);
    let code = 1, out = "не сведено: 2 коммита сверх origin/main\nabc1234 чиню дверь\n";
    const answer = s.state.answer;
    s.state.answer = (f) => (f.type === "shell.run" ? ok(f.id!, { state: code ? "failed" : "done", code, out }) : answer ? answer(f) : null);
    const runs = () => { const got = sent(s, "shell.run") as unknown as Record<string, unknown>[]; s.seen.delivered.length = 0; return got; };
    const close = (id: string) => act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done" });
    const held = async (links: string[]) => { const id = await post(s, "coder@laptop", "Дело: дверь арены", { links }); await act(s, "coder@laptop", { do: "take", ticket: id }); return id; };

    // «нет»: отказ несёт вывод команды; команда — определения, с номером тикета и позывным держателя
    const id = await held(["check:landed"]);
    runs();
    expect(await close(id)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("проверка «код в стволе» ответила «нет» — код 1: не сведено: 2 коммита сверх origin/main · abc1234 чиню дверь") });
    expect(runs()).toMatchObject([{ to: ".keeper@laptop", from: ".workshop", shell: "bash", script: `bash tools/landed.sh ${id} coder@laptop`, timeout: 60, cwd: "~/bot" }]);
    // чьё: договор команды — код 75 — «рано»: судить нечего; отказ тот же, слово — ответ проверки, а не «нет»
    [code, out] = [75, "12 минут из 30\n"];
    expect(await close(id)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("проверка «код в стволе» ответила «рано»: 12 минут из 30") });
    // «да»: закрыт, факт — проверка и первая строка её вывода
    [code, out] = [0, "сведено: origin/main содержит всё\n"];
    expect(await close(id)).toMatchObject({ ok: true, result: { state: "closed" } });
    expect((await ticket(s, id)).fact).toBe("проверка «код в стволе» прошла: сведено: origin/main содержит всё");
    // проверка — названное условие: слитый запрос и закрытые тикеты из ссылок без её «да» не закрывают
    code = 1;
    const both = await held(["check:landed", "team/site#21"]);
    runs();
    expect(await close(both)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("тикет ждёт team/site#21") });
    // открытый запрос — ожидание: команда не звалась; сама ссылка на проверку ожиданием не считается
    expect(runs()).toEqual([]);
    expect(await github(s, 21, true)).toBe(200);
    expect((await ticket(s, both)).lines.at(-1)!.text).toContain("тикет можно закрыть: сделано");
    expect(await close(both)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("проверка «код в стволе» ответила «нет»") });
    // чьё: находка совета о выкладке на прод 11 дек. — проверок в ссылках две: держит каждая, сверялась только первая
    const two = await held(["check:landed", "check:nope"]);
    code = 0;
    expect(await close(two)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("проверки nope в определении мастерской нет") });
    code = 1;
    // имени нет в определении — отказ словами, машину не спрашивают
    const none = await held(["check:nope"]);
    runs();
    expect(await close(none)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("проверки nope в определении мастерской нет: есть landed") });
    expect(runs()).toEqual([]);
    // человек закрывает как прежде: без команды
    expect(await s.ask("board.do", { do: "close", ticket: none, outcome: "done" })).toMatchObject({ ok: true });
    expect(runs()).toEqual([]);
    expect((await ticket(s, none)).fact).toBe("подтвердил человек ~yuri@example.com");
  });

  // чьё: решение сессии дизайна по находке совета (тикет pmx6r0757-830): открытая ссылка держит «сделано» — правило одно, «чего ждёт тикет»
  it("в ссылках запрос без исхода и закрытый «сделано» тикет: «сделано» держателя — no_fact называет запрос; запрос закрыт без слияния — принято по тикетам; слит — принято по запросу", async () => {
    const { s } = await shop();
    await apply(s);
    const close = (id: string) => act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done" });
    const held = async (pr: string) => {
      const b = await post(s, "coder@laptop", "Кусок: дверь арены");
      const a = await post(s, "coder@laptop", "Разбор находок арены", { links: [pr, b] });
      await act(s, "coder@laptop", { do: "take", ticket: a });
      await s.ask("board.do", { do: "close", ticket: b, outcome: "done" });
      return [a, b] as const;
    };
    const [a, b] = await held("team/site#7");
    expect(await close(a)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("тикет ждёт team/site#7:") });
    expect(await github(s, 7, false)).toBe(200);
    expect(await close(a)).toMatchObject({ ok: true, result: { state: "closed" } });
    expect((await ticket(s, a)).fact).toBe(`тикеты из ссылок закрыты: ${b} — сделано`);
    const [c] = await held("team/site#8");
    expect(refused(await close(c))).toBe("no_fact");
    expect(await github(s, 8, true)).toBe(200);
    expect((await ticket(s, c)).state).toBe("closed");
    expect((await ticket(s, c)).fact).toBe("запрос team/site#8 слит");
  });

  // чьё: замер 17–24 дек. — в 189 случаях из 236 между «тикет можно закрыть» и «сделано» держатель не делал ничего
  it("последний запрос тикета слит — он закрыт службой: держателя не будит ни событие, ни такт, строка приходит со следующей сводкой; ждавший его тикет слышит исход", async () => {
    const { s } = await shop(NUMBERED);
    await apply(s);
    const id = await post(s, "coder@laptop", "Свести ветку в ствол", { links: ["team/site#7", "team/site#8"] });
    await act(s, "coder@laptop", { do: "take", ticket: id });
    const deal = await post(s, "move-owner@laptop", "Дело ствола", { links: [id] });
    await act(s, "move-owner@laptop", { do: "take", ticket: deal });
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    await github(s, 7, true);
    expect((await ticket(s, id)).state).toBe("taken");
    wakes(s);
    await github(s, 8, true);
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done", fact: "запрос team/site#8 слит" });
    expect((await ticket(s, id)).lines.at(-1)).toMatchObject({ by: ".workshop", text: "закрыл: сделано — запрос team/site#8 слит (octocat)" });
    expect(wakes(s).map((x) => [x.to, x.lines.length])).toEqual([["move-owner@laptop", 1]]);
    await fire(s.env, s.fleet, outside(s), Date.now() + 2 * 30 * MIN + 1);
    // определение применили заново — строка к сведению не пропадает
    await apply(s);
    expect(wakes(s).filter((x) => x.to === "coder@laptop")).toEqual([]);
    await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "посмотри дверь" });
    expect(wakes(s).flatMap((x) => x.lines)).toContain(`— твой ${id} «Свести ветку в ствол» закрыт: сделано — запрос team/site#8 слит (octocat)`);
  });

  // чьё: совет о выкладке 24 дек. — за неделю после «можно закрыть» работа шла ещё у 53 тикетов из 315: срок ставят на дело после слияния
  it("последний запрос слит, а у тикета срок — открыт, держатель разбужен строкой; срок цел и приходит в свой час", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "coder@laptop", "Свести ветку в ствол", { links: ["team/site#7"] });
    await act(s, "coder@laptop", { do: "take", ticket: id, in: "8h", or: "проверить на живом" });
    wakes(s);
    await github(s, 7, true, "closed", `Закрывает: ${id}`);
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: "coder@laptop", term: { or: "проверить на живом" } });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— твой ${id} «Свести ветку в ствол»: .workshop — запрос team/site#7 слит (octocat) — тикет можно закрыть: сделано`] }]);
    await fire(s.env, s.fleet, outside(s), Date.now() + 9 * 60 * MIN);
    expect(wakes(s).flatMap((x) => x.lines)).toEqual([expect.stringContaining("срок пришёл: проверить на живом")]);
  });

  // чьё: тот же совет — ждать поставила сессия, а не мастерская: так же, как у срока тикета себе
  it("тикет себе со ссылкой: дождался — одна строка сразу, и у роли без будильника запросов, и на паузе; ждёт ещё — молча", async () => {
    const { s } = await shop();
    await apply(s);
    const other = await post(s, "coder@laptop", "Чужой кусок");
    const mine = async (links: string[]) => ((await act(s, "move-owner@laptop", { do: "post", to: "move-owner@laptop", title: "Жду", links })).result as { id: string }).id;
    const one = await mine(["team/site#7"]), two = await mine(["team/site#7", other]);
    expect((await s.ask("workshop.pause", { project: "site", on: true })).ok).toBe(true);
    wakes(s);
    await github(s, 7, true);
    expect(wakes(s)).toEqual([{ to: "move-owner@laptop", lines: [`— твой ${one} «Жду»: .workshop — запрос team/site#7 слит (octocat) — тикет можно закрыть: сделано`] }]);
    await s.ask("board.do", { do: "close", ticket: other, outcome: "done" });
    expect(wakes(s)).toMatchObject([{ to: "move-owner@laptop", lines: [expect.stringContaining(`твой ${two} «Жду»`)] }]);
    await s.ask("workshop.pause", { project: "site", on: false });
    expect(wakes(s).flatMap((x) => x.lines).filter((l) => l.includes(one))).toEqual([]);
  });

  // чьё: тот же кусок — «есть срок, проверка, число, второй запрос или это поручение — открыт, как сейчас»
  it("запрос слит, а у тикета проверка, число, другое ожидание, он поручение или вопрос человеку — открыт, и строка об этом в нём", async () => {
    const { s } = await shop({ ...NUMBERED, checks: { landed: { title: "код в стволе", at: "@laptop", run: "true", for: "60s" } } });
    expect((await apply(s)).ok).toBe(true);
    const other = await post(s, "move-owner@laptop", "Другой кусок"), number = `number:${Object.keys(NUMBERED.numbers)[0]}`;
    const held = async (links: string[]) => {
      const id = await post(s, "coder@laptop", "Свести ветку в ствол", { links: ["team/site#7", ...links] });
      expect(await act(s, "coder@laptop", { do: "take", ticket: id })).toMatchObject({ ok: true });
      return id;
    };
    const ids = [
      await held(["check:landed"]), await held([number]), await held([other]),
      await post(s, "move-owner@laptop", "Проверь правку двери", { ready: "дверь открыта", to: "coder@laptop", links: ["team/site#7"] }),
      await post(s, "coder@laptop", "Выложить запрос?", { board: "human", links: ["team/site#7"], in: "2h", or: "не выкладываю" }),
    ];
    await github(s, 7, true);
    for (const id of ids) {
      const t = await ticket(s, id);
      expect([t.title, t.state]).toEqual([t.title, id === ids.at(-1) ? "free" : "taken"]);
      expect(t.lines.at(-1)!.text).toMatch(/^запрос team\/site#7 слит \(octocat\) — /);
    }
  });

  // чьё: слово хозяйки уборки доски 24 дек. — «только эта строка: явное лучше угаданного»; при поездах тикет не знает номера запроса, пока поезд не собран
  it("описание слитого запроса называет тикеты строкой «Закрывает:» — они закрыты и без ссылки на него, взятый и свободный; ждущий другого получил ссылку и открыт; номер в прочем тексте — не в счёт", async () => {
    const { s } = await shop();
    await apply(s);
    const make = (title: string, links: string[] = []) => post(s, "coder@laptop", title, { links });
    const held = await make("Свести ветку в ствол"), free = await make("Порог панели"), waits = await make("Дело ствола", ["team/site#8"]), told = await make("Другое дело");
    await act(s, "coder@laptop", { do: "take", ticket: held });
    expect(await github(s, 7, true, "closed", `Поезд 7. После ${told}.\r\n\r\nЗакрывает: ${held}, ${free}, ${waits}, site-w999, other-w1\r\n\r\n| ветка | ${told} |`)).toBe(200);
    for (const id of [held, free]) expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done", fact: "запрос team/site#7 слит", links: ["team/site#7"] });
    expect(await ticket(s, waits)).toMatchObject({ state: "free", links: ["team/site#8", "team/site#7"] });
    expect((await ticket(s, waits)).lines.at(-1)!.text).toMatch(/тикет ещё ждёт team\/site#8$/);
    expect(await ticket(s, told)).toMatchObject({ state: "free", links: [] });
    expect((await ticket(s, told)).lines).toEqual([]);
  });

  // чьё: замечание совета о выкладке 11 дек. — слитый запрос не закрывает тикет раньше остальных его ожиданий
  it("запрос слит, а тикет ещё ждёт: второго запроса без исхода или открытого тикета из ссылок — «сделано» держателя no_fact называет ожидание; дождался — принято по слитому запросу", async () => {
    const { s } = await shop(NUMBERED);
    await apply(s);
    const close = (id: string) => act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done" });
    const held = async (links: string[]) => {
      const id = await post(s, "coder@laptop", "Разбор находок арены", { links });
      await act(s, "coder@laptop", { do: "take", ticket: id });
      return id;
    };
    // два запроса: первый слит, второй без исхода
    const two = await held(["team/site#7", "team/site#8"]);
    await github(s, 7, true);
    expect(await close(two)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("тикет ждёт team/site#8:") });
    expect((await ticket(s, two)).state).toBe("taken");
    await github(s, 8, false);
    expect(refused(await close(two))).toBe("ok");
    expect((await ticket(s, two)).fact).toBe("запрос team/site#7 слит");
    // запрос слит, тикет из ссылок открыт
    const piece = await post(s, "coder@laptop", "Кусок: дверь арены");
    const mixed = await held(["team/site#9", piece]);
    await github(s, 9, true);
    expect(await close(mixed)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining(`тикет ждёт ${piece}:`) });
    await s.ask("board.do", { do: "close", ticket: piece, outcome: "done" });
    expect(refused(await close(mixed))).toBe("ok");
    expect((await ticket(s, mixed)).fact).toBe("запрос team/site#9 слит");
    // запрос слит, тикет несёт число книги: закрывает книга, когда число в цели
    const number = await held(["team/site#10", "number:deaths"]);
    await github(s, 10, true);
    expect(await close(number)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("тикет числа number:deaths закрывает книга метрик") });
    expect((await ticket(s, number)).state).toBe("taken");
  });

  it("строка истории close с исходом «сделано» несёт fact и путь полем way: слитый запрос, закрытые тикеты из ссылок, человек", async () => {
    const { s } = await shop();
    await apply(s);
    const close = (by: string, id: string) => act(s, by, { do: "close", ticket: id, outcome: "done" });
    const pr = await post(s, "coder@laptop", "Бот стоит у двери арены", { links: ["team/site#12"] });
    await act(s, "coder@laptop", { do: "take", ticket: pr });
    await github(s, 12, true);
    const human = await post(s, "coder@laptop", "Пёс не падает");
    const refs = await post(s, "coder@laptop", "Разбор находок арены", { links: [human] });
    await act(s, "coder@laptop", { do: "take", ticket: refs });
    await close("coder@laptop", pr);
    await s.ask("board.do", { do: "close", ticket: human, outcome: "done" });
    await close("coder@laptop", refs);
    const closes = s.seen.net.filter((n) => String(n.init?.body ?? "").includes('"file":"workshop"')).map((n) => JSON.parse(String(n.init!.body)) as { kind: string; data: string })
      .filter((l) => l.kind === "close").map((l) => JSON.parse(l.data) as { ticket: string; outcome: string; fact?: string; way?: string }).map((l) => [l.ticket, l.outcome, l.fact, l.way]);
    expect(closes).toEqual([
      [pr, "done", "запрос team/site#12 слит", "pr"],
      [human, "done", "подтвердил человек ~yuri@example.com", "human"],
      [refs, "done", `тикеты из ссылок закрыты: ${human} — сделано`, "tickets"],
    ]);
  });

  // чьё: слово владельца 12 дек. («да делай и в прод», дизайн «сдача и закрытие сессии», секция «Дизайн — дело с пунктами») — эталон 5
  it("эталон 5 · дело с пятью кусками: чтение дела отвечает счётом — 2 сделано, 1 ждёт, 1 в работе, 1 можно брать с отметкой круга; «да» меры дело при открытых кусках не закрывает", async () => {
    const check = (name: string) => ({ title: name, at: "@laptop", run: `node tools/${name}.mjs {id}`, for: "60s", every: "10m" });
    const { s } = await shop({ ...DEF, checks: { held: check("held"), after: check("after") } });
    expect((await apply(s)).ok).toBe(true);
    // ответ проверки — по номеру тикета в её команде: 0 — «да», 75 — «рано», 1 — «нет»
    const codes = new Map<string, number>();
    const answer = s.state.answer;
    s.state.answer = (f) => {
      if (f.type !== "shell.run") return answer ? answer(f) : null;
      const code = [...codes].find(([id]) => JSON.stringify(f).includes(id))?.[1] ?? 0;
      return ok(f.id!, { state: code ? "failed" : "done", code, out: "" });
    };
    const [a, b] = [await post(s, "coder@laptop", "Кусок первый"), await post(s, "coder@laptop", "Кусок второй")];
    const waits = await post(s, "coder@laptop", "Кусок ждёт проверку", { links: ["check:held"] });
    const taken = await post(s, "coder@laptop", "Кусок взят");
    const again = await post(s, "coder@laptop", "Кусок на круге", { links: ["check:held"] });
    const job = await post(s, "coder@laptop", "Дело дизайна", { links: [a, b, waits, taken, again, "check:after"] });
    for (const id of [a, b]) expect(await s.ask("board.do", { do: "close", ticket: id, outcome: "done" })).toMatchObject({ ok: true });
    expect(await act(s, "coder@laptop", { do: "take", ticket: taken })).toMatchObject({ ok: true });
    // два прохода проверок: кусок «ждёт» оба раза слышит «рано»; кусок «на круге» — «рано», потом «нет»; мера дела оба раза — «да»
    const t0 = Date.now();
    codes.set(waits, 75).set(again, 75);
    await fire(s.env, s.fleet, outside(s), t0 + 10 * MIN + 1);
    codes.set(again, 1);
    await fire(s.env, s.fleet, outside(s), t0 + 20 * MIN + 1);
    const got = await ticket(s, job);
    expect(got.pieces).toEqual({ done: 2, wait: 1, work: 1, ready: 1, round: [again] });
    expect(got.state).toBe("free");
    // список доски несёт тот же счёт, что сам тикет
    const row = async (id: string) => ((await s.ask("board.get", { project: "site" })).result as { boards: WsBoard[] }).boards.flatMap((b) => b.tickets).find((t) => t.id === id)!;
    expect(await row(job)).toMatchObject({ pieces: got.pieces });
    // тикет без ссылок на тикеты счёта не несёт
    expect((await row(again)).pieces).toBeUndefined();
  });

  // чьё: page/d-shop, «Договор» → «Чтение досок»: час называет и проверка
  it("проверка назвала час: странице он идёт сроком, из слов уходит; сессиям ответ прежний; до этого часа тикет не «стоит»", async () => {
    const { s } = await shop({ ...DEF, checks: { after: { title: "неделя прошла", at: "@laptop", run: "node tools/after.mjs {id}", for: "60s", every: "10m" } } });
    await apply(s);
    const t0 = Date.now(), at = Math.ceil((t0 + 6 * 60 * MIN) / MIN) * MIN, said = `до ${utcWord(at)}: прошло 4 ч из 10`, answer = s.state.answer;
    s.state.answer = (f) => (f.type === "shell.run" ? ok(f.id!, { state: "failed", code: 75, out: said }) : answer(f));
    const id = await post(s, "coder@laptop", "Меряем неделю", { links: ["check:after"] });
    await act(s, "coder@laptop", { do: "take", ticket: id });
    await fire(s.env, s.fleet, outside(s), t0 + 10 * MIN + 1);
    const one = async (more = {}) => ((await s.ask("board.get", { ticket: id, ...more })).result as { ticket: WsTicket }).ticket;
    const page = await one({ full: true }), plain = await one();
    expect([page.waits, page.due]).toEqual([["check:after — рано: прошло 4 ч из 10"], at]);
    expect([plain.waits, plain.due]).toEqual([[`check:after — рано: ${said}`], undefined]);
    // два дня без движения: до названного часа не стоит, после — стоит
    nudges(s);
    await movedAt(s, id, t0 - 48 * 60 * MIN);
    await fire(s.env, s.fleet, outside(s), t0 + 3 * 60 * MIN);
    expect(nudges(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), at + 3 * 60 * MIN);
    expect(nudges(s).flatMap((x) => x.lines).join()).toContain(id);
  });

  // чьё: слово владельца 12 дек. — «Система спрашивает её по расписанию: „рано“ — молчит, „да“ — закрывает фактом. „Нет“ после „рано“ —
  // круг в том же тикете и одна побудка держателю»
  it("проверка с расписанием: «рано» — ни строки, ни побудки, тикет ждёт её; «нет» после «рано» — круг и одна побудка; «нет» за «нет» — молча; «да» закрывает с фактом проверки", async () => {
    const { s } = await shop({ ...DEF, checks: { held: { title: "беда держит", at: "@laptop", run: "node tools/held.mjs {id} {holder}", for: "60s", every: "10m" } } });
    expect((await apply(s)).ok).toBe(true);
    const CH = "https://ch.fleet:8443/";
    s.env.CH_URL = CH;
    let code = 75, out = "12 минут из 30\n";
    const answer = s.state.answer;
    s.state.answer = (f) => (f.type === "shell.run" ? ok(f.id!, { state: code ? "failed" : "done", code, out }) : answer ? answer(f) : null);
    const id = await post(s, "coder@laptop", "Смертей у босса много", { links: ["check:held"] });
    await act(s, "coder@laptop", { do: "take", ticket: id });
    const texts = async () => (await ticket(s, id)).lines.map((l) => l.text);
    const before = await texts(), t0 = Date.now();
    wakes(s);
    let n = 0;
    const pass = async (c: number, o: string) => { [code, out] = [c, o]; const was = sent(s, "shell.run").length; await fire(s.env, s.fleet, outside(s), t0 + ++n * 10 * MIN + 1); return sent(s, "shell.run").length - was; };
    // не спрошена — уже ждёт; рано → рано: тишина, ответ виден в ожиданиях тикета
    expect((await ticket(s, id)).waits).toEqual(["check:held"]);
    expect(await pass(75, "12 минут из 30\n")).toBe(1);
    expect(await pass(75, "22 минуты из 30\n")).toBe(1);
    expect([await texts(), wakes(s)]).toEqual([before, []]);
    expect((await ticket(s, id)).waits).toEqual(["check:held — рано: 22 минуты из 30"]);
    // круг тикета виден в чтении досок — в строке доски и у самого тикета; кругов не было — поля нет
    const onBoard = async () => ((await s.ask("board.get", { project: "site" })).result as { boards: { tickets: { id: string; round?: number }[] }[] }).boards.flatMap((b) => b.tickets).find((x) => x.id === id)!.round;
    expect([(await ticket(s, id)).round, await onBoard()]).toEqual([undefined, undefined]);
    // рано → нет: круг 1, одна побудка держателю; нет → нет: молча
    await pass(1, "0,95 → 0,90\n");
    expect((await texts()).slice(before.length)).toEqual(["круг 1 не держит: 0,95 → 0,90"]);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining("круг 1 не держит: 0,95 → 0,90")] }]);
    expect((await ticket(s, id)).waits).toBeUndefined();
    expect([(await ticket(s, id)).round, await onBoard()]).toEqual([1, 1]);
    await pass(1, "0,95 → 0,91\n");
    expect([(await texts()).length, wakes(s)]).toEqual([before.length + 1, []]);
    // рано → нет второй раз: круг 2
    await pass(75, "3 минуты из 30\n");
    await pass(1, "0,95 → 0,93\n");
    expect((await texts()).at(-1)).toBe("круг 2 не держит: 0,95 → 0,93");
    expect([(await ticket(s, id)).round, await onBoard()]).toEqual([2, 2]);
    // круг — событие истории флота: по нему готовая мера считает правки, которые «не держат»
    const rounds = s.seen.net.filter((n) => n.url.startsWith(CH) && String(n.init?.body ?? "").includes('"kind":"round"')).map((n) => JSON.parse(String(n.init!.body)) as { msg: string; data: string });
    expect(rounds.map((r) => [r.msg, JSON.parse(r.data)])).toEqual([1, 2].map((round) => ["ticket", expect.objectContaining({ ticket: id, project: "site", check: "held", round, state: "taken" })]));
    wakes(s);
    // рано → да: закрыт «сделано», факт — проверка и первая строка её вывода; закрытый тикет больше не спрашивают
    await pass(75, "5 минут из 30\n");
    await pass(0, "0,95 → 0,40\n");
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done", fact: "проверка «беда держит» прошла: 0,95 → 0,40" });
    // закрытие проходом называет проверку в истории флота: по этому полю мера «правки держат» отличает его от «сделано» держателя
    const closes = s.seen.net.filter((n) => n.url.startsWith(CH) && String(n.init?.body ?? "").includes('"kind":"close"')).map((n) => JSON.parse((JSON.parse(String(n.init!.body)) as { data: string }).data) as Record<string, unknown>);
    expect(closes).toEqual([expect.objectContaining({ ticket: id, outcome: "done", check: "held" })]);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining(`${id} «Смертей у босса много» закрыт: сделано — проверка «беда держит» прошла`)] }]);
    expect(await pass(0, "")).toBe(0);
  });

  // чьё: находка совета о выкладке на прод 12 дек. — круг писался и будил прежнего держателя, хотя тикет сменился, пока шла команда
  it("тикет отдан, пока шла команда проверки, — строки круга и побудки нет, счёт кругов прежний; следующий проход пишет круг 1", async () => {
    const { s } = await shop({ ...DEF, checks: { held: { title: "беда держит", at: "@laptop", run: "node tools/held.mjs {id}", for: "60s", every: "10m" } } });
    expect((await apply(s)).ok).toBe(true);
    let code = 75, given = false;
    const answer = s.state.answer;
    const id = await post(s, "coder@laptop", "Смертей у босса много", { links: ["check:held"] });
    await act(s, "coder@laptop", { do: "take", ticket: id });
    s.state.answer = (f) => (f.type === "shell.run" ? ok(f.id!, { state: code ? "failed" : "done", code, out: "0,95 → 0,90\n" }) : answer ? answer(f) : null);
    const t0 = Date.now();
    await fire(s.env, s.fleet, outside(s), t0 + 10 * MIN + 1);
    // «нет» после «рано», но за время команды держатель отдал тикет
    code = 1;
    const rest = s.state.answer;
    s.state.answer = (f) => {
      if (f.type !== "shell.run" || given) return rest(f);
      given = true;
      return act(s, "coder@laptop", { do: "give", ticket: id, line: "жду боёв" }).then(() => rest(f)) as never;
    };
    wakes(s);
    await fire(s.env, s.fleet, outside(s), t0 + 20 * MIN + 1);
    const texts = async () => (await ticket(s, id)).lines.map((l) => l.text);
    expect((await texts()).filter((x) => x.startsWith("круг"))).toEqual([]);
    expect(wakes(s)).toEqual([]);
    expect(await ticket(s, id)).toMatchObject({ state: "free", waits: ["check:held — рано: 0,95 → 0,90"] });
    await fire(s.env, s.fleet, outside(s), t0 + 30 * MIN + 1);
    expect((await texts()).at(-1)).toBe("круг 1 не держит: 0,95 → 0,90");
  });

  // чьё: слово владельца 12 дек. — «прочие открытые ожидания тикета закрытие держат»; проверка без расписания — только в момент «сделано»
  it("проверка с расписанием ответила «да», а тикет ждёт запрос на слияние — открыт; запрос слит — закрыт сразу; проверку без расписания проход не зовёт", async () => {
    const { s } = await shop({ ...DEF, checks: { held: { title: "беда держит", at: "@laptop", run: "node tools/held.mjs {id}", for: "60s", every: "10m" }, landed: { title: "код в стволе", at: "@laptop", run: "bash tools/landed.sh {id}", for: "60s" } } });
    expect((await apply(s)).ok).toBe(true);
    const answer = s.state.answer;
    s.state.answer = (f) => (f.type === "shell.run" ? ok(f.id!, { state: "done", code: 0, out: "держит\n" }) : answer ? answer(f) : null);
    const id = await post(s, "coder@laptop", "Смертей у босса много", { links: ["check:held", "team/site#51"] });
    await post(s, "coder@laptop", "Свести ветку", { links: ["check:landed"] });
    const t0 = Date.now();
    s.seen.delivered.length = 0;
    await fire(s.env, s.fleet, outside(s), t0 + 10 * MIN + 1);
    expect((sent(s, "shell.run") as unknown as { script: string }[]).map((f) => f.script)).toEqual([`node tools/held.mjs ${id}`]);
    expect(await ticket(s, id)).toMatchObject({ state: "free", waits: ["team/site#51"] });
    expect(await github(s, 51, true)).toBe(200);
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done", fact: "запрос team/site#51 слит" });
  });

  // чьё: слово владельца 12 дек. — «Ссылка, замыкающая кольцо ожиданий, — отказ с путём; правило „встречные ссылки друг друга не ждут“ уходит»
  it("ссылка, замыкающая кольцо ожиданий, — отказ с путём и двумя выходами: встречная, на себя, кольцо из трёх, слиянием; родитель ждёт кусок, пока тот открыт", async () => {
    const { s } = await shop();
    await apply(s);
    const add = (ticket: string, more: Record<string, unknown>) => act(s, "coder@laptop", { do: "add", ticket, ...more });
    const parent = await post(s, "coder@laptop", "Сверка: код отстал от секций");
    const piece = await post(s, "coder@laptop", "Кусок сверки", { links: [parent, "team/site#41"] });
    // кусок заведён раньше со ссылкой на родителя: отказ получает запись родителя и называет, как снять встречную ссылку
    const no = await add(parent, { links: [piece] });
    expect(no).toMatchObject({ ok: false, error: "bad_input" });
    for (const word of [`ссылка ${piece} замыкает кольцо ожиданий: ${parent} → ${piece} → ${parent}`, "часть для машин (machine)", `ticket "${piece}", unlink ["${parent}"]`]) expect(no.why).toContain(word);
    expect(await add(parent, { links: [parent] })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining(`${parent} → ${parent}`) });
    expect((await ticket(s, parent)).links).toEqual([]);
    // встречная ссылка снята с куска — родитель ждёт кусок: слитый запрос куска закрывает кусок, закрытый кусок — родителя
    expect((await add(piece, { unlink: [parent] })).ok).toBe(true);
    expect((await add(parent, { links: [piece] })).ok).toBe(true);
    await act(s, "coder@laptop", { do: "take", ticket: parent });
    await act(s, "coder@laptop", { do: "take", ticket: piece });
    expect(await act(s, "coder@laptop", { do: "close", ticket: parent, outcome: "done" })).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining(`тикет ждёт ${piece}:`) });
    // кольцо из трёх и кольцо слиянием: ссылки дубля переезжают в основной тикет
    const third = await post(s, "coder@laptop", "Третье дело", { links: [parent] }), dup = await post(s, "coder@laptop", "Дубль куска", { links: [third] });
    expect(await add(piece, { links: [third] })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining(`${piece} → ${third} → ${parent} → ${piece}`) });
    expect(await act(s, "coder@laptop", { do: "merge", ticket: dup, into: piece, line: "тот же кусок" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining(`${piece} → ${third} → ${parent} → ${piece}`) });
    expect(await github(s, 41, true)).toBe(200);
    expect((await ticket(s, piece)).state).toBe("closed");
    expect(await act(s, "coder@laptop", { do: "close", ticket: parent, outcome: "done" })).toMatchObject({ ok: true, result: { state: "closed" } });
  });

  // чьё: слово владельца 12 дек. — «Доска показывает … у каждого открытого тикета — чего он ждёт. Стопка считается при чтении, по ссылкам»
  it("чтение доски называет, чего ждёт открытый тикет, — у свободного и у взятого; у тикета без открытых ссылок поля нет", async () => {
    const { s } = await shop();
    await apply(s);
    const plain = await post(s, "coder@laptop", "Найти причину");
    const free = await post(s, "coder@laptop", "Свести ветку в ствол", { links: [plain, "team/site#41", "team/site#42"] });
    const held = await post(s, "coder@laptop", "Починить дверь", { links: ["team/site#12"] });
    await act(s, "coder@laptop", { do: "take", ticket: held });
    const rows = async () => ((await s.ask("board.get", { project: "site" })).result as { boards: { tickets: { id: string; state: string; waits?: string[] }[] }[] }).boards.flatMap((b) => b.tickets).map((t) => [t.id, t.state, t.waits]);
    expect(await rows()).toEqual([[plain, "free", undefined], [free, "free", [plain, "team/site#41", "team/site#42"]], [held, "taken", ["team/site#12"]]]);
    // ожидание кончилось — при следующем чтении его нет: слитый запрос, закрытый тикет
    expect(await github(s, 41, true)).toBe(200);
    await act(s, "coder@laptop", { do: "close", ticket: plain, outcome: "dropped", line: "не нужно" });
    expect(await rows()).toEqual([[free, "free", ["team/site#42"]], [held, "taken", ["team/site#12"]]]);
  });

  // чьё: находка 11 дек. (ретро фермы) — в ссылки принимался номер несуществующего тикета и запроса; ссылку-справку, ставшую ожиданием, было не снять
  it("ссылки проверяются при записи: тикета или запроса нет — отказ словом; снятая ссылка больше не держит", async () => {
    const { s } = await shop();
    await apply(s);
    const a = await post(s, "coder@laptop", "Свести ветку в ствол"), b = await post(s, "coder@laptop", "Найти причину");
    const add = (ticket: string, more: Record<string, unknown>) => act(s, "coder@laptop", { do: "add", ticket, ...more });
    expect(await add(a, { links: ["site-w999"] })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("тикета site-w999 нет") });
    expect(await add(a, { links: ["team/site#404"] })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("нет PR #404") });
    expect(await act(s, "coder@laptop", { do: "post", board: "problems", title: "Ещё дело", links: ["site-w999"] })).toMatchObject({ ok: false, error: "bad_input" });
    expect((await add(a, { links: [b, "team/site#12"] })).ok).toBe(true);
    // ссылка-справка стала ожиданием: её снимают, тикет больше её не ждёт
    await act(s, "coder@laptop", { do: "take", ticket: a });
    const waits = async () => ((await s.ask("panel.get", { project: "site" })).result as { workers: { callsign?: string; tickets: { id: string; waits: string[] }[] }[] }).workers.find((x) => x.callsign === "coder@laptop")!.tickets.map((x) => [x.id, x.waits]);
    expect(await waits()).toEqual([[a, [b, "team/site#12"]]]);
    expect((await add(a, { unlink: [b] })).ok).toBe(true);
    expect(await waits()).toEqual([[a, ["team/site#12"]]]);
    expect(await ticket(s, a)).toMatchObject({ links: ["team/site#12"], lines: expect.arrayContaining([expect.objectContaining({ sys: true, text: `снял ссылки: ${b}` })]) });
  });

  // чьё: стоп члена совета о выкладке на прод 11 дек. — отклонённая правка оставляла ссылку, а её факт удаляла: тикет снова ждал пришедшее событие
  it("снятие ссылки отклонено — тикет сменился, пока шла правка: ссылка на месте, и её факт тоже — пришедшее событие тикет не ждёт", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "coder@laptop", "Свести ветку в ствол", { links: ["team/site#31", "team/site#99"] });
    await act(s, "coder@laptop", { do: "take", ticket: id });
    expect(await github(s, 31, true)).toBe(200);
    // пока правка сверяет новую ссылку у GitHub, тикет меняет другая правка
    const rest = s.state.net;
    let raced = false;
    s.state.net = async (url, init) => {
      if (!raced && new URL(url).pathname === "/repos/team/site/pulls/12") {
        raced = true;
        expect((await act(s, "coder@laptop", { do: "add", ticket: id, line: "ещё строка" })).ok).toBe(true);
      }
      return rest(url, init);
    };
    expect(await act(s, "coder@laptop", { do: "add", ticket: id, unlink: ["team/site#31"], links: ["team/site#12"] })).toMatchObject({ ok: false, error: "changed" });
    expect(raced).toBe(true);
    expect((await ticket(s, id)).links).toEqual(["team/site#31", "team/site#99"]);
    await github(s, 99, false);
    s.seen.net.length = 0;
    expect(await act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done" })).toMatchObject({ ok: true });
    // факт слияния остался у тикета: GitHub о запросе заново не спрашивали
    expect(s.seen.net.filter((n) => n.url.includes("/pulls/31"))).toEqual([]);
  });

  // чьё: находка совета о выкладке на прод 11 дек. — слияние дописывало ссылки в основной тикет мимо проверки; число вне определения считалось
  it("ссылки слияния проходят проверку записи: негодная — отказ, дубль открыт; ссылка дубля на основной в него не ложится; число не из определения событию запроса не число", async () => {
    const { s } = await shop();
    await apply(s);
    const main = await post(s, "coder@laptop", "Свести ветку в ствол", { links: ["team/site#12", "number:nope"] }), dup = await post(s, "coder@laptop", "Ветка не в стволе", { links: [main] });
    const merge = (links: string[]) => act(s, "coder@laptop", { do: "merge", ticket: dup, into: main, line: "тот же случай", links });
    expect(await merge(["site-w999"])).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("тикета site-w999 нет") });
    expect(await merge([main])).toMatchObject({ ok: false, error: "bad_input" });
    expect((await ticket(s, dup)).state).toBe("free");
    expect((await merge([])).ok).toBe(true);
    expect((await ticket(s, main)).links).toEqual(["team/site#12", "number:nope"]);
    // числа nope в определении нет: слитый запрос закрывает, а не ждёт книгу
    expect(await github(s, 12, true)).toBe(200);
    expect((await ticket(s, main)).state).toBe("closed");
  });

  // чьё: находка совета о выкладке на прод 11 дек. — строка слияния ложится в основной тикет, а побудка смотрела на закрытый дубль
  it("дубль слит во взятый тикет другим: держатель основного получает побудку со строкой слияния", async () => {
    const { s } = await shop();
    await apply(s);
    const main = await post(s, "coder@laptop", "Бот стоит у двери арены"), dup = await post(s, "move-owner@laptop", "Бот застрял у двери");
    await act(s, "coder@laptop", { do: "take", ticket: main, links: ["team/site#12"] });
    wakes(s);
    expect((await act(s, "move-owner@laptop", { do: "merge", ticket: dup, into: main, line: "тот же случай, ещё 3 раза за ночь" })).ok).toBe(true);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining(`твой ${main} «Бот стоит у двери арены»: move-owner@laptop — слит ${dup} «Бот застрял у двери» — тот же случай, ещё 3 раза за ночь`)] }]);
  });

  // чьё: находка 11 дек. — ферма переносит на доски 126 тикетов; у базы предел связанных параметров на запрос — сто
  it("сто один взятый тикет: панель отвечает и называет, чего ждёт каждый; проход называет держателю не больше двадцати за раз", async () => {
    const { s } = await shop();
    await apply(s);
    const t0 = Date.now();
    const ids: string[] = [];
    for (const links of [[], ["team/site#12"]]) {
      const id = await post(s, "move-owner@laptop", `Дело ${ids.length}`);
      expect((await act(s, "coder@laptop", { do: "take", ticket: id, links })).ok).toBe(true);
      ids.push(id);
    }
    ids.push(...(await alike(s, ids[1]!, Array.from({ length: 99 }, (_, i) => `Дело ${i + 2}`))));
    const held = ((await s.ask("panel.get", { project: "site" })).result as { workers: { callsign?: string; tickets: { id: string; waits: string[] }[] }[] }).workers.find((x) => x.callsign === "coder@laptop")!.tickets;
    expect(held.map((x) => x.id).sort()).toEqual([...ids].sort());
    expect(held.filter((x) => x.waits.length).length).toBe(100);
    wakes(s);
    await fire(s.env, s.fleet, outside(s), t0 + 3 * 30 * MIN + 1);
    expect(nudges(s).filter((w) => w.to === "coder@laptop").flatMap((w) => w.lines).map((l) => l.includes("держишь"))).toEqual(Array.from({ length: 20 }, () => true));
  });

  // чьё: стоп члена совета о выкладке на прод 11 дек. — слияние дубля переносило ссылки без их фактов: основной тикет ждал событие, которого второй раз не будет
  it("слияние дубля переносит факты его ссылок: основной тикет не ждёт запроса, который у дубля уже слит", async () => {
    const { s } = await shop();
    await apply(s);
    const main = await post(s, "coder@laptop", "Свести ветку в ствол"), dup = await post(s, "coder@laptop", "Ветка не в стволе");
    await act(s, "coder@laptop", { do: "take", ticket: main });
    // запрос слит раньше, чем лёг ссылкой: исход назвал GitHub
    const { net } = s.state;
    s.state.net = (url, init) => (new URL(url).pathname === "/repos/team/site/pulls/31" ? Response.json({ merged: true, merged_at: new Date().toISOString() }) : net(url, init));
    await act(s, "coder@laptop", { do: "take", ticket: dup, links: ["team/site#31"] });
    const waits = async () => ((await s.ask("panel.get", { project: "site" })).result as { workers: { callsign?: string; tickets: { id: string; waits: string[] }[] }[] }).workers.find((x) => x.callsign === "coder@laptop")!.tickets.map((x) => [x.id, x.waits]);
    expect(await waits()).toEqual([[main, []], [dup, []]]);
    await act(s, "coder@laptop", { do: "merge", ticket: dup, into: main, line: "тот же случай" });
    expect((await ticket(s, main)).links).toEqual(["team/site#31"]);
    // основной тикет получил ссылку вместе с фактом: запроса не ждёт; GitHub о запросе не спрашивают
    expect(await waits()).toEqual([[main, []]]);
    s.seen.net.length = 0;
    expect(await act(s, "coder@laptop", { do: "close", ticket: main, outcome: "done" })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect((await ticket(s, main)).fact).toBe("запрос team/site#31 слит");
    expect(s.seen.net.filter((n) => n.url.includes("/pulls/"))).toEqual([]);
  });
});

describe("ожидания тикета: кольцо через повтор, число книги, сбой между «рано» и «нет»", () => {
  // чьё: закреплённая секция «Три стопки: видно, чего ждёт каждый тикет» — «Ссылка, замыкающая кольцо ожиданий, — отказ с путём»
  it.each(["сессия", "адрес с секретом", "соседняя служба"])("эталон 6 · повтор по ключу — не движение тикета: час правки прежний; его ссылка, замыкающая кольцо, не легла — о ней строка журнала с путём; счёт вырос, годная легла: %s", async (who) => {
    const { s } = await shop();
    await apply(s);
    const url = ((await s.ask("hook.url", { project: "site", name: "ci" })).result as { url: string }).url;
    const trouble = await post(s, "move-owner@laptop", "Сервер арены падает ночью", { key: "nightly" }), other = await post(s, "move-owner@laptop", "Журнал сервера");
    const piece = await post(s, "move-owner@laptop", "Кусок: порог памяти", { links: [trouble] });
    await movedAt(s, trouble, 1_000);
    const again = { key: "nightly", links: [piece, other] }, logged: Record<string, unknown>[] = [], w = outside(s);
    const spy = vi.spyOn(console, "warn").mockImplementation((x: unknown) => void logged.push(JSON.parse(String(x)) as Record<string, unknown>));
    w.log = { ...w.log, warn: (msg: string, fields?: object) => void logged.push({ msg, ...fields }) };
    if (who === "сессия") expect(await act(s, "coder@laptop", { do: "post", board: "problems", title: "Сервер арены падает ночью", ...again })).toMatchObject({ ok: true, result: { id: trouble, count: 2 } });
    else if (who === "адрес с секретом") expect((await hook(s, url, { ...again, text: "Сервер арены падает ночью" })).status).toBe(202);
    else expect(await event(s.env, w, s.fleet, "site", "nightly", { board: "problems", title: "Сервер арены падает ночью", links: again.links, by: ".book" })).toEqual({ id: trouble, count: 2 });
    expect(await ticket(s, trouble)).toMatchObject({ count: 2, moved: 1_000, links: [other], waits: [other] });
    spy.mockRestore();
    expect(logged.filter((l) => String(l.msg).includes("не легла"))).toMatchObject([{ key: "nightly", link: piece, ring: `${trouble} → ${piece} → ${trouble}` }]);
  });

  // чьё: закреплённая секция «Три стопки» — «ожидание кончилось — тикет вернулся: строка службы и одна побудка держателю»
  it("книга закрыла тикет числа: тикету, который его ждал, — строка с исходом, его держателю вне ролей — одна побудка", async () => {
    const design = session("design@laptop", 5);
    const { s } = await shop(NUMBERED, [...WORKERS, design]);
    await apply(s);
    let value = "9";
    const answer = s.state.answer;
    s.state.answer = (f) => (f.id && f.type === "shell.run" ? ok(f.id, { run: "r1", state: "done", code: 0, out: value, started: 1, ms: 1 }) : answer ? answer(f) : f.id ? ok(f.id, { got: f.type }) : null);
    const t0 = Date.now() + 60 * MIN + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    const number = ((await s.ask("board.get", { project: "site", board: "problems" })).result as { boards: { tickets: { id: string }[] }[] }).boards[0]!.tickets[0]!.id;
    const id = await post(s, "move-owner@laptop", "Дело: выживаемость на арене", { links: [number] });
    expect((await act(s, "design@laptop", { do: "take", ticket: id })).ok).toBe(true);
    wakes(s);
    value = "5";
    await fire(s.env, s.fleet, outside(s), t0 + 60 * MIN);
    expect((await ticket(s, number)).state).toBe("closed");
    expect((await ticket(s, id)).lines.filter((l) => l.sys && l.text.includes(number))).toHaveLength(1);
    const woke = wakes(s).filter((x) => x.to === "design@laptop");
    expect(woke).toHaveLength(1);
    expect(woke[0]!.lines.join("\n")).toContain(number);
  });

  // чьё: закреплённая секция «Мера спрашивает сама» — «„нет“ после „рано“ — круг»; находка тикета pmx6r0757-w565
  it("между «рано» и «нет» проверка не запустилась — «нет» всё равно круг и побудка держателю; незапущенная без «рано» — не круг", async () => {
    const { s } = await shop({ ...DEF, checks: { held: { title: "беда держит", at: "@laptop", run: "node tools/held.mjs {id}", for: "60s", every: "10m" } } });
    await apply(s);
    const id = await post(s, "coder@laptop", "Смертей у босса много", { links: ["check:held"] });
    await act(s, "coder@laptop", { do: "take", ticket: id });
    const t0 = Date.now(), answer = s.state.answer;
    let n = 0;
    const pass = async (code: number | null, out = "") => {
      s.state.answer = (f) => (f.type === "shell.run" ? (code === null ? fail(f.id!, "offline", "машина не на связи") : ok(f.id!, { state: "failed", code, out })) : answer ? answer(f) : null);
      await fire(s.env, s.fleet, outside(s), t0 + ++n * 10 * MIN + 1);
    };
    await pass(null);
    await pass(1, "0,97 → 0,95");
    expect((await ticket(s, id)).round).toBeUndefined();
    await pass(75, "12 минут из 30");
    await pass(null);
    await pass(null);
    wakes(s);
    await pass(1, "0,95 → 0,90");
    expect((await ticket(s, id)).round).toBe(1);
    expect(wakes(s).flatMap((w) => w.lines).join("\n")).toContain("круг 1 не держит: 0,95 → 0,90");
  });
});
