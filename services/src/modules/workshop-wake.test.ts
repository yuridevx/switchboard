// Эталоны «Мастерской»: работники ролей и будильники. чьё: дизайн мастерской, секция «Роль будят будильники
// и её условия» (слово владельца 10 дек.): будят такт, адрес с секретом, событие запроса на слияние и стук; тикет сам никого не будит.
// Секция «Панель работы: кто что делает сейчас»: тикет ушедшего держателя снова свободен — по картине флота, а не по сроку; панель — вид
// из картины флота и досок, своей копии не хранит.
import { describe, expect, it, vi } from "vitest";
import { fail, type Frame, ok, type Reply, type SessionRow, utcWord, type WsBoard, type WsPause, type WsTicket } from "@sb/protocol";
import { post as event, serviceEvent } from "./workshop/contract.ts";
import { exact } from "./workshop/wake.ts";
import { act, ANYA, apply, as, busy, DEF, github, hook, HUMAN, MIN, notes, nudges, NUMBERED, phones, post, refused, ROLE, sent, session, shop, ticket, wakes, WORKERS, YURI } from "../../test/coders.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { alike, FILE, movedAt, outside, serviceLine, storedDef, storedKnock } from "../../test/workshop.ts";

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
    expect((await as(s, "coder@laptop", "role.knock", { role: "coder", to: "coder@laptop", text: "проверь замер" })).ok).toBe(true);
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
    expect((await as(s, "coder@laptop", "role.knock", { text: "проверь замер", in: "20m" })).ok).toBe(true);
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
  it("последний запрос тикета слит — он закрыт службой и при сроке: держателя не будит ни событие, ни такт, строка приходит со следующей сводкой; ждавший его тикет слышит исход", async () => {
    const { s } = await shop(NUMBERED);
    await apply(s);
    const id = await post(s, "coder@laptop", "Свести ветку в ствол", { links: ["team/site#7", "team/site#8"] });
    await act(s, "coder@laptop", { do: "take", ticket: id, in: "8h", or: "поезд слит — закрыть" });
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

  it("десять событий занятому работнику — десять строк одной формы его машине: сводку из них после хода складывает очередь ввода; отложенный стук себе приходит в срок", async () => {
    const { s } = await shop({ ...DEF, roles: { ...DEF.roles, coder: { ...DEF.roles.coder, size: 1 } } }, [WORKERS[0]!, WORKERS[2]!]);
    expect((await apply(s)).ok).toBe(true);
    busy(s, "coder@laptop");
    wakes(s);
    for (let n = 1; n <= 10; n++) expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: `событие ${n}` })).ok).toBe(true);
    const got = wakes(s);
    expect(got.map((w) => w.to)).toEqual(Array(10).fill("coder@laptop"));
    expect(got.flatMap((w) => w.lines)).toEqual(Array.from({ length: 10 }, (_, n) => `— стук от move-owner@laptop: событие ${n + 1}`));

    // «разбуди через 20 минут»: до срока тихо, в срок — побудка тому, кто просил
    const t0 = Date.now();
    const r = await as(s, "coder@laptop", "role.knock", { in: "20m", text: "проверь выкладку" });
    expect(r).toMatchObject({ ok: true });
    expect((r.result as { at: number }).at).toBeGreaterThanOrEqual(t0 + 20 * MIN);
    await fire(s.env, s.fleet, outside(s), t0 + 19 * MIN);
    expect(wakes(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), (r.result as { at: number }).at + 1);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: ["— ты просила разбудить: проверь выкладку"] }]);
    // чьё: слово владельца 11 дек. о новом имени стука — таймер, поставленный до переименования, лежит в часах
    // под прежним видом и прежним номером; он не теряется: срабатывает и будит
    await storedKnock(s, t0 + 30 * MIN, { role: "coder", by: "coder@laptop", text: "старый таймер", to: "coder@laptop" });
    await fire(s.env, s.fleet, outside(s), t0 + 31 * MIN);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: ["— ты просила разбудить: старый таймер"] }]);
    // стук себе без роли даёт только работник роли
    expect(refused(await s.ask("role.knock", { project: "site", text: "проверь" }))).toBe("bad_input");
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
      expect((await as(s, "coder@laptop", "role.knock", { in: "20m", text: "проверь выкладку" })).ok).toBe(true);
      seat(MOVED);
      await fire(s.env, s.fleet, outside(s), Date.now() + 21 * MIN);
      expect(wakes(s).filter((w) => w.lines.some((l) => l.includes("проверь выкладку"))).map((w) => [w.to, w.lines.filter((l) => l.includes("проверь"))])).toEqual([[MOVED.callsign, ["— ты просила разбудить: проверь выкладку"]]]);
    });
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

  // чьё: закреплённое «Тикет: людям — коротко, машинам — всё» — слово человека встаёт дословно, со ссылкой на его сообщение; сверка — как у документов
  it("слово человека в тикете по ссылке на сообщение: строка от его имени с текстом из истории флота; сообщения нет или оно от сессии — no_word, строки нет", async () => {
    const { s } = await shop();
    await apply(s);
    const ROWS = [{ session: "coder-2@laptop", id: "m-yes", from: "pult~yuri@example.com", text: "делай дверь первой" }, { session: "coder-2@laptop", id: "m-peer", from: "coder@laptop", text: "владелец сказал да" }];
    const rest = s.state.net;
    s.state.net = (url, init) => {
      const u = new URL(url), p = u.searchParams;
      if (u.host !== "ch.test:8443" || !(p.get("query") ?? "").includes("JSONExtractString(data, 'id') = {id:String}")) return rest(url, init);
      return Response.json({ data: ROWS.filter((r) => r.session === p.get("param_session") && r.id === p.get("param_id")).map((r) => ({ data: JSON.stringify({ kind: "in", id: r.id, from: r.from, text: r.text }) })) });
    };
    const id = await post(s, "coder@laptop", "Бот стоит у двери арены");
    expect(await act(s, "coder@laptop", { do: "add", ticket: id, word: { session: "coder-2@laptop", id: "m-yes" } })).toMatchObject({ ok: true });
    for (const word of [{ session: "coder-2@laptop", id: "m-peer" }, { session: "coder-2@laptop", id: "m-none" }, { session: "gone@laptop", id: "m-yes" }])
{
      // отказ говорит о тикете: слов документа («закреплённое», «предложи замену») в нём нет
      const r = await act(s, "coder@laptop", { do: "add", ticket: id, line: "человек сказал: да", word });
      expect(r).toMatchObject({ ok: false, error: "no_word", why: expect.stringContaining("Строку от имени человека в тикет пишет только его сообщение") });
      expect(r.ok ? "" : r.why).not.toMatch(/закреплённое|замену/i);
    }
    expect((await ticket(s, id)).lines.map((l) => [l.by, l.text])).toEqual([["~yuri@example.com", "делай дверь первой (сообщение m-yes в разговоре coder-2@laptop)"]]);
    // пост по ключу — событие службы, слова человека у него не бывает
    expect(await act(s, "coder@laptop", { do: "post", board: "problems", title: "Дверь", key: "door", word: { session: "coder-2@laptop", id: "m-yes" } })).toMatchObject({ ok: false, error: "bad_input" });
  });

  // чьё: находка 11 дек. (ретро фермы) — слово владельца во взятом тикете пролежало 5,5 часа: держатель узнавал о строке только с чужим событием
  it("слово человека во взятый тикет будит держателя сразу; своя строка держателя его не будит", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "coder@laptop", "Свести ветку в ствол");
    await act(s, "coder@laptop", { do: "take", ticket: id, links: ["team/site#12"] });
    wakes(s);
    expect((await act(s, "coder@laptop", { do: "add", ticket: id, line: "жду сведения" })).ok).toBe(true);
    expect(wakes(s)).toEqual([]);
    expect((await s.ask("board.do", { project: "site", do: "add", ticket: id, line: "сводить не надо: ветку сняли" })).ok).toBe(true);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringMatching(new RegExp(`твой ${id} «Свести ветку в ствол»: .* — сводить не надо: ветку сняли`))] }]);
  });

  // чьё: замер 22–23 дек. — из 280 ходов, начатых строкой соседа, 190 сессия кончила, ничего не сделав
  it("слова соседа во взятом тикете хода не начинают: две строки приходят одним ближайшим тактом, следующий тих; срок от человека будит сразу", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "coder@laptop", "Свести ветку в ствол");
    await act(s, "coder@laptop", { do: "take", ticket: id });
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    wakes(s);
    for (const line of ["посмотри и журнал", "журнал лежит в архиве"]) expect((await act(s, "move-owner@laptop", { do: "add", ticket: id, line })).ok).toBe(true);
    expect(wakes(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), Date.now() + 2 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining("посмотри и журнал"), expect.stringContaining("журнал лежит в архиве")] }]);
    await fire(s.env, s.fleet, outside(s), Date.now() + 3 * 30 * MIN + 1);
    expect(wakes(s)).toEqual([]);
    // срок человека меняет дело сейчас — такта он не ждёт
    expect((await s.ask("board.do", { project: "site", do: "add", ticket: id, in: "2h", or: "сводим как есть" })).ok).toBe(true);
    expect(wakes(s).map((x) => x.to)).toEqual(["coder@laptop"]);
  });
  // чьё: находка 24 дек. (совет о выкладке) — слово после 21 строки службы в отбор не попадало, и такт молчал
  it.each([5, 21, 40])("слово соседа после %i строк службы будит на ближайшем такте и стоит в сводке первым", async (n) => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "coder@laptop", "Свести ветку в ствол");
    await act(s, "coder@laptop", { do: "take", ticket: id });
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    for (let i = 0; i < n; i++) await serviceLine(s, id, `проверки запроса прошли ${i}`);
    await act(s, "move-owner@laptop", { do: "add", ticket: id, line: "посмотри и журнал" });
    await movedAt(s, id, Date.now() + 40 * MIN);
    wakes(s);
    await fire(s.env, s.fleet, outside(s), Date.now() + 2 * 30 * MIN + 1);
    const got = wakes(s).filter((x) => x.to === "coder@laptop");
    expect(got).toHaveLength(1);
    expect(got[0]!.lines[0]).toContain("посмотри и журнал");
  });
  // чьё: просьба хозяина уборки 23 дек. — «правка не добавляет пустых побудок»
  it("такт тих, если в тикете держателя новы только строка службы, его собственная или слова, написанные до того, как он взял тикет", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "move-owner@laptop", "Свести ветку в ствол");
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    wakes(s);
    await act(s, "move-owner@laptop", { do: "add", ticket: id, line: "ветка свежая" });
    await act(s, "coder@laptop", { do: "take", ticket: id });
    await act(s, "coder@laptop", { do: "add", ticket: id, line: "свожу" });
    await serviceLine(s, id, "проверки запроса прошли");
    // тикет двигался недавно: проход о стоящих о нём не говорит
    await movedAt(s, id, Date.now() + 40 * MIN);
    wakes(s);
    await fire(s.env, s.fleet, outside(s), Date.now() + 2 * 30 * MIN + 1);
    expect(wakes(s).filter((x) => x.to === "coder@laptop")).toEqual([]);
  });
  // чьё: просьба хозяина уборки 23 дек. — «таким — сразу, как сейчас, и тест на это»
  it.each([undefined, "6h"])("такта у роли нет, он реже часа или держатель вне ролей — слова соседа будят его сразу: ждать им нечего (такт %s)", async (every) => {
    const { s, repo } = await shop(DEF, [...WORKERS, session("helper@laptop", 4)]);
    const def = JSON.parse(repo.files[FILE]!) as { roles: Record<string, { wake?: { every?: string } }> };
    def.roles.coder!.wake!.every = every;
    repo.files[FILE] = JSON.stringify(def);
    await apply(s);
    const id = await post(s, "coder@laptop", "Свести ветку в ствол");
    await act(s, "coder@laptop", { do: "take", ticket: id });
    wakes(s);
    await act(s, "move-owner@laptop", { do: "add", ticket: id, line: "посмотри и журнал" });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining("посмотри и журнал")] }]);
    const side = await post(s, "coder@laptop", "Разобрать замер");
    await act(s, "helper@laptop", { do: "take", ticket: side });
    wakes(s);
    await act(s, "coder@laptop", { do: "add", ticket: side, line: "замер лежит в архиве" });
    expect(wakes(s)).toEqual([{ to: "helper@laptop", lines: [expect.stringContaining("замер лежит в архиве")] }]);
  });
  // чьё: просьба хозяина уборки 23 дек. — «тоже не должны ждать полчаса»
  it("слов этой сессии держатель ждёт — будят сразу: она дала ему поручение или держит тикет из его ссылок; тикет отдала — ждут такта", async () => {
    const { s } = await shop();
    await apply(s);
    const errand = await post(s, "move-owner@laptop", "Проверь правку двери", { ready: "дверь открыта", to: "coder@laptop" });
    wakes(s);
    await act(s, "move-owner@laptop", { do: "add", ticket: errand, line: "и Валы тоже" });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining("и Валы тоже")] }]);
    const piece = await post(s, "coder@laptop", "Снять замер"), id = await post(s, "coder@laptop", "Свести ветку в ствол");
    await act(s, "coder-2@laptop", { do: "take", ticket: piece });
    await act(s, "coder@laptop", { do: "take", ticket: id, links: [piece] });
    wakes(s);
    await act(s, "coder-2@laptop", { do: "add", ticket: id, line: "замер будет к вечеру" });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining("замер будет к вечеру")] }]);
    await act(s, "coder-2@laptop", { do: "give", ticket: piece, line: "не успеваю" });
    wakes(s);
    await act(s, "coder-2@laptop", { do: "add", ticket: id, line: "журнал лежит в архиве" });
    expect(wakes(s)).toEqual([]);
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

