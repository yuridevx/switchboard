// Эталоны «Мастерской»: работники ролей и что их будит. чьё: дизайн мастерской, секция «Роль будят будильники
// и её условия» (слово владельца 10 дек.): будят такт, адрес с секретом, событие запроса на слияние и стук; тикет сам никого не будит.
// Чего ждёт тикет и чем он закрывается — workshop-facts.test.ts; держатель тикета и панель работы — workshop-holder.test.ts.
import { describe, expect, it } from "vitest";
import { fail, type Frame, type Reply, type SessionRow, type WsPause } from "@sb/protocol";
import { exact } from "./workshop/wake.ts";
import { act, ANYA, apply, as, busy, DEF, github, hook, HUMAN, MIN, notes, phones, post, refused, ROLE, sent, session, shop, ticket, wakes, WORKERS, YURI } from "../../test/coders.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { FILE, outside, storedKnock } from "../../test/workshop.ts";

describe("мастерская: работники ролей", () => {
  it("применение открывает работников роли по её документу; роль убрана или работник лишний — сессия остановлена, её тикеты свободны", async () => {
    const { s, repo } = await shop(DEF, []);
    expect(await apply(s)).toMatchObject({ ok: true, result: { opened: ["coder@laptop", "coder-2@laptop", "move-owner@laptop"], closed: [], failed: [] } });
    const opened = sent(s, "session.open");
    expect(opened.map((f) => [f.to, f.from])).toEqual([["@laptop", ".workshop"], ["@laptop", ".workshop"], ["@laptop", ".workshop"]]);
    expect(opened[1]!.spec).toEqual({ name: "coder-2", cwd: "~/work/site", project: "site", key: "claude", model: "claude-fable-5-2", title: "Кодер" });
    expect(opened[2]!.spec).toEqual({ name: "move-owner", cwd: "~/work/site", project: "site", key: "claude", model: "claude-fable-5-2", title: "Хозяин движения" });

    // работники уже есть — второе применение никого не открывает
    s.state.sessions = WORKERS;
    s.seen.delivered.length = 0;
    expect(await apply(s)).toMatchObject({ ok: true, result: { opened: [], closed: [] } });
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await act(s, "coder-2@laptop", { do: "take", ticket: id });
    const own = await post(s, "coder@laptop", "Вопрос о цене аренды"), kept = await post(s, "move-owner@laptop", "Арена недоступна после полуночи");
    await act(s, "move-owner@laptop", { do: "take", ticket: own });
    await act(s, "coder@laptop", { do: "take", ticket: kept });
    // второго кодера убрали числом, а роль хозяина — совсем (доска переходит человеку): их сессии остановлены, тикеты свободны сразу —
    // остановленного работника без роли никто не разбудит
    repo.files[FILE] = JSON.stringify({ ...DEF, roles: { coder: { ...DEF.roles.coder, size: 1 } }, boards: { ...DEF.boards, problems: { ...DEF.boards.problems, owner: "human" } } });
    s.seen.delivered.length = 0;
    expect(await apply(s)).toMatchObject({ ok: true, result: { roles: 1, opened: [], closed: ["coder-2@laptop", "move-owner@laptop"] } });
    expect(sent(s, "session.stop").map((f) => f.to)).toEqual(["coder-2@laptop", "move-owner@laptop"]);
    const freed = async (t: string) => { const got = await ticket(s, t); return [got.state, got.holder, ...got.lines.filter((l) => l.sys && l.by === ".workshop").map((l) => l.text)]; };
    expect(await freed(id)).toEqual(["free", undefined, "держатель ушёл: работник лишний по числу роли"]);
    expect(await freed(own)).toEqual(["free", undefined, "держатель ушёл: роль убрана из определения"]);
    // работник, оставшийся в определении, тикет держит
    expect(await freed(kept)).toEqual(["taken", "coder@laptop"]);
    // стук роли, которой больше нет, — отказ словом
    expect(await as(s, "coder@laptop", "role.knock", { role: "move-owner", text: "посмотри" })).toMatchObject({ ok: false, error: "no_role", why: expect.stringContaining("есть: coder") });
  });

  // чьё: находка code-keeper 24 дек. — роль вернули, а «применено» молчало о том, что её работник стоит; факт 23 дек. — владелец трижды убирал
  // работника, и мастерская трижды открывала его снова: остановленного человеком применение не поднимает
  it("остановленный: роль вернули — запущен, не запустился — в failed; роль и прежде была — стоит и назван в ответе", async () => {
    const { s, repo } = await shop(DEF, []);
    const full = repo.files[FILE]!;
    repo.files[FILE] = JSON.stringify({ ...DEF, roles: { coder: { ...DEF.roles.coder, size: 1 } }, boards: { ...DEF.boards, problems: { ...DEF.boards.problems, owner: "human" } } });
    await apply(s);
    s.state.sessions = WORKERS.map((r) => (r.callsign === "coder@laptop" ? r : { ...r, state: "stopped" }));
    const answer = s.state.answer;
    s.state.answer = (f) => (f.type === "session.start" && (f as { to?: string }).to === "move-owner@laptop" ? fail(f.id!, "failed", "программа не поднялась") : answer(f));
    repo.files[FILE] = full;
    s.seen.delivered.length = 0;
    expect(await apply(s)).toMatchObject({ ok: true, result: { opened: ["coder-2@laptop"], failed: [{ worker: "move-owner@laptop", why: expect.stringContaining("программа не поднялась") }] } });
    // работающего не трогают, новых сессий под занятыми именами не открывают
    expect(sent(s, "session.start").map((f) => [f.to, f.from])).toEqual([["coder-2@laptop", ".workshop"], ["move-owner@laptop", ".workshop"]]);
    s.seen.delivered.length = 0;
    const again = await apply(s);
    expect(again).toMatchObject({ ok: true, result: { opened: [], failed: [] } });
    expect((again as { result: { notes: unknown[] } }).result.notes).toContainEqual({ sign: "стоит", text: expect.stringContaining("coder-2@laptop, move-owner@laptop") });
    expect([sent(s, "session.start"), sent(s, "session.open")]).toEqual([[], []]);
  });

  // чьё: совет prod77 (Opus, 24 дек.) — корневую сессию проекта остановить нельзя, а применивший видел лишь, что её нет в closed
  it("роль убрали, а её работник остановиться отказал — он в failed с причиной, остальные остановлены", async () => {
    const { s, repo } = await shop(DEF, WORKERS);
    await apply(s);
    repo.files[FILE] = JSON.stringify({ ...DEF, roles: { coder: { ...DEF.roles.coder, size: 1 } }, boards: { ...DEF.boards, problems: { ...DEF.boards.problems, owner: "human" } } });
    const answer = s.state.answer;
    s.state.answer = (f) => (f.type === "session.stop" && (f as { to?: string }).to === "move-owner@laptop" ? fail(f.id!, "root", "корневая сессия проекта: сначала назначьте другую") : answer(f));
    expect(await apply(s)).toMatchObject({ ok: true, result: { closed: ["coder-2@laptop"], failed: [{ worker: "move-owner@laptop", why: expect.stringContaining("сначала назначьте другую") }] } });
  });

  // чьё: дизайн «Короткие имена сессий», секция «Роль назвали заново — новое имя у всех её работников»: у 24 работников из 132 стояло прежнее имя роли
  it("роль назвали иначе — по одной правке имени каждому её работнику; звался отдельно — прежнее имя в ответе; то же определение ещё раз — правок нет", async () => {
    const titled = (titles: Record<string, string>) => WORKERS.map((r) => ({ ...r, spec: { ...r.spec, title: titles[r.callsign]! } }));
    const { s, repo } = await shop(DEF, titled({ "coder@laptop": "Кодер", "coder-2@laptop": "Кодер", "move-owner@laptop": "Хозяин движения" }));
    // машина ставит имя в документ сессии, как настоящая
    const answer = s.state.answer;
    s.state.answer = (f) => {
      const { to, patch } = f as { to?: string; patch?: { title?: string } };
      if (f.type === "session.update") s.state.sessions = s.state.sessions.map((r) => (r.callsign === to ? { ...r, spec: { ...r.spec, title: patch!.title! } } : r));
      return answer(f);
    };
    const updates = () => { const got = sent(s, "session.update").map((f) => [f.to, f.from, (f as unknown as { patch: unknown }).patch]); s.seen.delivered.length = 0; return got; };
    const notes = (r: Reply) => (r.ok ? (r.result as { notes?: unknown }).notes : r);
    const named = (title: string) => (repo.files[FILE] = JSON.stringify({ ...DEF, roles: { ...DEF.roles, coder: { ...DEF.roles.coder, title } } }));
    const first = await apply(s);
    expect([updates(), notes(first)]).toEqual([[], undefined]);
    // второго работника назвали отдельно; имя роли — 24 знака: замечания о длине нет
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "coder-2@laptop" ? { ...r, spec: { ...r.spec, title: "моё дело" } } : r));
    named("кодер: лучи и удары босс");
    expect(await apply(s)).toMatchObject({ ok: true, result: { opened: [], closed: [], failed: [], notes: [{ sign: "имя", text: expect.stringContaining("coder-2 — «моё дело»") }] } });
    expect(updates()).toEqual(["coder@laptop", "coder-2@laptop"].map((to) => [to, ".workshop", { title: "кодер: лучи и удары босс" }]));
    // чьё: тикет pmx6r0757-w1092 — применение, опередившее отправку правки, видно только по тому, что определение прежнее
    const again = await apply(s);
    expect([updates(), notes(again)]).toEqual([[], [{ sign: "повтор", text: expect.stringContaining("повтори workshop_apply") }]]);
    // имя, данное отдельно, стоит, пока роль не назовут заново
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "coder@laptop" ? { ...r, spec: { ...r.spec, title: "разбор замера" } } : r));
    await apply(s);
    expect(updates()).toEqual([]);
  });
  it("имя роли в 25 знаков — замечание, определение принято; машина отказала в правке имени — работник и причина в failed", async () => {
    const { s, repo } = await shop();
    await apply(s);
    const answer = s.state.answer;
    s.state.answer = (f) => (f.type === "session.update" && f.to === "coder-2@laptop" ? fail(f.id!, "offline", "машина не на связи") : answer(f));
    repo.files[FILE] = JSON.stringify({ ...DEF, roles: { ...DEF.roles, coder: { ...DEF.roles.coder, title: "кодер: лучи и удары босса" } } });
    const r = await apply(s);
    expect(r).toMatchObject({ ok: true, result: { failed: [{ worker: "coder-2@laptop", why: expect.stringContaining("машина не на связи") }], notes: [{ sign: "длинно", text: expect.stringContaining("coder — 25") }] } });
    expect(((await s.ask("workshop.get", { project: "site" })).result as { def: typeof DEF }).def.roles.coder.title).toBe("кодер: лучи и удары босса");
  });

  it("роль без машины или ключа аккаунтов — отказ bad_workshop с путём; машины нет во флоте — тоже; действует прежнее", async () => {
    const { s, repo } = await shop();
    expect((await apply(s)).ok).toBe(true);
    const { at: _a, key: _k, ...bare } = ROLE;
    repo.files[FILE] = JSON.stringify({ ...DEF, roles: { coder: bare } });
    const r = await apply(s);
    expect(r).toMatchObject({ ok: false, error: "bad_workshop" });
    expect((r as { why: string }).why).toContain("roles.coder.at");
    expect((r as { why: string }).why).toContain("roles.coder.key");
    repo.files[FILE] = JSON.stringify({ ...DEF, roles: { ...DEF.roles, coder: { ...ROLE, at: "@nowhere" } } });
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("roles.coder.at: машины nowhere нет во флоте") });
    expect(((await s.ask("workshop.get", { project: "site" })).result as { def: typeof DEF }).def.roles.coder.size).toBe(2);
  });
});

