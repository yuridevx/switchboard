// Эталоны «Мастерской»: держатель тикета — слова ему, его уход, сессия вне ролей. Секция «Панель работы: кто что делает сейчас»: тикет ушедшего
// держателя снова свободен — по картине флота, панель собирается из картины флота и досок, своей копии не хранит.
import { describe, expect, it } from "vitest";
import { fail, ok, type SessionRow } from "@sb/protocol";
import { serviceEvent } from "./workshop/contract.ts";
import { act, apply, as, busy, DEF, github, HUMAN, MIN, post, refused, sent, session, shop, ticket, wakes, WORKERS } from "../../test/coders.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { FILE, movedAt, outside, serviceLine, storedDef } from "../../test/workshop.ts";

describe("мастерская: слова держателю", () => {
  // чьё: владелец, 24 дек. — в тикете смысл его просьбы с контекстом, а не цитата: фраза остаётся в разговоре (page/d-owner-words); форма — тикет
  // pmx6r0757-w1428: за неделю 161 из 290 слов стоили отдельного поиска номера, а две просьбы из трёх остались без слов человека
  it("слово человека в тикете — началом его сообщения: своё без session, чужое — с ним; строка от его имени — смысл словами сессии и ссылка, фразы нет; в ответе — что нашлось; нет такого — no_word, тикета и строки нет", async () => {
    const { s } = await shop();
    await apply(s);
    const ROWS = [{ session: "coder-2@laptop", id: "m-yes", from: "pult~yuri@example.com", text: "Делай дверь первой!" }, { session: "coder-2@laptop", id: "m-peer", from: "coder@laptop", text: "владелец сказал да" }, { session: "coder@laptop", id: "m-own", from: "pult~yuri@example.com", text: `Дверь — ещё раз ${"очень ".repeat(40)}важно` }];
    const rest = s.state.net;
    s.state.net = (url, init) => {
      const u = new URL(url), p = u.searchParams;
      if (u.host !== "ch.test:8443" || !(p.get("query") ?? "").includes("talk IN (SELECT talk")) return rest(url, init);
      return Response.json({ data: ROWS.filter((r) => r.session === p.get("param_session")).map((r) => ({ data: JSON.stringify({ kind: "in", id: r.id, from: r.from, text: r.text }) })) });
    };
    const id = await post(s, "coder@laptop", "Бот стоит у двери арены");
    expect(await act(s, "coder@laptop", { do: "add", ticket: id, word: { session: "coder-2@laptop", text: "делай дверь" } })).toMatchObject({ ok: true, result: { said: { by: "~yuri@example.com", text: "Делай дверь первой!" } } });
    for (const word of [{ session: "coder-2@laptop", text: "владелец сказал да" }, { text: "делай дверь" }, { session: "gone@laptop", text: "делай дверь" }]) {
      // отказ говорит о тикете: слов документа («закреплённое», «предложи замену») в нём нет
      const r = await act(s, "coder@laptop", { do: "add", ticket: id, line: "человек сказал: да", word });
      expect(r).toMatchObject({ ok: false, error: "no_word", why: expect.stringContaining("Строку от имени человека в тикет пишет только его сообщение") });
      expect(r.ok ? "" : r.why).not.toMatch(/закреплённое|замену/i);
    }
    expect((await ticket(s, id)).lines.map((l) => [l.by, l.text])).toEqual([["~yuri@example.com", "слово человека (сообщение m-yes в разговоре coder-2@laptop)"]]);
    // line со словом — его смысл, одной строкой от имени человека; у действия со своей строкой службы — пояснение к ней, как всегда
    const word = { session: "coder-2@laptop", text: "делай дверь" }, MEANT = "Дверь важнее прочего: смотрел, как бот стоит у входа";
    expect(await act(s, "coder@laptop", { do: "add", ticket: id, line: MEANT, word })).toMatchObject({ ok: true });
    expect(await act(s, "coder@laptop", { do: "take", ticket: id, line: "начинаю", word })).toMatchObject({ ok: true });
    expect((await ticket(s, id)).lines.slice(1).map((l) => [l.by, l.text])).toEqual([["~yuri@example.com", `${MEANT} (сообщение m-yes в разговоре coder-2@laptop)`], ["~yuri@example.com", "слово человека (сообщение m-yes в разговоре coder-2@laptop)"], ["coder@laptop", "взял — начинаю"]]);
    expect(JSON.stringify(await ticket(s, id))).not.toContain("Делай дверь первой");
    // у закрытия line — чем кончилось: слова сессии, последними
    expect(await act(s, "coder@laptop", { do: "close", ticket: id, outcome: "dropped", line: "Дверь убрали: она мешала", word })).toMatchObject({ ok: true });
    expect((await ticket(s, id)).lines.slice(4, 6).map((l) => [l.by, l.text])).toEqual([["~yuri@example.com", "слово человека (сообщение m-yes в разговоре coder-2@laptop)"], ["coder@laptop", "Дверь убрали: она мешала"]]);
    const own = await act(s, "coder@laptop", { do: "post", board: "problems", title: "Дверь арены закрыта", line: "Дверь нужна первой", word: { text: "дверь, еще раз" } });
    expect(own).toMatchObject({ ok: true, result: { said: { by: "~yuri@example.com", text: expect.stringMatching(/^Дверь — ещё раз .{103,105}…$/) } } });
    expect((await ticket(s, (own as { result: { id: string } }).result.id)).lines[0]).toMatchObject({ by: "~yuri@example.com", text: "Дверь нужна первой (сообщение m-own в разговоре coder@laptop)" });
    // пост по ключу — событие службы, слова человека у него не бывает; человек без session не сказал, чей разговор
    expect(await act(s, "coder@laptop", { do: "post", board: "problems", title: "Дверь", key: "door", word: { text: "дверь" } })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("board.do", { project: "site", do: "add", ticket: id, word: { text: "дверь" } })).toMatchObject({ ok: false, error: "bad_input" });
  });

  // чьё: слово владельца 22 дек. — «что то не доделывается нужно система»; приёмка code-front 24 дек. — одно слово, один исполнитель
  it("человек завёл тикет — хозяйку его доски зовут сразу, одну, и ту, с которой он говорит; доску он не назвал — это доска событий, а нет её — первая; тикет сессии сам никого не зовёт", async () => {
    const { s } = await shop();
    await apply(s);
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "move-owner@laptop" ? { ...r, spec: { ...r.spec, human: HUMAN } } : r));
    await post(s, "coder@laptop", "Дверь заперта");
    expect(wakes(s)).toEqual([]);
    const said = (await s.ask("board.do", { do: "post", project: "site", title: "Звонок громче", line: "звонок громче" })).result as { id: string; board: string };
    expect(said.board).toBe("problems");
    expect(wakes(s)).toEqual([{ to: "move-owner@laptop", lines: [expect.stringContaining("Дверь заперта"), expect.stringMatching(new RegExp(`новый на доске «Проблемы»: ${said.id} «Звонок громче» — от ~yuri`))] }]);
    expect(refused(await act(s, "coder@laptop", { do: "post", title: "Звонок громче" }))).toBe("bad_input");
  });

  // чьё: приёмка code-front 24 дек. — слово, сказанное проекту, легло бы в тикет раньше, чем ключ уходит в сейф; правило — protocol/src/keyish.ts
  it("ключ в словах человека о тикете: он в сейфе проекта, в тикете — имя; слова сессии не смотрят", async () => {
    const { s } = await shop();
    await apply(s);
    const key = `ghp_${[...crypto.getRandomValues(new Uint8Array(36))].map((b) => "abXY0189"[b % 8]).join("")}`, own = await post(s, "coder@laptop", "Прогон", { line: `номер ${key}` });
    const { id } = (await s.ask("board.do", { do: "post", project: "site", title: `Войти с ${key}`, line: `войди, токен ${key}` })).result as { id: string }, got = await ticket(s, id);
    expect([got.title, got.lines[0]!.text]).toEqual(["Войти с [ключ — в сейфе: gh-token]", "войди, токен [ключ — в сейфе: gh-token]"]);
    expect(((await s.ask("secret.list", { project: "site" })).result as { secrets: { name: string; about: string }[] }).secrets.map((x) => [x.name, x.about])).toEqual([["gh-token", "Токен GitHub: из слов человека на доске"]]);
    expect((await ticket(s, own)).lines[0]!.text).toBe(`номер ${key}`);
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
    expect(rows[0]).toEqual({ role: "coder", callsign: "coder@laptop", state: "busy", doing: "Bash", now: { text: "чиню дверь арены, жду проверок", at: 5 }, last: 4, tickets: [{ id, title: "Бот стоит у двери арены", waits: [] }] });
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