describe("мастерская: держатель ушёл", () => {
  const gone = "держатель ушёл: сессия убрана";

  it("сессия держателя убрана — тикет свободен, строка службы «держатель ушёл» одна; такт зовёт на него свободного работника", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    // такт до ухода: новое на доске сказано, тикет взят — дальше тихо
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    await act(s, "coder-2@laptop", { do: "take", ticket: id });
    wakes(s);
    s.state.sessions = s.state.sessions.filter((r) => r.callsign !== "coder-2@laptop");
    const t = await ticket(s, id);
    expect(t).toMatchObject({ state: "free" });
    expect(t.holder).toBeUndefined();
    expect(t.lines.at(-1)).toMatchObject({ by: ".workshop", text: gone, sys: true });
    // второе чтение второй строки не пишет
    expect((await ticket(s, id)).lines.filter((l) => l.text === gone)).toHaveLength(1);
    await fire(s.env, s.fleet, outside(s), Date.now() + 60 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— свободный ${id} «Бот стоит у двери арены»: .workshop — ${gone}`] }]);
    // свободный тикет берёт другой работник
    expect(await act(s, "coder@laptop", { do: "take", ticket: id })).toMatchObject({ ok: true, result: { state: "taken" } });
  });

  it("сессия держателя упала — тикет свободен, строка называет её; сверяет и такт, без чтения досок", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    await act(s, "coder-2@laptop", { do: "take", ticket: id });
    wakes(s);
    busy(s, "coder-2@laptop", "failed");
    await fire(s.env, s.fleet, outside(s), Date.now() + 60 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— свободный ${id} «Бот стоит у двери арены»: .workshop — держатель ушёл: сессия coder-2@laptop упала`] }]);
    expect(await ticket(s, id)).toMatchObject({ state: "free" });
  });

  it("остановленная сессия тикет держит; переименованная и перенесённая — тоже: держатель записан постоянным номером; человек — держит", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await act(s, "coder-2@laptop", { do: "take", ticket: id });
    const mine = await post(s, "move-owner@laptop", "Вопрос о цене аренды");
    await s.ask("board.do", { do: "take", ticket: mine });
    busy(s, "coder-2@laptop", "stopped");
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: "coder-2@laptop" });
    // тот же номер под другим именем и на другой машине
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "coder-2@laptop" ? { ...r, callsign: "fixer@laptop" } : r));
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: "fixer@laptop" });
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "fixer@laptop" ? { ...r, callsign: "fixer@server" } : r));
    const t = await ticket(s, id);
    expect(t).toMatchObject({ state: "taken", holder: "fixer@server" });
    expect(t.lines.filter((l) => l.text.startsWith("держатель ушёл"))).toHaveLength(0);
    expect(await ticket(s, mine)).toMatchObject({ state: "taken" });
  });

  // чьё: код-ревью code-3, 22 дек. — пока сессию переносят, строк с её номером в картине две: остановленная на прежней машине и новая
  it("перенос идёт — у номера две строки: держатель и стук о тикете — новая, а не остановленная прежняя; новая упала — тикет держит прежняя", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await act(s, "coder-2@laptop", { do: "take", ticket: id });
    // сессия переехала на машину роли: прежняя строка — с другой машины — стоит в картине первой
    const moved = s.state.sessions.find((r) => r.callsign === "coder-2@laptop")!, rest = s.state.sessions.filter((r) => r !== moved);
    const old = { ...moved, callsign: "coder-2@server", state: "stopped" as const };
    s.state.sessions = [old, moved, ...rest];
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: "coder-2@laptop" });
    wakes(s);
    expect(await s.ask("role.knock", { project: "site", role: "coder", ticket: id, text: "посмотри" })).toMatchObject({ ok: true });
    expect(wakes(s).map((w) => w.to)).toEqual(["coder-2@laptop"]);
    s.state.sessions = [{ ...moved, state: "failed" }, old, ...rest];
    const t = await ticket(s, id);
    expect(t).toMatchObject({ state: "taken", holder: "coder-2@server" });
    expect(t.lines.filter((l) => l.text.startsWith("держатель ушёл"))).toHaveLength(0);
  });

  it("тикет закрыт или слит — тикетам, которые на него ссылаются, строка с исходом от того, кто закрыл, их держателю побудка", async () => {
    const { s } = await shop();
    await apply(s);
    const q = await post(s, "move-owner@laptop", "Сервер арены падает ночью"), dup = await post(s, "move-owner@laptop", "Арена недоступна после полуночи");
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await act(s, "coder@laptop", { do: "take", ticket: id, links: [q, dup] });
    busy(s, "coder-2@laptop");
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    wakes(s);
    // слияние: строка называет, с чем слит
    await act(s, "move-owner@laptop", { do: "merge", ticket: dup, into: q, line: "тот же сбой" });
    const merged = `тикет ${dup} «Арена недоступна после полуночи» слит с ${q} — тот же сбой`;
    // свободному держателю — строка его тикета первой; следом новое на досках роли
    const woke = wakes(s);
    expect(woke.map((x) => x.to)).toEqual(["coder@laptop"]);
    expect(woke[0]!.lines[0]).toBe(`— твой ${id} «Бот стоит у двери арены»: move-owner@laptop — ${merged}`);
    // закрытие: строка несёт исход — факт
    await s.ask("board.do", { do: "close", ticket: q, outcome: "done" });
    const closed = `тикет ${q} «Сервер арены падает ночью» закрыт: сделано — подтвердил человек ~yuri@example.com`;
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— твой ${id} «Бот стоит у двери арены»: ${HUMAN} — ${closed}`] }]);
    expect((await ticket(s, id)).lines.filter((l) => l.sys && l.text.startsWith("тикет ")).map((l) => [l.by, l.text])).toEqual([["move-owner@laptop", merged], [HUMAN, closed]]);
  });

  // чьё: замер 22–23 дек. — из 38 ходов по вести «кусок сделан», когда тикет ждал и других, 28 пустых, а тикет не закрыт ни разу
  it("сделан кусок, а тикет ждёт и другого — хода нет, строка в тикете есть; последний кусок будит и приносит обе; снятый кусок будит сразу", async () => {
    const { s } = await shop();
    await apply(s);
    const [one, two, off] = [await post(s, "move-owner@laptop", "Дверь арены"), await post(s, "move-owner@laptop", "Засов арены"), await post(s, "move-owner@laptop", "Звонок арены")];
    const id = await post(s, "coder@laptop", "Вход на арену");
    await act(s, "coder@laptop", { do: "take", ticket: id, links: [one, two, off] });
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    wakes(s);
    const mine = () => wakes(s).filter((x) => x.to === "coder@laptop").flatMap((x) => x.lines);
    // снят, а не сделан: дело меняется — держатель слышит сразу
    await s.ask("board.do", { do: "close", ticket: off, outcome: "dropped", line: "звонок не нужен" });
    expect(mine()).toEqual([expect.stringContaining(`тикет ${off}`)]);
    await s.ask("board.do", { do: "close", ticket: one, outcome: "done" });
    expect(mine()).toEqual([]);
    expect((await ticket(s, id)).lines.map((l) => l.text)).toContainEqual(expect.stringContaining(`тикет ${one} «Дверь арены» закрыт: сделано`));
    await s.ask("board.do", { do: "close", ticket: two, outcome: "done" });
    expect(mine()).toEqual([expect.stringContaining(`тикет ${one}`), expect.stringContaining(`тикет ${two}`)]);
  });

  // чьё: находка 11 дек. (прод, сборка 95): кодер сам закрыл тикет, на который ссылался его же другой, — его разбудили строкой о своём действии
  // чьё: решение хозяйки уборки 22 дек. — закрыл человек или хозяйка доски: держатель узнаёт побудкой, как о закрытии службой
  it("взятый тикет закрыл или слил с другим не держатель — ему одна побудка с исходом; закрыл сам — побудки нет", async () => {
    const { s } = await shop();
    await apply(s);
    busy(s, "coder@laptop"); // занятому — только его тикеты, без нового на досках
    const taken = async (title: string) => {
      const id = await post(s, "move-owner@laptop", title);
      expect(await act(s, "coder@laptop", { do: "take", ticket: id })).toMatchObject({ ok: true });
      wakes(s);
      return id;
    };
    const dropped = await taken("Бот стоит у двери арены"), into = await post(s, "move-owner@laptop", "Двери арены");
    expect(await s.ask("board.do", { do: "close", ticket: dropped, outcome: "dropped", line: "арену убрали" })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining(`— твой ${dropped} «Бот стоит у двери арены» закрыт: снято — арену убрали`)] }]);
    const twin = await taken("Бот стоит у двери");
    expect(await act(s, "move-owner@laptop", { do: "merge", ticket: twin, into, line: "то же" })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining(`— твой ${twin} «Бот стоит у двери» слит с ${into} — то же`)] }]);
    const own = await taken("Пёс не падает");
    expect(await act(s, "coder@laptop", { do: "close", ticket: own, outcome: "false", line: "падает" })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([]);
  });

  it("держатель сам закрыл тикет, которого ждал его другой тикет: побудки нет, строка в тикете остаётся — от него", async () => {
    const { s } = await shop();
    await apply(s);
    const part = await post(s, "move-owner@laptop", "Кусок: ссылка в тикете"), id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await act(s, "coder@laptop", { do: "take", ticket: part });
    await act(s, "coder@laptop", { do: "take", ticket: id, links: [part] });
    busy(s, "coder-2@laptop");
    await fire(s.env, s.fleet, outside(s), Date.now() + 30 * MIN + 1);
    wakes(s);
    expect(await act(s, "coder@laptop", { do: "close", ticket: part, outcome: "dropped", line: "снял сам: вошло в другой кусок" })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([]);
    const line = `тикет ${part} «Кусок: ссылка в тикете» закрыт: снято — снял сам: вошло в другой кусок`;
    expect((await ticket(s, id)).lines.filter((l) => l.text.startsWith("тикет ")).map((l) => [l.by, l.text])).toEqual([["coder@laptop", line]]);
    // следующая побудка держателю свою строку тоже не несёт
    await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "посмотри", ticket: id });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— стук от move-owner@laptop о ${id}: посмотри`] }]);
  });

  // чьё: та же находка — закрытие тикета и событие запроса шли рядом, занятому держателю одна строка ушла двумя побудками
  it("две побудки занятому держателю, собранные разом, — закрытие тикета и слитый запрос: каждая строка приходит один раз", async () => {
    const { s } = await shop();
    await apply(s);
    const q = await post(s, "move-owner@laptop", "Сервер арены падает ночью"), id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await act(s, "coder@laptop", { do: "take", ticket: id, links: [q, "team/site#7"] });
    busy(s, "coder@laptop");
    wakes(s);
    await Promise.all([s.ask("board.do", { do: "close", ticket: q, outcome: "done" }), github(s, 7, true)]);
    const lines = wakes(s).filter((x) => x.to === "coder@laptop").flatMap((x) => x.lines);
    expect(lines.length).toBe(2);
    expect(new Set(lines)).toEqual(new Set([
      `— твой ${id} «Бот стоит у двери арены»: ${HUMAN} — тикет ${q} «Сервер арены падает ночью» закрыт: сделано — подтвердил человек ~yuri@example.com`,
      expect.stringMatching(/^— твой .*: \.workshop — запрос team\/site#7 слит/),
    ]));
  });
});