// чьё: находка совета о выкладке (GPT Astra) и решение дизайна мастерской: работник роли — сессия с позывным работника И проектом этой
// мастерской; сессию другого проекта с тем же позывным не останавливают, не будят и строкой роли не показывают
describe("мастерская: позывной работника занят сессией другого проекта", () => {
  /** Один кодер с тактом и хозяин доски; coder@laptop во флоте — сессия проекта other. */
  const ONE = { ...DEF, roles: { ...DEF.roles, coder: { ...DEF.roles.coder, size: 1 } } };
  const alien: SessionRow = { ...session("coder@laptop", 7), spec: { name: "coder", cwd: "~", project: "other" } };
  const WHY = "позывной занят сессией проекта other: смените имя роли";
  const wakeLines = (s: Stand) =>
    s.seen.net.filter((n) => n.url.startsWith("https://ch.test:8443/") && String(n.init?.body ?? "").includes('"msg":"wake"'))
      .map((n) => JSON.parse(String(n.init!.body)) as { kind: string; session: string; text: string }).map((l) => [l.kind, l.session, l.text]);

  it("применение её не открывает заново и работником не считает: причина в failed, остальные роли открыты; роль убрана — session.stop ей не уходит", async () => {
    const { s, repo } = await shop(ONE, [alien]);
    expect(await apply(s)).toMatchObject({ ok: true, result: { opened: ["move-owner@laptop"], closed: [], failed: [{ worker: "coder@laptop", why: WHY }] } });
    expect(sent(s, "session.open").map((f) => f.spec!.name)).toEqual(["move-owner"]);
    // роль кодера убрана из определения: чужая сессия с её позывным живёт дальше
    repo.files[FILE] = JSON.stringify({ ...ONE, roles: { "move-owner": ONE.roles["move-owner"] } });
    s.state.sessions = [alien, session("move-owner@laptop", 3)];
    s.seen.delivered.length = 0;
    expect(await apply(s)).toMatchObject({ ok: true, result: { roles: 1, opened: [], closed: [], failed: [] } });
    expect(sent(s, "session.stop")).toEqual([]);
  });

  it("сессия того же проекта с позывным работника — работник: применение её не открывает и не называет в failed", async () => {
    const { s } = await shop(ONE, [{ ...alien, spec: { ...alien.spec, project: "site" } }, session("move-owner@laptop", 3)]);
    expect(await apply(s)).toMatchObject({ ok: true, result: { opened: [], closed: [], failed: [] } });
  });

  it("такт и стук роли её не будят: запросов role.wake машине нет, в истории флота строка wake failed с причиной", async () => {
    const { s } = await shop(ONE, [alien, session("move-owner@laptop", 3)]);
    await apply(s);
    await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    s.seen.delivered.length = 0;
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "посмотри дверь" })).toMatchObject({ ok: false, error: "not_woken", why: expect.stringContaining(WHY) });
    expect(sent(s, "role.wake")).toEqual([]);
    expect(wakeLines(s)).toEqual([["failed", "coder@laptop", WHY]]);
  });

  it("панель: у роли «сессии нет»; чужая сессия, которая держит тикет, видна строкой вне ролей", async () => {
    const { s } = await shop(ONE, [alien, session("move-owner@laptop", 3)]);
    await apply(s);
    const panel = async () => ((await s.ask("panel.get", { project: "site" })).result as { workers: Record<string, unknown>[] }).workers.map((r) => [r.role, r.callsign]);
    expect(await panel()).toEqual([["coder", undefined], ["move-owner", "move-owner@laptop"]]);
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    expect((await act(s, "coder@laptop", { do: "take", ticket: id })).ok).toBe(true);
    expect(await panel()).toEqual([["coder", undefined], ["move-owner", "move-owner@laptop"], [undefined, "coder@laptop"]]);
  });
});