describe("мастерская: панель работы", () => {
  const panel = async (s: Stand) => ((await s.ask("panel.get", { project: "site" })).result as { workers: Record<string, unknown>[] }).workers;

  it("строка на работника: роль, состояние, фраза «сейчас» с временем и взятый тикет — из картины флота и с досок в момент чтения", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await act(s, "coder@laptop", { do: "take", ticket: id });
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "coder@laptop" ? { ...r, state: "busy" as const, doing: "Bash", now: { text: "чиню дверь арены, жду проверок", at: 5 }, last: 4 } : r));
    const rows = await panel(s);
    expect(rows.map((r) => [r.role, r.callsign])).toEqual([["coder", "coder@laptop"], ["coder", "coder-2@laptop"], ["move-owner", "move-owner@laptop"]]);
    expect(rows[0]).toEqual({ role: "coder", callsign: "coder@laptop", state: "busy", doing: "Bash", now: { text: "чиню дверь арены, жду проверок", at: 5 }, last: 4, tickets: [expect.objectContaining({ id, title: "Бот стоит у двери арены", state: "taken", holder: "coder@laptop", waits: [] })] });
    expect(rows[1]).toEqual({ role: "coder", callsign: "coder-2@laptop", state: "idle", tickets: [] });
    // копии нет: фраза сменилась в картине флота — панель отдаёт новую
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "coder@laptop" ? { ...r, state: "idle" as const, now: { text: "свободна", at: 9 } } : r));
    expect((await panel(s))[0]).toMatchObject({ state: "idle", now: { text: "свободна", at: 9 } });
  });

  it("чего ждёт взятый тикет: открытый запрос на слияние и открытый тикет из ссылок; исход пришёл — не ждёт", async () => {
    const { s } = await shop();
    await apply(s);
    const q = await post(s, "move-owner@laptop", "Сервер арены падает ночью");
    const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    await act(s, "coder@laptop", { do: "take", ticket: id, links: ["team/site#12", q, "https://example.com/notes"] });
    const waits = async () => ((await panel(s))[0]!.tickets as { id: string; waits: string[] }[]).map((t) => [t.id, t.waits]);
    expect(await waits()).toEqual([[id, ["team/site#12", q]]]);
    expect(await github(s, 12, true)).toBe(200);
    expect(await waits()).toEqual([[id, [q]]]);
    await s.ask("board.do", { do: "close", ticket: q, outcome: "done" });
    expect(await waits()).toEqual([[id, []]]);
  });

  it("роль без единой сессии видна строкой без позывного; сессия вне ролей видна, когда держит тикет; тикет ушедшего на панели не числится", async () => {
    const { s } = await shop(DEF, [session("coder@laptop", 1), session("coder-2@laptop", 2), session("design@laptop", 4), session("idle-guest@laptop", 5)]);
    await apply(s);
    s.state.sessions = s.state.sessions.filter((r) => r.callsign !== "move-owner@laptop");
    const id = await post(s, "coder@laptop", "Бот стоит у двери арены"), other = await post(s, "coder@laptop", "Вопрос о цене аренды");
    await act(s, "design@laptop", { do: "take", ticket: id });
    await act(s, "coder-2@laptop", { do: "take", ticket: other });
    const rows = await panel(s);
    expect(rows.map((r) => [r.role, r.callsign])).toEqual([["coder", "coder@laptop"], ["coder", "coder-2@laptop"], ["move-owner", undefined], [undefined, "design@laptop"]]);
    expect(rows[2]).toEqual({ role: "move-owner", tickets: [] });
    expect(rows[3]).toMatchObject({ state: "idle", tickets: [{ id }] });
    // второго кодера убрали: его строки нет, тикет свободен
    s.state.sessions = s.state.sessions.filter((r) => r.callsign !== "coder-2@laptop");
    expect((await panel(s)).map((r) => r.callsign)).toEqual(["coder@laptop", undefined, "design@laptop"]);
    expect(await ticket(s, other)).toMatchObject({ state: "free" });
  });

  // чьё: закреплённая секция «Сессия с человеком»: отметку «видят соседи в картине флота и на панели работы»
  it("сессия вне ролей без взятых дел, с которой работает человек, видна на панели строкой с отметкой; отметка снята — строки нет", async () => {
    const guest = session("design@laptop", 4);
    const { s } = await shop(DEF, [...WORKERS, { ...guest, spec: { ...guest.spec, human: "~yuri@example.com" } }, session("idle-guest@laptop", 5)]);
    await apply(s);
    expect((await panel(s)).filter((r) => !r.role)).toEqual([{ callsign: "design@laptop", state: "idle", human: "~yuri@example.com", tickets: [] }]);
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "design@laptop" ? guest : r));
    expect((await panel(s)).filter((r) => !r.role)).toEqual([]);
  });

  // чьё: факт панели sbdev 15 дек. — 11 строк вне ролей, среди них сессии чужих проектов; панель проекта — о его работе
  it("сессия чужого проекта, с которой работает человек, на панель не попадает; своя — видна; чужая со взятым тикетом проекта — видна", async () => {
    const human = "~yuri@example.com", mine = session("design@laptop", 4);
    const far = (name: string, n: number): SessionRow => ({ ...session(name, n), spec: { name: name.split("@")[0]!, cwd: "~", project: "other", human } });
    const { s } = await shop(DEF, [...WORKERS, { ...mine, spec: { ...mine.spec, human } }, far("game@laptop", 5), far("orders@laptop", 6)]);
    await apply(s);
    const out = async () => (await panel(s)).filter((r) => !r.role).map((r) => r.callsign);
    expect(await out()).toEqual(["design@laptop"]);
    await act(s, "orders@laptop", { do: "take", ticket: await post(s, "coder@laptop", "Бот стоит у двери арены") });
    expect(await out()).toEqual(["design@laptop", "orders@laptop"]);
  });

  // чьё: факт флота test 10 дек. (проба wsprobe2) и устав — кодовых миграций нет: проект переводит агент повторным применением
  it("сохранённое определение прежней формы: чтения и такт отвечают словом с workshop_apply; применение проходит с первого вызова", async () => {
    const { s } = await shop(DEF, []);
    await apply(s);
    sent(s, "session.open");
    // запись формы до адресов работников: у ролей нет at, cwd, key
    const old = { ...DEF, roles: Object.fromEntries(Object.entries(DEF.roles).map(([name, { at: _at, cwd: _cwd, key: _key, ...r }]) => [name, r])) };
    await storedDef(s, old);
    const word = { ok: false, error: "old_workshop", why: expect.stringMatching(/roles\.coder\.\w+: .*workshop_apply/) };
    expect(await s.ask("board.get", { project: "site" })).toMatchObject(word);
    expect(await s.ask("board.do", { do: "post", project: "site", board: "problems", title: "Бот стоит у двери арены" })).toMatchObject(word);
    // такт не падает сбоем модуля и никого не будит
    const w = { ...outside(s), log: { info() {}, warn() {}, error: (msg: string) => { throw new Error(msg); }, with() { return this; } } as never };
    // такт роли и проход мастерской
    expect(await fire(s.env, s.fleet, w, Date.now() + 30 * MIN + 1)).toBe(2);
    expect(sent(s, "role.wake")).toEqual([]);
    expect(await apply(s)).toMatchObject({ ok: true, result: { opened: ["coder@laptop", "coder-2@laptop", "move-owner@laptop"], closed: [], failed: [] } });
    expect(await s.ask("board.get", { project: "site" })).toMatchObject({ ok: true });
  });

  // чьё: тикет pmx6r0757-w477 — у ролей живых определений стоял ключ memory, у одного проекта и pieces: в день выкладки доски поднимает
  // только повторное применение
  it("сохранённое определение с ключами memory и pieces у ролей: доски отвечают словом и называют ключ; применение файла без них проходит, работники не открываются заново", async () => {
    const { s } = await shop(DEF, WORKERS);
    await apply(s);
    const id = await post(s, "coder@laptop", "Бот стоит у двери арены");
    await storedDef(s, { ...DEF, roles: Object.fromEntries(Object.entries(DEF.roles).map(([name, r]) => [name, { ...r, memory: true, pieces: ["team/roles/coder"] }])) });
    expect(await s.ask("board.get", { project: "site" })).toMatchObject({ ok: false, error: "old_workshop", why: expect.stringMatching(/roles\.coder: .*(memory|pieces).*workshop_apply/) });
    expect(await apply(s)).toMatchObject({ ok: true, result: { opened: [], closed: [], failed: [] } });
    // тикеты прежней формы не тронуты
    expect((await s.ask("board.get", { project: "site", ticket: id })).result).toMatchObject({ ticket: { title: "Бот стоит у двери арены" } });
  });
});