describe("мастерская: будильники роли", () => {
  it("сто тактов без изменений на досках — ни одной побудки; новое на доске — одна побудка одному свободному, следующий такт снова тих", async () => {
    const { s } = await shop();
    expect((await apply(s)).ok).toBe(true);
    // тикет, который держит свободный работник, ждёт запроса на слияние: открытая ссылка — такту говорить не о чем
    const held = await post(s, "coder@laptop", "Бот стоит у двери арены", { links: ["team/site#12"] });
    await act(s, "coder@laptop", { do: "take", ticket: held });
    const t0 = Date.now();
    let fired = 0;
    wakes(s);
    for (let n = 1; n <= 100; n++) fired += await fire(s.env, s.fleet, outside(s), t0 + n * 30 * MIN + 1);
    // с каждым тактом сработал и проход мастерской
    expect(fired).toBe(200);
    expect(wakes(s)).toEqual([]);

    // хозяин доски положил тикет: тикет никого не будит — будит такт, одного свободного работника: того, кто держит меньше тикетов
    const fresh = await post(s, "move-owner@laptop", "Сборка падает на Windows", { urgent: true });
    const news = `— новый на доске «Проблемы»: ${fresh} «Сборка падает на Windows» · срочный — от move-owner@laptop`;
    expect(wakes(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), t0 + 101 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder-2@laptop", lines: [news] }]);
    // тикет остался свободным: следующий такт говорит о нём второму работнику — тот его ещё не слышал; дальше тихо
    await fire(s.env, s.fleet, outside(s), t0 + 102 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [news] }]);
    await fire(s.env, s.fleet, outside(s), t0 + 103 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([]);

    // запрос закрыт без слияния — строка службы в тикете с этой ссылкой
    expect(await github(s, 12, false)).toBe(200);
    expect((await ticket(s, held)).lines.at(-1)).toMatchObject({ by: ".workshop", sys: true, text: "запрос team/site#12 закрыт без слияния (octocat)" });
    // сто срабатываний часов, каждое читает записи проекта: под нагрузкой раннера это дольше обычного предела теста
  }, 120_000);

  // чьё: решение сессии дизайна мастерской 11 дек. 2026 (прод, sbdev: три новых куска услышал один кодер, второй 23 минуты стоял свободным)
  it("такт будит по работнику на новый свободный тикет: три новых и двое свободных — оба, каждому весь список; один новый — одного; услышавший второй раз не слышит", async () => {
    const { s } = await shop();
    await apply(s);
    wakes(s);
    const t0 = Date.now(), line = (id: string, title: string) => `— новый на доске «Проблемы»: ${id} «${title}» — от move-owner@laptop`;
    const three = [];
    for (const title of ["Дверь арены", "Сборка Windows", "Порог панели"]) three.push(line(await post(s, "move-owner@laptop", title), title));
    await fire(s.env, s.fleet, outside(s), t0 + 30 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: three }, { to: "coder-2@laptop", lines: three }]);
    // никто не взял — второй раз о том же не слышит никто
    await fire(s.env, s.fleet, outside(s), t0 + 60 * MIN + 1);
    expect(wakes(s)).toEqual([]);

    // один новый тикет — будят одного; он его взял — второго не будят
    const one = await post(s, "move-owner@laptop", "Журнал пуст");
    await fire(s.env, s.fleet, outside(s), t0 + 90 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [line(one, "Журнал пуст")] }]);
    await act(s, "coder@laptop", { do: "take", ticket: one, links: ["team/site#12"] });
    await fire(s.env, s.fleet, outside(s), t0 + 120 * MIN + 1);
    expect(wakes(s)).toEqual([]);

    // ещё один новый: первый держит тикет — будят второго, пустого; первый услышит следующим тактом, если тикет ещё свободен
    const next = await post(s, "move-owner@laptop", "Кнопка не жмётся");
    await fire(s.env, s.fleet, outside(s), t0 + 150 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder-2@laptop", lines: [line(next, "Кнопка не жмётся")] }]);
    await fire(s.env, s.fleet, outside(s), t0 + 180 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [line(next, "Кнопка не жмётся")] }]);
  });

  // чьё: pmx6r0757-w1330 — за 27 часов 48 побудок ради слов соседа в ничьём тикете, 42 из них впустую
  it("слова соседней сессии в свободном тикете такт не будят и приходят со следующей побудкой; строка человека, возврат на доску и исход ссылки будят", async () => {
    const { s } = await shop();
    await apply(s);
    const t0 = Date.now(), lines: string[] = [];
    let n = 0;
    const beat = async () => { await fire(s.env, s.fleet, outside(s), t0 + ++n * 30 * MIN + 1); return wakes(s); };
    const id = await post(s, "move-owner@laptop", "Дверь арены", { links: ["team/site#12"] }), said = (by: string, text: string) => `— свободный ${id} «Дверь арены»: ${by} — ${text}`;
    // о самом тикете услышали оба
    expect([(await beat()).length, (await beat()).length]).toEqual([1, 1]);
    for (let i = 1; i <= 2; i++) { await act(s, "move-owner@laptop", { do: "add", ticket: id, line: `журнал ${i}` }); lines.push(said("move-owner@laptop", `журнал ${i}`)); }
    expect([await beat(), await beat()]).toEqual([[], []]);
    const fresh = await post(s, "move-owner@laptop", "Журнал пуст");
    expect(await beat()).toEqual([{ to: "coder@laptop", lines: [`— новый на доске «Проблемы»: ${fresh} «Журнал пуст» — от move-owner@laptop`, ...lines] }]);
    await beat();

    expect(await s.ask("board.do", { do: "add", ticket: id, line: "и ночью тоже" })).toMatchObject({ ok: true });
    expect(await beat()).toEqual([{ to: "coder@laptop", lines: [said(HUMAN, "и ночью тоже")] }]);
    await beat();

    // строк соседа больше, чем вмещает сводка: повод стоит за ними, и такт его видит
    for (let i = 1; i <= 21; i++) await act(s, "move-owner@laptop", { do: "add", ticket: id, line: `ещё ${i}` });
    expect(await beat()).toEqual([]);
    expect(await github(s, 12, false)).toBe(200);
    expect(await beat()).toEqual([{ to: "coder@laptop", lines: [...Array.from({ length: 20 }, (_, i) => said("move-owner@laptop", `ещё ${i + 1}`)), "— и ещё: доски — board_get"] }]);
    await beat();

    await act(s, "coder-2@laptop", { do: "take", ticket: id });
    await act(s, "coder-2@laptop", { do: "give", ticket: id, line: "нужен стенд" });
    expect(await beat()).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining("отдал — нужен стенд")] }]);
  });

  // чьё: то же решение — стук роли 11 дек. ушёл работнику с тикетом, а пустой свободный стоял
  it("стук роли приходит свободному работнику, который держит меньше тикетов", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "coder@laptop", "Бот стоит у двери арены", { links: ["team/site#12"] });
    await act(s, "coder@laptop", { do: "take", ticket: id });
    wakes(s);
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" })).toMatchObject({ ok: true, result: { to: "coder-2@laptop" } });
  });

  // чьё: дизайн «сдача и закрытие сессии», секция «Сессия с человеком» (слово владельца 12 дек.), эталон 4
  it("эталон 4 · у роли два работника, один с человеком: стук и такт будят второго, первого не трогают; строку своего тикета он получает; оба с человеком — событие без тикета ждёт и приходит сводкой после снятия отметки; панель называет, кто с ним", async () => {
    const { s } = await shop();
    await apply(s);
    const withHuman = (callsign: string, human?: string) => void (s.state.sessions = s.state.sessions.map((r) => (r.callsign === callsign ? { ...r, spec: { ...r.spec, human } } : r)));
    withHuman("coder@laptop", HUMAN);
    wakes(s);
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" })).toMatchObject({ ok: true, result: { to: "coder-2@laptop" } });
    await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    expect([...new Set(wakes(s).map((x) => x.to))]).toEqual(["coder-2@laptop"]);
    const panel = ((await s.ask("panel.get", { project: "site" })).result as { workers: { callsign?: string; human?: string }[] }).workers;
    expect(panel.filter((r) => r.human).map((r) => [r.callsign, r.human])).toEqual([["coder@laptop", HUMAN]]);
    // строки своего тикета держатель получает и с отметкой: они его, а не роли
    const mine = await post(s, "coder@laptop", "Выстрелы в стену");
    await act(s, "coder@laptop", { do: "take", ticket: mine });
    wakes(s);
    await act(s, "move-owner@laptop", { do: "add", ticket: mine, line: "повторилось у ворот" });
    await post(s, "move-owner@laptop", "Дверь заперта");
    expect(wakes(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), Date.now() + 2 * 30 * MIN + 1);
    const told = wakes(s);
    expect(told.find((x) => x.to === "coder@laptop")!.lines).toEqual([expect.stringContaining("повторилось у ворот")]);
    expect(told.find((x) => x.to === "coder-2@laptop")!.lines).toEqual([expect.stringContaining("Дверь заперта")]);
    // оба работника с человеком: заняты все — событие без тикета ждёт, как ждёт конца хода: машине ничего не ушло
    withHuman("coder-2@laptop", HUMAN);
    expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть ещё работа" })).ok).toBe(true);
    await fire(s.env, s.fleet, outside(s), Date.now() + 3 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([]);
    // человек сказал «дальше сама», отметка снята: событие приходит сводкой ближайшей побудки роли — одно, одному работнику
    withHuman("coder-2@laptop", undefined);
    await fire(s.env, s.fleet, outside(s), Date.now() + 4 * 30 * MIN + 1);
    const after = wakes(s);
    expect(after.map((x) => x.to)).toEqual(["coder-2@laptop"]);
    expect(after[0]!.lines.join("\n")).toContain("есть ещё работа");
    await fire(s.env, s.fleet, outside(s), Date.now() + 5 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([]);
  });

  // чьё: слово владельца 13 дек. («Мастерская будит сессии — это баг») и секция «Новый процесс — по просьбе или после смерти»
  it("работников роли остановили: стук роли, самостук и строка тикета держателя машине не уходят и ждут; запущен — всё приходит ближайшим тактом", async () => {
    const { s } = await shop();
    await apply(s);
    const mine = await post(s, "coder@laptop", "Выстрелы в стену");
    await act(s, "coder@laptop", { do: "take", ticket: mine });
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    busy(s, "coder@laptop", "stopped");
    busy(s, "coder-2@laptop", "stopped");
    wakes(s);
    expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" })).ok).toBe(true);
    expect((await as(s, "coder@laptop", "role.knock", { role: "coder", text: "проверь замер" })).ok).toBe(true);
    await act(s, "move-owner@laptop", { do: "add", ticket: mine, line: "повторилось у ворот" });
    await fire(s.env, s.fleet, outside(s), Date.now() + 2 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([]);
    // держателя запустили по имени: ближайший такт несёт ему строку его тикета и оба ждавших события
    busy(s, "coder@laptop", "idle");
    await fire(s.env, s.fleet, outside(s), Date.now() + 3 * 30 * MIN + 1);
    const after = wakes(s);
    expect(after.map((x) => x.to)).toEqual(["coder@laptop"]);
    const text = after[0]!.lines.join("\n");
    expect(text).toContain("есть работа");
    expect(text).toContain("проверь замер");
    expect(text).toContain("повторилось у ворот");
  });

  // чьё: находка совета о выкладке прода — именной стук остановленному работнику его коллеге не приходит
  it("именной стук остановленному работнику: его не будит и коллеге по роли не приходит; запущен — приходит ему один раз", async () => {
    const { s } = await shop();
    await apply(s);
    const mine = await post(s, "coder@laptop", "Выстрелы в стену");
    await act(s, "coder@laptop", { do: "take", ticket: mine });
    await fire(s.env, s.fleet, outside(s), Date.now() + 1);
    busy(s, "coder@laptop", "stopped");
    wakes(s);
    // стук о тикете идёт его держателю по имени
    expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", ticket: mine, text: "проверь замер" })).ok).toBe(true);
    // коллега свободен: стук роли и такт его будят, чужого именного стука в его сводке нет
    expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" })).ok).toBe(true);
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    const before = wakes(s);
    expect(before.length).toBeGreaterThan(0);
    expect(before.every((x) => x.to === "coder-2@laptop")).toBe(true);
    expect(before.flatMap((x) => x.lines).join("\n")).not.toContain("проверь замер");
    // запущен: ближайший такт несёт стук ему — один раз
    busy(s, "coder@laptop", "idle");
    await fire(s.env, s.fleet, outside(s), Date.now() + 2 * 30 * MIN + 1);
    const after = wakes(s);
    expect(after.map((x) => x.to)).toEqual(["coder@laptop"]);
    expect(after[0]!.lines.join("\n")).toContain("проверь замер");
    await fire(s.env, s.fleet, outside(s), Date.now() + 3 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([]);
  });

  // чьё: слово владельца 15 дек. — «остановить воркшоп работу на паузу …»
  it("пауза мастерской: стук, событие на адрес, строка тикета держателя и такт никого не будят, тикеты и строки на месте; снятие говорит накопленное один раз", async () => {
    const { s } = await shop();
    await apply(s);
    const mine = await post(s, "coder@laptop", "Выстрелы в стену");
    await act(s, "coder@laptop", { do: "take", ticket: mine });
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    const url = ((await s.ask("hook.url", { project: "site", name: "ci" })).result as { url: string }).url;
    wakes(s);
    expect((await s.ask("workshop.pause", { project: "site", on: true })).result).toEqual({ paused: true });
    // чьё: page/d-shop — на странице видно, с какого часа пауза и кто её поставил
    expect(((await s.ask("workshop.get", { project: "site" })).result as { paused?: WsPause }).paused).toEqual({ at: expect.any(Number), by: expect.stringContaining("~") });
    // стук роли и стук о тикете держателя приняты; событие на адрес ложится тикетом; строка — в тикет держателя; новое на доске
    expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" })).ok).toBe(true);
    expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", ticket: mine, text: "проверь замер" })).ok).toBe(true);
    const alarm = (await (await hook(s, url, { key: "nightly", text: "ночная сборка упала" })).json<{ id: string }>()).id;
    await act(s, "move-owner@laptop", { do: "add", ticket: mine, line: "повторилось у ворот" });
    const fresh = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await fire(s.env, s.fleet, outside(s), Date.now() + 2 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([]);
    expect((await ticket(s, alarm)).state).toBe("free");
    expect((await ticket(s, mine)).lines.map((l) => l.text)).toContain("повторилось у ворот");
    // доски на паузе работают руками как обычно
    expect(refused(await act(s, "coder-2@laptop", { do: "take", ticket: fresh }))).toBe("ok");
    expect(refused(await act(s, "coder-2@laptop", { do: "give", ticket: fresh, line: "не моё" }))).toBe("ok");
    expect(wakes(s)).toEqual([]);
    // повтор паузы ничего не меняет; снятие говорит накопленное
    expect((await s.ask("workshop.pause", { project: "site", on: true })).result).toEqual({ paused: true });
    expect((await s.ask("workshop.pause", { project: "site", on: false })).result).toEqual({ paused: false });
    const after = wakes(s);
    const text = after.flatMap((x) => x.lines).join("\n");
    for (const word of ["есть работа", "проверь замер", "повторилось у ворот"]) expect(text.split(word).length - 1, word).toBe(1);
    for (const word of ["ночная сборка упала", "Бот стоит у двери арены"]) expect(text, word).toContain(word);
    expect(after.find((x) => x.lines.join("\n").includes("проверь замер"))!.to).toBe("coder@laptop");
    // сказанное не повторяется: ни вторым снятием, ни следующим тактом
    expect((await s.ask("workshop.pause", { project: "site", on: false })).result).toEqual({ paused: false });
    await fire(s.env, s.fleet, outside(s), Date.now() + 3 * 30 * MIN + 1);
    // хозяин доски слышит о ночной сборке впервые: до него дошёл проход о стоящих
    expect(wakes(s).filter((x) => x.to !== "move-owner@laptop").flatMap((x) => x.lines).join("\n")).not.toMatch(/есть работа|проверь замер|ночная сборка/);
    expect((await s.ask("workshop.get", { project: "site" })).result).not.toHaveProperty("paused");
  });

  // чьё: находки совета о выкладке паузы на прод (15 дек.) — три места, где на паузе уходила побудка или терялось событие
  it("пауза: отложенный стук себе от работника, чью сессию убрали, никого не будит и не открывает; снятие говорит его роли один раз", async () => {
    const { s } = await shop();
    await apply(s);
    await storedKnock(s, Date.now() + 20 * MIN, { role: "coder", by: "coder@laptop", to: "coder@laptop", text: "проверь замер" });
    // работника убрали: в картине флота его сессии нет; срок стука приходит на паузе
    s.state.sessions = s.state.sessions.filter((r) => r.callsign !== "coder@laptop");
    wakes(s);
    expect((await s.ask("workshop.pause", { project: "site", on: true })).result).toEqual({ paused: true });
    await fire(s.env, s.fleet, outside(s), Date.now() + 21 * MIN);
    expect(wakes(s)).toEqual([]);
    expect((await s.ask("workshop.pause", { project: "site", on: false })).result).toEqual({ paused: false });
    const text = wakes(s).flatMap((x) => x.lines).join("\n");
    expect(text.split("проверь замер").length - 1).toBe(1);
  });

  // чьё: тикет pmx6r0757-w1091 — 23 дек. забытая пауза стояла полчаса зря, и заметил её владелец
  it("пауза со сроком: в час поставившая разбужена один раз, накопленное ждёт, пауза стоит; повтор меняет час, снятие убирает; без срока сессии — отказ, человеку — можно", async () => {
    const { s } = await shop(), t0 = Date.now(), who = "coder@laptop";
    const pause = (fields: Record<string, unknown>) => as(s, who, "workshop.pause", { project: "site", ...fields }), standing = async () => ((await s.ask("workshop.get", { project: "site" })).result as { paused?: WsPause }).paused;
    await apply(s);
    const mine = await post(s, "move-owner@laptop", "Дверь арены");
    await act(s, who, { do: "take", ticket: mine });
    expect(await pause({ on: true })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("паузе нужен срок") });
    expect(await standing()).toBeUndefined();
    expect(await pause({ on: true, in: "1h", or: "сниму" })).toMatchObject({ ok: true, result: { paused: true, till: expect.any(Number) } });
    expect(await pause({ on: true, in: "2h", or: "сниму, когда выложено" })).toMatchObject({ ok: true });
    await act(s, "move-owner@laptop", { do: "add", ticket: mine, line: "повторилось у ворот" });
    wakes(s);
    await fire(s.env, s.fleet, outside(s), t0 + 61 * MIN);
    expect(wakes(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), t0 + 121 * MIN);
    expect(wakes(s)).toEqual([{ to: who, lines: [expect.stringContaining("час твоей паузы мастерской проекта site пришёл: сниму, когда выложено")] }]);
    // час вышел, а пауза стоит: срок остаётся виден
    expect(await standing()).toMatchObject({ by: who, till: expect.any(Number), or: "сниму, когда выложено" });
    await fire(s.env, s.fleet, outside(s), t0 + 5 * 60 * MIN);
    expect(wakes(s)).toEqual([]);
    // снятая пауза своего часа не ждёт
    await pause({ on: true, in: "1h", or: "сниму" });
    await pause({ on: false });
    expect(wakes(s).flatMap((x) => x.lines).join("\n")).toContain("повторилось у ворот");
    expect(await s.ask("workshop.pause", { project: "site", on: true })).toMatchObject({ ok: true, result: { paused: true } });
    await fire(s.env, s.fleet, outside(s), t0 + 7 * 60 * MIN);
    expect(wakes(s)).toEqual([]);
    // человек с кнопки срока не назвал, прежний ушёл со снятой паузой
    expect(await standing()).toEqual({ at: expect.any(Number), by: expect.any(String) });
  });

  it("час паузы пришёл, а поставившей уже нет — слышат люди мастерской; паузу со сроком ставил человек — слышит он", async () => {
    const { s } = await shop({ ...DEF, call: ["~anya@example.com"] }), t0 = Date.now();
    await phones(s);
    await apply(s);
    await as(s, "coder@laptop", "workshop.pause", { project: "site", on: true, in: "1h", or: "сниму после выкладки" });
    s.state.sessions = s.state.sessions.filter((r) => r.callsign !== "coder@laptop");
    s.seen.net.length = 0;
    await fire(s.env, s.fleet, outside(s), t0 + 61 * MIN);
    expect(notes(s)).toEqual([[ANYA, expect.stringContaining("сниму после выкладки")]]);
    await s.ask("workshop.pause", { project: "site", on: true, in: "1h", or: "включить обратно" });
    s.seen.net.length = 0;
    await fire(s.env, s.fleet, outside(s), t0 + 130 * MIN);
    expect(notes(s)).toEqual([[YURI, expect.stringContaining("Вы собирались: включить обратно")]]);
  });

  it("пауза встала посреди такта: начатый такт побудок не доделывает, несказанное говорит снятие", async () => {
    const { s } = await shop();
    await apply(s);
    await fire(s.env, s.fleet, outside(s), Date.now() + 1);
    wakes(s);
    // два новых тикета — такт будит двух кодеров по очереди; пауза встаёт, когда ушла первая побудка
    await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await post(s, "move-owner@laptop", "Выстрелы в стену");
    const answer = s.state.answer;
    s.state.answer = ((f: Frame) => (f.type !== "role.wake" ? answer(f) : s.ask("workshop.pause", { project: "site", on: true }).then(() => answer(f)))) as never;
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    s.state.answer = answer;
    expect(wakes(s).map((x) => x.to)).toEqual(["coder@laptop"]);
    // второй кодер своё слышит после снятия
    expect((await s.ask("workshop.pause", { project: "site", on: false })).result).toEqual({ paused: false });
    const after = wakes(s);
    expect(after.map((x) => x.to)).toEqual(["coder-2@laptop"]);
    expect(after[0]!.lines.join("\n")).toContain("Выстрелы в стену");
  });

  it("применение определения на паузе не стирает принятые стуки: снятие их говорит; события роли, убранной из определения, сняты", async () => {
    const { s, repo } = await shop();
    await apply(s);
    wakes(s);
    expect((await s.ask("workshop.pause", { project: "site", on: true })).result).toEqual({ paused: true });
    expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" })).ok).toBe(true);
    expect((await as(s, "coder@laptop", "role.knock", { role: "move-owner", text: "разбери доску" })).ok).toBe(true);
    // правка определения: роль хозяина доски убрана, доска переходит кодерам
    const { "move-owner": _gone, ...roles } = DEF.roles;
    Object.assign(repo, { files: { [FILE]: JSON.stringify({ ...DEF, roles, boards: { ...DEF.boards, problems: { ...DEF.boards.problems, owner: "coder" } } }) }, sha: "c2" });
    expect((await apply(s)).ok).toBe(true);
    wakes(s);
    expect((await s.ask("workshop.pause", { project: "site", on: false })).result).toEqual({ paused: false });
    const text = wakes(s).flatMap((x) => x.lines).join("\n");
    expect(text.split("есть работа").length - 1).toBe(1);
    expect(text).not.toContain("разбери доску");
  });

  it("четыре источника будят работника: такт, адрес с секретом, запрос на слияние и стук — побудка одной формы; «сделано» держателя — с фактом «запрос слит»", async () => {
    const { s } = await shop();
    expect((await apply(s)).ok).toBe(true);
    const woke: string[] = [];
    const next = (source: string, want: { to: string; lines: unknown[] }[]) => {
      const got = wakes(s);
      expect(got).toMatchObject(want);
      expect(got.map((w) => w.lines.length)).toEqual(want.map((w) => w.lines.length));
      if (got.length) woke.push(source);
    };
    wakes(s);

    // 1 · такт: новое на доске
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    next("такт", [{ to: "coder@laptop", lines: [expect.stringContaining(`новый на доске «Проблемы»: ${id}`)] }]);

    // 2 · стук: будит свободного работника роли; занятого не трогает
    busy(s, "coder@laptop");
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "срочно: бот стоит", ticket: id })).toMatchObject({ ok: true, result: { to: "coder-2@laptop" } });
    // новое на досках — новое для работника: о свободном тикете он ещё не слышал
    next("стук", [{ to: "coder-2@laptop", lines: [`— стук от move-owner@laptop о ${id}: срочно: бот стоит`, expect.stringContaining(`новый на доске «Проблемы»: ${id}`)] }]);
    busy(s, "coder@laptop", "idle");
    await act(s, "coder-2@laptop", { do: "take", ticket: id });
    await act(s, "coder-2@laptop", { do: "add", ticket: id, links: ["https://github.com/team/site/pull/12"], line: "открыл запрос на слияние" });

    // 3 · адрес с секретом: событие с ключом — тикет по ключу на первой доске роли и побудка роли; повтор — строка в нём, не второй тикет
    const url = ((await s.ask("hook.url", { project: "site", name: "ci" })).result as { url: string }).url;
    const first = await hook(s, url, { key: "nightly", text: "ночная сборка упала\nжурнал: 14 ошибок" });
    expect(first.status).toBe(202);
    const alarm = (await first.json<{ id: string }>()).id;
    next("вебхук", [{ to: "coder@laptop", lines: [`— новый на доске «Проблемы»: ${alarm} «ночная сборка упала» — от .hooks`] }]);
    expect((await (await hook(s, url, { key: "nightly", text: "ночная сборка упала" })).json<{ id: string }>()).id).toBe(alarm);
    expect(await ticket(s, alarm)).toMatchObject({ count: 2, machine: "ночная сборка упала\nжурнал: 14 ошибок\nночная сборка упала" });
    // повтор о свободном тикете роль сам не будит: о тикете ей сказано, счётчик придёт с ближайшей побудкой
    expect(wakes(s)).toEqual([]);
    // исход проверок запроса из CI — тем же адресом со ссылкой: строка в тикет с этим запросом, будят его держателя
    expect((await (await hook(s, url, { text: "проверки team/site#12: failure", links: ["team/site#12"] })).json<{ id: string }>()).id).toBe(id);
    // свободному держателю — и новое на доске, о котором он ещё не слышал
    next("вебхук", [{ to: "coder-2@laptop", lines: [`— твой ${id} «Бот стоит у двери арены»: .workshop — проверки team/site#12: failure`, `— новый на доске «Проблемы»: ${alarm} «ночная сборка упала» — от .hooks`] }]);

    // без факта «сделано» держателя не принимается
    expect(await act(s, "coder-2@laptop", { do: "close", ticket: id, outcome: "done" })).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("слитый запрос на слияние") });
    // 4 · запрос на слияние слит: строка-факт от системы и побудка держателя — занятому она дойдёт после хода, служба шлёт её сразу
    // второй запрос тикета открыт: слитый первый его не закрывает
    await act(s, "coder-2@laptop", { do: "add", ticket: id, links: ["team/site#99"] });
    busy(s, "coder-2@laptop");
    expect(await github(s, 12, true)).toBe(200);
    next("запрос на слияние", [{ to: "coder-2@laptop", lines: [`— твой ${id} «Бот стоит у двери арены»: .workshop — запрос team/site#12 слит (octocat) — тикет ещё ждёт team/site#99`] }]);
    expect([...new Set(woke)]).toEqual(["такт", "стук", "вебхук", "запрос на слияние"]);

    // факт есть: чужой работник всё равно не закрывает, держатель — закрывает
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done" }))).toBe("not_yours");
    await github(s, 99, false);
    expect(await act(s, "coder-2@laptop", { do: "close", ticket: id, outcome: "done" })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, id)).toMatchObject({ outcome: "done", fact: "запрос team/site#12 слит" });
  });

  it("десять событий занятому работнику — десять строк одной формы его машине: сводку из них после хода складывает очередь ввода; отложенный стук себе приходит в срок", async () => {
    const { s } = await shop({ ...DEF, roles: { ...DEF.roles, coder: { ...DEF.roles.coder, size: 1 } } }, [WORKERS[0]!, WORKERS[2]!]);
    expect((await apply(s)).ok).toBe(true);
    busy(s, "coder@laptop");
    wakes(s);
    for (let n = 1; n <= 10; n++) expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: `событие ${n}` })).ok).toBe(true);
    const got = wakes(s);
    expect(got.map((w) => w.to)).toEqual(Array(10).fill("coder@laptop"));
    expect(got.flatMap((w) => w.lines)).toEqual(Array.from({ length: 10 }, (_, n) => `— стук от move-owner@laptop: событие ${n + 1}`));

    // чьё: w1338 — отложенный стук ставила прежняя сборка: стоящий в часах не теряется, срабатывает и будит
    const t0 = Date.now();
    await storedKnock(s, t0 + 30 * MIN, { role: "coder", by: "coder@laptop", text: "старый таймер", to: "coder@laptop" });
    await fire(s.env, s.fleet, outside(s), t0 + 31 * MIN);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: ["— ты просила разбудить: старый таймер"] }]);
    // чьё: приёмка w1338 — сессии с прежним описанием зовут роль «через два часа»: срок не теряется молча, а названная замена принимается
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", in: "2h", text: "проверь" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("тикетом: board_do") });
    expect(await act(s, "coder@laptop", { do: "post", to: "coder@laptop", title: "Постучать хозяину доски", in: "2h", or: "постучать" })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([]);
    // стука себе нет: отказ называет, чем его заменить
    expect(await as(s, "coder@laptop", "role.knock", { in: "20m", text: "проверь" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("тикетом: board_do") });
  });

  // чьё: переезд проекта 23 дек. — первая побудка на новой машине пересказала сессиям все прежние строки их тикетов, а стук себе ушёл другой
  describe("сессия переехала: позывной новый, номер прежний", () => {
    const MOVED = { ...WORKERS[0]!, callsign: "coder@server" }, HEIR = { ...WORKERS[0]!, serial: "s-00000000-0000-4000-8000-000000000009" };
    const said = (s: Stand, to: string) => wakes(s).filter((w) => w.to === to).flatMap((w) => w.lines).join("\n");
    /** Кодер держит тикет и уже слышал строку «первая»; add — ещё строка в него словом человека: строка соседа ждала бы такта, а эта будит сразу. */
    async function heard() {
      const { s } = await shop();
      expect((await apply(s)).ok).toBe(true);
      const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены"), add = async (line: string) => expect((await s.ask("board.do", { project: "site", do: "add", ticket: id, line })).ok).toBe(true);
      expect((await act(s, "coder@laptop", { do: "take", ticket: id })).ok).toBe(true);
      wakes(s);
      await add("первая");
      expect(said(s, "coder@laptop")).toContain("первая");
      return { s, id, add, seat: (row: SessionRow) => void (s.state.sessions = [row, ...WORKERS.slice(1)]) };
    }

    it("сказанное на прежней машине не пересказывается", async () => {
      const { s, add, seat } = await heard();
      seat(MOVED);
      await add("вторая");
      const got = said(s, MOVED.callsign);
      expect(got).toContain("вторая");
      expect(got).not.toContain("первая");
    });

    it("новый работник под прежним именем продолжает с места прежнего", async () => {
      const { s, id, add, seat } = await heard();
      seat(HEIR);
      expect((await act(s, HEIR.callsign, { do: "take", ticket: id })).ok).toBe(true);
      wakes(s);
      await add("вторая");
      const got = said(s, HEIR.callsign);
      expect(got).toContain("вторая");
      expect(got).not.toContain("первая");
    });

    it("новая машина отказала — отметка вернулась на место: следующая побудка говорит несказанное, и только его", async () => {
      const { s, add, seat } = await heard(), answer = s.state.answer;
      seat(MOVED);
      s.state.answer = (f) => (f.type === "role.wake" ? fail(f.id!, "open_failed", "не поднялась") : answer(f));
      await add("вторая");
      s.state.answer = answer;
      wakes(s);
      await add("третья");
      const got = said(s, MOVED.callsign);
      expect(["первая", "вторая", "третья"].filter((x) => got.includes(x))).toEqual(["вторая", "третья"]);
    });

    it("отложенный стук себе приходит ей, а не соседу по роли", async () => {
      const { s, seat } = await heard();
      await storedKnock(s, Date.now() + 20 * MIN, { role: "coder", by: "coder@laptop", to: "coder@laptop", serial: MOVED.serial, text: "проверь выкладку" });
      seat(MOVED);
      await fire(s.env, s.fleet, outside(s), Date.now() + 21 * MIN);
      expect(wakes(s).filter((w) => w.lines.some((l) => l.includes("проверь выкладку"))).map((w) => [w.to, w.lines.filter((l) => l.includes("проверь"))])).toEqual([[MOVED.callsign, ["— ты просила разбудить: проверь выкладку"]]]);
    });
  });

  // чьё: закреплённое «Роль будят будильники и её условия» — «десять срабатываний — одна побудка»; находка 11 дек.: повтор по ключу будил каждый раз
  it("три повтора события по ключу о свободном тикете — одна побудка с последним счётчиком", async () => {
    const { s } = await shop();
    await apply(s);
    const url = ((await s.ask("hook.url", { project: "site", name: "ci" })).result as { url: string }).url;
    const alarm = (await (await hook(s, url, { key: "nightly", text: "ночная сборка упала" })).json<{ id: string }>()).id;
    expect(wakes(s).flatMap((w) => w.lines)).toEqual([expect.stringContaining(`новый на доске «Проблемы»: ${alarm}`)]);
    for (let n = 0; n < 3; n++) await hook(s, url, { key: "nightly", text: "ночная сборка упала" });
    expect(wakes(s)).toEqual([]);
    expect(await ticket(s, alarm)).toMatchObject({ count: 4 });
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    const got = wakes(s);
    expect(got).toHaveLength(1);
    expect(got[0]!.lines.filter((l) => l.includes("повтор"))).toEqual([expect.stringContaining(`свободный ${alarm} «ночная сборка упала»: .hooks — повтор 4`)]);
  });

  // чьё: находка совета о выкладке на прод 11 дек. — первая побудка не дошла, а повтор роль уже не будил: у роли без таймера тикет лежал
  it("первая побудка о свободном тикете не дошла — повтор события будит роль; дошла — следующий повтор копится", async () => {
    const { s } = await shop();
    await apply(s);
    const url = ((await s.ask("hook.url", { project: "site", name: "ci" })).result as { url: string }).url;
    const answer = s.state.answer;
    s.state.answer = (f) => (f.id && f.type === "role.wake" ? fail(f.id, "offline", "машина не на связи") : answer ? answer(f) : null);
    const alarm = (await (await hook(s, url, { key: "nightly", text: "ночная сборка упала" })).json<{ id: string }>()).id;
    s.state.answer = answer;
    wakes(s);
    await hook(s, url, { key: "nightly", text: "ночная сборка упала" });
    expect(wakes(s).flatMap((w) => w.lines)).toEqual(expect.arrayContaining([expect.stringContaining(`новый на доске «Проблемы»: ${alarm}`)]));
    await hook(s, url, { key: "nightly", text: "ночная сборка упала" });
    expect(wakes(s)).toEqual([]);
  });

  // чьё: приёмка code-design-4 10 дек. — будят одного свободного: новость о свободном тикете не уходит занятому держателю вместе с его событием
  it("исход запроса занятому держателю — без нового на досках: новый свободный тикет следующим тактом получает свободный работник", async () => {
    const { s } = await shop();
    expect((await apply(s)).ok).toBe(true);
    const held = await post(s, "coder@laptop", "Бот стоит у двери арены", { links: ["team/site#12", "team/site#99"] });
    await act(s, "coder@laptop", { do: "take", ticket: held });
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    busy(s, "coder@laptop");
    const fresh = await post(s, "move-owner@laptop", "Сборка падает на Windows");
    wakes(s);
    expect(await github(s, 12, true)).toBe(200);
    const first = wakes(s);
    expect(first.map((x) => x.to)).toEqual(["coder@laptop"]);
    expect(first[0]!.lines.filter((l) => l.includes(fresh))).toEqual([]);
    await fire(s.env, s.fleet, outside(s), Date.now() + 60 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder-2@laptop", lines: [`— новый на доске «Проблемы»: ${fresh} «Сборка падает на Windows» — от move-owner@laptop`] }]);
  });
});