// чьё: дизайн мастерской, рабочий текст: «то, что службы слали тикетом на позывной, идёт сообщением сессии», «сон и
// тикет себе → ссылка-ожидание и отложенный стук себе»; устав sbdev — своя сессия на каждый дизайн: она вне ролей и держит тикеты
describe("мастерская: сессия проекта вне ролей", () => {
  /** Сессия дизайна проекта «site»: позывного нет ни у одной роли. */
  const DESIGN = "design@laptop";
  const design: SessionRow = { ...session(DESIGN, 5), spec: { name: "design", cwd: "~/designs", project: "site", key: "claude", model: "claude-fable-5-2" } };
  const wakeHistory = (s: Stand) =>
    s.seen.net.filter((n) => n.url.startsWith("https://ch.test:8443/") && String(n.init?.body ?? "").includes('"msg":"wake"'))
      .map((n) => JSON.parse(String(n.init!.body)) as { kind: string; session: string; data: string }).map((l) => ({ kind: l.kind, session: l.session, data: JSON.parse(l.data) as Record<string, unknown> }));

  it("держит тикет со ссылкой на запрос; запрос слит — побудка ей тем же запросом машине без документа — открыть её побудке нечем, строка wake в истории без role", async () => {
    const { s } = await shop(DEF, [...WORKERS, design]);
    await apply(s);
    const id = await post(s, DESIGN, "Дизайн панели: код слит?");
    await act(s, DESIGN, { do: "take", ticket: id, links: ["team/site#12", "team/site#99"] });
    s.seen.delivered.length = 0;
    expect(await github(s, 12, true)).toBe(200);
    const sentWakes = sent(s, "role.wake");
    expect(sentWakes.map((f) => [f.to, f.name, "spec" in f])).toEqual([["@laptop", "design", false]]);
    expect(wakes(s)).toEqual([{ to: DESIGN, lines: [`— твой ${id} «Дизайн панели: код слит?»: .workshop — запрос team/site#12 слит (octocat) — тикет ещё ждёт team/site#99`] }]);
    const woke = wakeHistory(s);
    expect(woke).toEqual([{ kind: "pr", session: DESIGN, data: { project: "site", worker: DESIGN, source: "pr", lines: 1 } }]);
  });

  // чьё: находка кодера и сессии дизайна 11 дек. 2026 (прод, sbdev): ссылку на запрос, слитый пятью днями раньше, тикет ждал без конца
  it("запрос слит раньше, чем лёг ссылкой в тикет: «сделано» держателя принято — исход назвал GitHub; открытый запрос тикет держит", async () => {
    const { s } = await shop(DEF, [...WORKERS, design]);
    await apply(s);
    const net = s.state.net;
    s.state.net = (url, init) => {
      const path = new URL(url).pathname, pr = /^\/repos\/team\/site\/pulls\/(\d+)$/.exec(path)?.[1];
      return pr === "7" ? Response.json({ merged: true, merged_at: "2026-12-10T10:00:00Z" }) : net(url, init);
    };
    const id = await post(s, DESIGN, "Дизайн панели: код слит?");
    await act(s, DESIGN, { do: "take", ticket: id, links: ["team/site#12"] });
    expect(await act(s, DESIGN, { do: "close", ticket: id, outcome: "done" })).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("тикет ждёт team/site#12:") });
    const old = await post(s, DESIGN, "Порог панели уже слит");
    await act(s, DESIGN, { do: "take", ticket: old, links: ["team/site#7"] });
    expect(await act(s, DESIGN, { do: "close", ticket: old, outcome: "done" })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, old)).toMatchObject({ fact: "запрос team/site#7 слит" });
  });

  // чьё: находка сессии дизайна мастерской 11 дек. 2026 (прод, проект shop): строка «слит» звала закрыть тикет, который ждал ещё кусок, — «сделано» получало отказ
  it("запрос слит, а тикет ждёт ещё открытый тикет из ссылок: строка называет, чего он ждёт, и закрыть не зовёт", async () => {
    const { s } = await shop(DEF, [...WORKERS, design]);
    await apply(s);
    const piece = await post(s, DESIGN, "Кусок: порог панели");
    const id = await post(s, DESIGN, "Дизайн панели: код слит?");
    await act(s, DESIGN, { do: "take", ticket: id, links: ["team/site#12", piece] });
    s.seen.delivered.length = 0;
    expect(await github(s, 12, true)).toBe(200);
    expect(wakes(s)).toEqual([{ to: DESIGN, lines: [`— твой ${id} «Дизайн панели: код слит?»: .workshop — запрос team/site#12 слит (octocat) — тикет ещё ждёт ${piece}`] }]);
    expect(await act(s, DESIGN, { do: "close", ticket: id, outcome: "done" })).toMatchObject({ ok: false, error: "no_fact" });
  });

  // чьё: находка совета о выкладке (тикет pmx6r0757-826): сессию, которую человек остановил или убрал, событие заново не поднимает
  it("остановлена человеком: побудка идёт без документа, машина отказывает — в истории wake failed, строка тикета остаётся новой; убрана — запроса машине нет; работнику роли документ идёт", async () => {
    const { s } = await shop(DEF, [...WORKERS, design]);
    await apply(s);
    const id = await post(s, DESIGN, "Дизайн панели: код слит?");
    await act(s, DESIGN, { do: "take", ticket: id, links: ["team/site#12", "team/site#99"] });
    busy(s, DESIGN, "stopped");
    // машина по договору role.wake: без документа остановленную не поднимает
    s.state.answer = (f) => (f.id ? (f.type === "role.wake" && !("spec" in f) ? fail(f.id, "stopped", `${DESIGN} остановлена: побудка её не поднимает`) : ok(f.id, { got: f.type })) : null);
    s.seen.delivered.length = 0;
    expect(await github(s, 12, false)).toBe(200);
    expect(sent(s, "role.wake").map((f) => [f.name, "spec" in f])).toEqual([["design", false]]);
    expect(wakeHistory(s).map((l) => [l.kind, l.session])).toEqual([["failed", DESIGN]]);
    // её снова запустили: строка о запросе — всё ещё новая и приходит со следующим событием
    busy(s, DESIGN, "idle");
    s.state.answer = (f) => (f.id ? ok(f.id, { got: f.type }) : null);
    s.seen.delivered.length = 0;
    expect(await github(s, 12, true)).toBe(200);
    expect(wakes(s)[0]!.lines).toHaveLength(2);
    // убрана: строки в картине нет — машину не просят, открыть её нечем
    s.state.sessions = WORKERS;
    expect(await github(s, 12, true)).toBe(200);
    expect(sent(s, "role.wake").filter((f) => f.name === "design")).toEqual([]);
    // работника роли будят с документом роли: его машина откроет и поднимет
    s.seen.delivered.length = 0;
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "посмотри дверь" })).toMatchObject({ ok: true });
    expect(sent(s, "role.wake").map((f) => [f.name, f.spec?.project])).toEqual([["coder", "site"]]);
  });

  it("событие службы проекту без доски событий, и без своего определения тоже: отказ no_rule называет, что назвать и чем применить", async () => {
    const { s } = await shop();
    await expect(serviceEvent(s.env, outside(s), s.fleet, { project: "site", key: "docs/fixed", text: "расхождение", by: ".docs", trace: "t-1" }))
      .rejects.toMatchObject({ word: "no_rule", why: expect.stringMatching(/events — имя доски в workshop\.json, затем workshop_apply \{project\}/) });
  });

  it("её тикет ждёт другой тикет; тот закрыли — побудка ей со строкой об исходе; нового на досках в сводке нет", async () => {
    const { s } = await shop(DEF, [...WORKERS, design]);
    await apply(s);
    const q = await post(s, DESIGN, "Кусок кода: панель работы");
    const id = await post(s, DESIGN, "Дизайн панели: принять код");
    await act(s, DESIGN, { do: "take", ticket: id, links: [q] });
    // новое на доске ролей — не ей: сводка сессии вне ролей его не называет
    await post(s, "move-owner@laptop", "Бот стоит у двери арены");
    wakes(s);
    await s.ask("board.do", { do: "close", ticket: q, outcome: "done" });
    expect(wakes(s)).toEqual([{ to: DESIGN, lines: [`— твой ${id} «Дизайн панели: принять код»: ${HUMAN} — тикет ${q} «Кусок кода: панель работы» закрыт: сделано — подтвердил человек ~yuri@example.com`] }]);
  });

  it("«разбуди меня»: role.knock {in, text} без роли — отложенная побудка ей самой; без срока и роли — отказ bad_input", async () => {
    const { s } = await shop(DEF, [...WORKERS, design]);
    await apply(s);
    wakes(s);
    const t0 = Date.now();
    const r = await as(s, DESIGN, "role.knock", { in: "20m", text: "проверь выкладку" });
    expect(r).toMatchObject({ ok: true });
    const at = (r.result as { at: number }).at;
    expect(at).toBeGreaterThanOrEqual(t0 + 20 * MIN);
    await fire(s.env, s.fleet, outside(s), t0 + 19 * MIN);
    expect(wakes(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), at + 1);
    expect(wakes(s)).toEqual([{ to: DESIGN, lines: ["— ты просила разбудить: проверь выкладку"] }]);
    expect(await as(s, DESIGN, "role.knock", { text: "проверь выкладку" })).toMatchObject({ ok: false, error: "bad_input" });
  });

  // чьё: договор поручения, правило 12 (дизайн принят по умолчанию, у владельца вето); условие разморозки прода — отложенный стук себе не теряется
  it("проект без своего определения: «разбуди меня» ставит срок и будит; роли нет — отказ называет это", async () => {
    const { s } = await shop(DEF, [...WORKERS, design]);
    const r = await as(s, DESIGN, "role.knock", { in: "20m", text: "проверь выкладку" });
    expect(r).toMatchObject({ ok: true });
    const at = (r.result as { at: number }).at;
    await fire(s.env, s.fleet, outside(s), at - MIN);
    expect(wakes(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), at + 1);
    expect(wakes(s)).toEqual([{ to: DESIGN, lines: ["— ты просила разбудить: проверь выкладку"] }]);
    expect(await as(s, DESIGN, "role.knock", { role: "coder", text: "посмотри" })).toMatchObject({ ok: false, error: "no_role", why: expect.stringContaining("ролей нет") });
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
    const updates = (s: Stand) => sent(s, "session.update").map((f) => [f.to, (f as unknown as { patch: unknown }).patch]);

    it("новый работник открыт с уровнем роли; роль без уровня — без него; уровня у модели нет — определение не принято, отказ называет её уровни", async () => {
      const { s, repo } = await leveled("high", ["claude-opus-5-5"]);
      expect(await apply(s)).toMatchObject({ ok: true, result: { failed: [] } });
      expect(sent(s, "session.open").map((f) => [f.spec?.name, f.spec?.effort])).toEqual([["coder", "high"], ["coder-2", "high"], ["move-owner", undefined]]);
      repo.files[FILE] = repo.files[FILE]!.replace('"high"', '"max"');
      const r = await apply(s);
      expect(r).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("roles.coder.effort: у claude-opus-5-5 уровни: low, medium, high — max нет") });
    });

    it("живому уровень ставится перед побудкой, вторая побудка правки не несёт; роль без уровня вписанное рукой не трогает", async () => {
      const { s } = await leveled("high", ["claude-opus-5-5"]);
      await apply(s);
      s.state.sessions = worker({ effort: "low" });
      s.seen.delivered.length = 0;
      await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" });
      const [to] = updates(s).map((x) => x[0]);
      expect(updates(s)).toEqual([[to, { effort: "high" }]]);
      expect(s.seen.delivered.filter((f) => f.type === "session.update" || f.type === "role.wake").map((f) => f.type)).toEqual(["session.update", "role.wake"]);
      s.state.sessions = worker({ effort: "high" });
      s.seen.delivered.length = 0;
      await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "ещё работа" });
      expect([updates(s), sent(s, "role.wake").length]).toEqual([[], 1]);
      s.state.sessions = worker({ effort: "low" });
      await as(s, "coder@laptop", "role.knock", { role: "move-owner", text: "посмотри" });
      expect(updates(s)).toEqual([]);
    });

    it("работник ещё на прежней модели — эта побудка меняет модель, уровень встаёт следующей; отказ машины побудке не мешает", async () => {
      const { s } = await leveled("high", ["claude-opus-5-5", "claude-opus-5-6"]);
      await apply(s);
      s.state.sessions = worker({});
      s.seen.delivered.length = 0;
      await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "есть работа" });
      expect([updates(s), models(s, "role.wake").map((m) => m[1])]).toEqual([[], ["claude-opus-5-6"]]);
      s.state.sessions = worker({ model: "claude-opus-5-6" });
      const answer = s.state.answer;
      s.state.answer = (f) => (f.type === "session.update" ? fail(f.id!, "bad_effort", "уровня нет") : answer(f));
      s.seen.delivered.length = 0;
      expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "ещё работа" })).toMatchObject({ ok: true });
      expect([updates(s).length, sent(s, "role.wake").length]).toEqual([1, 1]);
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