// чьё: слово владельца 16 дек. («проблема что версия апдейтится… нужна возможность закреплять память и роли за последней моделью семейства
// в мастерской») и секция «Роль называет семейство — работник на последней версии» дизайна «Семейство модели»; номера — эталоны дизайна
describe("мастерская: роль называет семейство модели", () => {
  const CATALOG = "https://api.anthropic.com/v1/models";
  /** Мастерская, чьи роли называют модель словами; каталог Claude в сети стенда — list: что провайдер отдаёт сейчас, null — не отвечает. */
  async function family(model: string, list: { ids: string[] | null }, owner = model) {
    const role = { ...ROLE, model };
    const got = await shop({ ...DEF, roles: { coder: { ...role, size: 2 }, "move-owner": { ...role, model: owner, title: "Хозяин движения", duties: "Доска проблем не стареет" } } }, []);
    const { s } = got, net = s.state.net;
    s.state.net = (url, init) => (!url.startsWith(CATALOG) ? net(url, init) : list.ids ? Response.json({ data: list.ids.map((id) => ({ id })) }) : new Response("перегружен", { status: 529 }));
    await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-a" });
    return got;
  }
  const asked = (s: Stand) => s.seen.net.filter((n) => n.url.startsWith(CATALOG)).length;
  const models = (s: Stand, type: string) => sent(s, type).map((f) => [f.name ?? f.spec?.name, f.spec?.model]);

  it("5 · роль opus: работники открыты на последнем Opus каталога; в каталоге появилась 5.6 — побудка несёт документ с ней; каталог спрошен раз на проход", async () => {
    const list = { ids: ["claude-opus-4-5-20251101", "claude-opus-5", "claude-opus-5-5", "claude-fable-5-2", "claude-opus-mini-7"] };
    const { s } = await family("opus", list);
    expect(await apply(s)).toMatchObject({ ok: true, result: { opened: ["coder@laptop", "coder-2@laptop", "move-owner@laptop"], failed: [] } });
    expect(models(s, "session.open")).toEqual([["coder", "claude-opus-5-5"], ["coder-2", "claude-opus-5-5"], ["move-owner", "claude-opus-5-5"]]);
    // три работника двух ролей одного провайдера — один вопрос каталогу
    expect(asked(s)).toBe(1);
    s.state.sessions = WORKERS;
    list.ids.push("claude-opus-5-6");
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" })).toMatchObject({ ok: true });
    expect(models(s, "role.wake")).toEqual([[expect.stringMatching(/^coder/), "claude-opus-5-6"]]);
    expect(asked(s)).toBe(2);
  });

  // чьё: просьба ведущей проекта 23 дек. — новый Claude Code пускает Opus 5.6 на среднем усилии, уровень должна называть роль, а не рука
  describe("усилие — полем роли", () => {
    const LEVELS = ["low", "medium", "high"];
    /** Роли на семействе opus, у кодера — уровень effort; каталог называет уровни моделей ids. */
    async function leveled(effort: string | undefined, ids: string[]) {
      const got = await family("opus", { ids: [] }), { s, repo } = got, net = s.state.net;
      const can = Object.fromEntries(LEVELS.map((l) => [l, { supported: true }]));
      s.state.net = (url, init) => (url.startsWith(CATALOG) ? Response.json({ data: ids.map((id) => ({ id, capabilities: { effort: { supported: true, ...can, max: { supported: false } } } })) }) : net(url, init));
      const def = JSON.parse(repo.files[FILE]!) as { roles: Record<string, object> };
      repo.files[FILE] = JSON.stringify({ ...def, roles: { ...def.roles, coder: { ...def.roles.coder, ...(effort ? { effort } : {}) } } });
      return got;
    }
    const worker = (o: object) => WORKERS.map((r) => ({ ...r, spec: { ...r.spec, key: "claude", model: "claude-opus-5-5", ...o } }));

    it("новый работник открыт с уровнем роли; роль без уровня — без него; уровня у модели нет — определение не принято, отказ называет её уровни", async () => {
      const { s, repo } = await leveled("high", ["claude-opus-5-5"]);
      expect(await apply(s)).toMatchObject({ ok: true, result: { failed: [] } });
      expect(sent(s, "session.open").map((f) => [f.spec?.name, f.spec?.effort])).toEqual([["coder", "high"], ["coder-2", "high"], ["move-owner", undefined]]);
      repo.files[FILE] = repo.files[FILE]!.replace('"high"', '"max"');
      const r = await apply(s);
      expect(r).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("roles.coder.effort: у claude-opus-5-5 уровни: low, medium, high — max нет") });
    });

    // чьё: дизайн «Единый API», «Вторая пачка», кусок 3 (вердикт архитектора 24 дек.) — уровень живому, как и модель, ставит машина
    it("побудка несёт в документе модель и уровень роли; сама служба живого не правит; у роли без уровня его нет и в документе", async () => {
      const { s } = await leveled("high", ["claude-opus-5-5", "claude-opus-5-6"]);
      await apply(s);
      s.state.sessions = worker({ model: "claude-opus-5-6", effort: "low" });
      s.seen.delivered.length = 0;
      await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" });
      await as(s, "coder@laptop", "role.knock", { role: "move-owner", text: "посмотри" });
      expect(sent(s, "role.wake").map((f) => [f.spec?.model, f.spec?.effort])).toEqual([["claude-opus-5-6", "high"], ["claude-opus-5-6", undefined]]);
      expect(sent(s, "session.update")).toEqual([]);
    });

    it("у линии Antigravity уровень — модель линии: параметра в документе нет; уровня у линии нет — отказ", async () => {
      const list = ["high", "low"].map((level) => ({ id: `gemini-4-neon-${level}`, line: { name: "Neon", level } }));
      const role = (r: object) => exact({ models: new Map([["gemini", Promise.resolve(list)]]) } as never, { key: "gemini", model: "neon", ...r });
      expect(await role({ effort: "low" })).toEqual({ model: "gemini-4-neon-low", effort: undefined });
      expect(await role({ model: "gemini-4-neon-high", effort: "low" })).toEqual({ model: "gemini-4-neon-low", effort: undefined });
      expect(await role({ model: "gemini-4-neon-high", effort: "max" })).toMatchObject({ bad: "effort", why: expect.stringContaining("high, low — max нет") });
      expect(await role({ effort: "max" })).toMatchObject({ bad: "model", why: expect.stringContaining("с уровнем max") });
    });
  });

  it("6 · каталог не ответил: определение принято, работники роли-семейства не открыты с причиной, живого побудка будит без документа; роль с точным именем версии каталога не ждёт", async () => {
    const { s } = await family("opus", { ids: null }, "claude-opus-5-5");
    const r = await apply(s);
    expect(r).toMatchObject({ ok: true, result: { opened: ["move-owner@laptop"] } });
    expect((r.result as { failed: { worker: string; why: string }[] }).failed.map((f) => [f.worker, f.why.includes("каталог claude не ответил")])).toEqual([["coder@laptop", true], ["coder-2@laptop", true]]);
    expect(models(s, "session.open")).toEqual([["move-owner", "claude-opus-5-5"]]);
    s.state.sessions = WORKERS;
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" })).toMatchObject({ ok: true });
    expect(sent(s, "role.wake").map((f) => "spec" in f)).toEqual([false]);
    // точное имя держит версию: побудка несёт документ с ним
    expect(await as(s, "coder@laptop", "role.knock", { role: "move-owner", text: "посмотри" })).toMatchObject({ ok: true });
    expect(sent(s, "role.wake").map((f) => f.spec?.model)).toEqual([undefined, "claude-opus-5-5"]);
  });

  // чьё: совет о сборке 112 (16 дек.), находки 1 и 2
  it("ответ каталога оборвался на чтении: побудка ушла без документа, строки работника не потеряны; одна версия записана в каталоге дважды — берётся короткое имя", async () => {
    const list: { ids: string[] | null } = { ids: ["claude-opus-5", "claude-opus-5-5-20260301", "claude-opus-5-5"] };
    const { s } = await family("opus", list);
    expect(await apply(s)).toMatchObject({ ok: true, result: { failed: [] } });
    expect(models(s, "session.open").map((m) => m[1])).toEqual(["claude-opus-5-5", "claude-opus-5-5", "claude-opus-5-5"]);
    // чьё: совет о сборке 113, находка «а» — короткого имени нет, два имени с датой: берётся поздняя дата
    list.ids = ["claude-opus-5-5-20260301", "claude-opus-5-5-20260915", "claude-opus-5"];
    s.seen.delivered.length = 0;
    expect(await apply(s)).toMatchObject({ ok: true, result: { failed: [] } });
    expect([...new Set(models(s, "session.open").map((m) => m[1]))]).toEqual(["claude-opus-5-5-20260915"]);
    s.state.sessions = WORKERS;
    const net = s.state.net;
    s.state.net = (url, init) => (url.startsWith(CATALOG) ? new Response(new ReadableStream({ start: (c) => c.error(new Error("обрыв")) })) : net(url, init));
    s.seen.delivered.length = 0;
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" })).toMatchObject({ ok: true });
    expect(sent(s, "role.wake").map((f) => ["spec" in f, f.text!.includes("есть работа")])).toEqual([[false, true]]);
  });

  it("слова роли подошли моделям разных семейств или не подошли ни одной: определение не принято, отказ называет роль и подошедшие", async () => {
    const { s, repo } = await family("opus", { ids: ["claude-opus-high-5-5", "claude-opus-low-5-5", "claude-fable-5-2"] });
    const r = await apply(s);
    expect(r).toMatchObject({ ok: false, error: "bad_workshop" });
    expect((r as { why: string }).why).toContain("roles.coder.model: словам «opus» в каталоге claude подошли модели разных семейств: claude-opus-high-5-5, claude-opus-low-5-5 — уточните слова");
    repo.files[FILE] = repo.files[FILE]!.replaceAll('"opus"', '"sol"');
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("roles.coder.model: словам «sol» в каталоге claude не подошла ни одна модель") });
    expect(sent(s, "session.open")).toEqual([]);
    repo.files[FILE] = repo.files[FILE].replaceAll('"sol"', '"opus-high"');
    expect(await apply(s)).toMatchObject({ ok: true, result: { failed: [] } });
    expect(models(s, "session.open").map((m) => m[1])).toEqual(["claude-opus-high-5-5", "claude-opus-high-5-5", "claude-opus-high-5-5"]);
  });
});
