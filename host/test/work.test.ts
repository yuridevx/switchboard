// Эталоны работы сессии: побудка роли от службы «Мастерская»; сессия, за которой что-то числится, себя не убирает.
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Refusal } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as work } from "../src/modules/work/work.ts";
import { serialOf, stand, until, type FakeProc, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const PULT = "pult~yuri@example.com";
/** Текст последнего ввода процесса. */
const lastInput = (p: FakeProc) => String(p.inputs.at(-1)!.message.content);
/** Ход взял ввод: процесс называет номера взятых сообщений на ответе модели; метка процесса пришла — ядро прочло событие раньше хука. */
const take = async (p: FakeProc) => {
  p.send({ type: "assistant", uuid: "a" + p.inputs.length, message: { role: "assistant", content: [{ type: "text", text: "беру" }] }, user_message_uuids: [p.inputs.at(-1)!.uuid] });
  await p.settle();
};
const lines = (s: Stand) => s.journal().filter((l) => l.msg === "work");
const projects = (s: Stand) => void (s.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] }));
/** Картина флота: сессии, которые design открыла и которые стоят под ней. */
const away = (s: Stand, ...names: string[]) => {
  const project = s.kernel.sessions.get("design@laptop")?.rec.spec.project;
  const row = (callsign: string, by: string, under?: string) => ({ callsign, serial: serialOf(callsign), state: "idle", since: 1, by, ...(under ? { under: by } : {}), spec: { name: callsign.split("@")[0]!, cwd: "~", ...(project ? { project } : {}), ...(under ? { under } : {}) } });
  s.services.handlers["fleet.list"] = (f) => {
    // дети — только своей ветки: полный список флота ради них не читают
    expect(f).toMatchObject({ under: "design@laptop", fold: true });
    return { machines: [], people: [], sessions: names.map((n) => row(n, "design@laptop", s.kernel.sessions.get("design@laptop")?.rec.serial)) };
  };
};
/** Сессия design проекта site, вне ролей мастерской: за ней ничего не числится. */
const design = (s: Stand) => {
  projects(s);
  s.services.handlers["panel.get"] = () => ({ project: "site", workers: [] });
  away(s);
  return s.open("design", { project: "site" });
};
const LEAVE = { to: "design@laptop", after_turn: true };
const running = async ({ proc, s }: Awaited<ReturnType<typeof design>>) => {
  proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
  await until(() => s.state === "busy", "ход");
};

describe("сессия убирает себя", () => {
  // чьё: слово владельца 12 дек. («да делай и в прод», дизайн «сдача и закрытие сессии», секция «Сдача: за сессией не остаётся ничего») — эталоны 1 и 2
  it("эталоны 1 и 2 · сессия вне ролей мастерской с остатком себя не убирает: отказ называет дело, дочернюю сессию и сайт; сдала всё — вызов идёт; работника роли правило не касается", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await design(st);
    await st.open("probe", { project: "site" }, "design@laptop");
    const job = { id: "site-w7", board: "code", title: "Обзор: куски у кодеров", state: "taken", holder: "design@laptop", since: 1, moved: 1, waits: [] };
    let panel: unknown[] = [{ callsign: "design@laptop", state: "busy", tickets: [job] }];
    st.services.handlers["panel.get"] = () => ({ project: "site", workers: panel });
    const remove = () => proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: { to: "design@laptop", after_turn: true } });
    // эталон 1: держит дело — отказ называет его словами, сессия жива
    const a = await remove();
    expect(a.deny).toMatch(/^Сессия не убрана — за тобой: дело «Обзор: куски у кодеров» \(site-w7\) — отдай со строкой/);
    expect(a.deny).toContain("сессия probe@laptop — убери (session_remove) или");
    expect(lines(st).filter((l) => l.kind === "owes")).toHaveLength(1);
    expect(st.kernel.sessions.has("design@laptop")).toBe(true);
    // эталон 2: дело отдано, дочерняя сессия убрана — вызов идёт
    panel = [];
    await st.request("session.remove", { to: "probe@laptop" });
    expect((await remove()).deny).toBeUndefined();
    // с сессией работает человек — отказ словом «с человеком», что бы за ней ни числилось; отметка снята — вызов идёт
    await st.request("session.update", { to: "design@laptop", patch: { human: "~yuri@example.com" } });
    expect((await remove()).deny).toMatch(/^Сессия не убрана: с тобой работает человек ~yuri@example\.com\./);
    await st.request("session.update", { to: "design@laptop", patch: { human: null } });
    expect((await remove()).deny).toBeUndefined();
    // работник роли с делом уходит: его дела вернутся на доску сами
    panel = [{ role: "designer", callsign: "design@laptop", state: "busy", tickets: [job] }];
    expect((await remove()).deny).toBeUndefined();
    // картина флота не ответила — остаток не сверен: отказ словом, сессия жива
    panel = [];
    st.services.handlers["fleet.list"] = () => {
      throw new Refusal("offline", "службы не на связи");
    };
    expect((await remove()).deny).toMatch(/^Сессия не убрана: не удалось узнать, что за тобой числится, — offline: службы не на связи\. /);
    expect(lines(st).filter((l) => l.kind === "unsure")).toMatchObject([{ callsign: "design@laptop", word: "offline" }]);
    expect(st.kernel.sessions.has("design@laptop")).toBe(true);
  });

  // чьё: слово владельца 12 дек. (та же секция)
  it("за сессией ничего не числится — вызов идёт; убирают другую сессию — точка не спрашивает служб", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await design(st);
    st.services.handlers["panel.get"] = () => ({ project: "site", workers: [] });
    const remove = (to: string) => proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: { to } });
    expect((await remove("design@laptop")).deny).toBeUndefined();
    const asked = st.services.of("panel.get").length;
    expect((await remove("other@laptop")).deny).toBeUndefined();
    expect(st.services.of("panel.get")).toHaveLength(asked);
  });

  // чьё: слово владельца 12 дек. (та же секция: «живые дочерние сессии», «действует: сессии вне ролей») и сверка проверяющей 22 дек.
  it.each([
    ["в проекте", { project: "site" }],
    ["без проекта", {}],
  ] as const)("живая дочь держит сессию %s — и на этой машине, и на другой: отказ называет позывные; убраны — вызов идёт", async (_where, spec) => {
    st = await stand({ modules: [chat(), work()] });
    projects(st);
    st.services.handlers["panel.get"] = () => ({ project: "site", workers: [] });
    const { proc } = await st.open("design", spec);
    await st.open("near", spec, "design@laptop");
    const remove = () => proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: LEAVE });
    const kid = (callsign: string) => `сессия ${callsign} — убери (session_remove) или поставь на верхний уровень (session_update, place: {under: null})`;
    away(st, "far@server", "near@laptop");
    expect((await remove()).deny).toBe(`Сессия не убрана — за тобой: ${kid("near@laptop")}; ${kid("far@server")}. Сдай названное и вызови session_remove ещё раз.`);
    // своя дочь убрана, а в картине флота её строка ещё стоит: держит только дальняя
    await st.request("session.remove", { to: "near@laptop" });
    expect((await remove()).deny).toBe(`Сессия не убрана — за тобой: ${kid("far@server")}. Сдай названное и вызови session_remove ещё раз.`);
    away(st);
    expect((await remove()).deny).toBeUndefined();
  });

  // чьё: дизайн «иерархия сессий» — проекты врозь: верхняя из другого проекта не в счёт; задача такой ушла сообщением, и ответа она не должна
  it("дочь в другом проекте не держит, в своём — держит", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await design(st);
    st.services.handlers["people.list"] = () => ({ people: [], projects: ["site", "shop"].map((id) => ({ id, name: id, members: [] })) });
    const remove = () => proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: LEAVE });
    await st.open("abroad", { project: "shop" }, "design@laptop");
    expect((await remove()).deny).toBeUndefined();
    await st.open("near", { project: "site" }, "design@laptop");
    expect((await remove()).deny).toMatch(/за тобой: сессия near@laptop — убери/);
  });

  // чьё: сверка проверяющей с продом 23 дек. — переехавшая ушла и бросила открытую ею сессию
  it("открывшая переехала: своих она узнаёт по номеру, а не по прежнему адресу; открытая другой сессией с её адресом — не своя", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc, s } = await design(st), { serial } = s.rec, spec = { name: "x", cwd: "~", project: "site", under: serial };
    st.services.handlers["fleet.list"] = () => ({
      machines: [], people: [], sessions: [
        { callsign: "kid@server", serial: serialOf("kid"), state: "idle", since: 1, by: "design@server", openerSerial: serial, spec },
        { callsign: "alien@server", serial: serialOf("alien"), state: "idle", since: 1, by: "design@laptop", openerSerial: serialOf("namesake"), spec },
      ],
    });
    expect((await proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: LEAVE })).deny).toBe(
      "Сессия не убрана — за тобой: сессия kid@server — убери (session_remove) или поставь на верхний уровень (session_update, place: {under: null}). Сдай названное и вызови session_remove ещё раз.",
    );
  });

  // чьё: сверка проверяющей с продом 12 дек. — закреплённая секция «Сдача: за сессией не остаётся ничего»
  it("убрать себя после хода: дочерняя сессия или человек появились между вызовом и концом хода — удаление снято, ход возвращается с остатком", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc, s } = await design(st);
    const input = { to: "design@laptop", after_turn: true };
    const leave = async () => {
      expect((await proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: input })).deny).toBeUndefined();
      expect((await st!.request("session.remove", input, "design@laptop")).result).toEqual({ after_turn: true });
    };
    const leaving = () => s.facade(st!.kernel.mods[0]!).info.leaving;
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    await leave();
    // до конца хода у сессии появилась дочерняя
    await st.open("probe", { project: "site" }, "design@laptop");
    expect((await proc.point("Stop", { stop_hook_active: false })).back).toBe("Сессия не убрана — за тобой: сессия probe@laptop — убери (session_remove) или поставь на верхний уровень (session_update, place: {under: null}). Сдай названное и вызови session_remove ещё раз.");
    expect([leaving(), st.kernel.sessions.has("design@laptop")]).toEqual([undefined, true]);
    // дочерняя убрана, но до конца хода ей написал человек: отметка стоит — сама она не уходит
    await st.request("session.remove", { to: "probe@laptop" });
    await leave();
    await st.request("session.update", { to: "design@laptop", patch: { human: "~yuri@example.com" } });
    expect((await proc.point("Stop", { stop_hook_active: false })).back).toMatch(/^Сессия не убрана: с тобой работает человек ~yuri@example\.com\./);
    expect([leaving(), st.kernel.sessions.has("design@laptop")]).toEqual([undefined, true]);
  });

  // чьё: совет по выкладке прода 9 дек. — stay() снимал любое «убрать после хода», и команду человека, пришедшую, пока точка ждала службы
  it("чужое «убрать после хода» переживает отказ сессии от своего: человек поставил удаление, пока конец хода сверял остаток, — сессия убрана", async () => {
    st = await stand({ modules: [chat(), work()] });
    const at = await design(st), { proc } = at;
    await running(at);
    expect((await st.request("session.remove", LEAVE, "design@laptop")).result).toEqual({ after_turn: true });
    // конец хода сверяет остаток; пока службы отвечают, человек ставит своё удаление после хода
    let asked!: () => void;
    const asking = new Promise<void>((r) => (asked = r));
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    st.services.handlers["panel.get"] = async () => {
      asked();
      await held;
      return { project: "site", workers: [{ callsign: "design@laptop", state: "busy", tickets: [{ id: "site-w7", board: "code", title: "Обзор", state: "taken", holder: "design@laptop", since: 1, moved: 1, waits: [] }] }] };
    };
    const end = proc.point("Stop", { stop_hook_active: false });
    await asking;
    expect((await st.request("session.remove", LEAVE, PULT)).result).toEqual({ after_turn: true });
    answer();
    // удаление теперь человека, и оно исполнится: точка не говорит «не убрана» (чьё: совет 9 дек.)
    expect((await end).back).toBeUndefined();
    proc.send({ type: "result", subtype: "success", result: "готово" });
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle" });
    await until(() => !st!.kernel.sessions.has("design@laptop"), "сессию убрал человек");
  });

  // чьё: рабочий флот, 11 дек. 2026, 10:00:04 — письмо принято (queued: true), через 2 с сессия убрала себя, и письма не прочёл никто (pmx6r0757-w1203)
  it("письмо принято после последней сверки и до конца хода: оно начинает ход, и только с его концом сессия уходит; человек убирает, не дожидаясь", async () => {
    for (const by of ["design@laptop", PULT]) {
      st = await stand({ modules: [chat(), work()] });
      const at = await design(st), { proc } = at, here = () => st!.kernel.sessions.has("design@laptop");
      await running(at);
      expect((await st.request("session.remove", LEAVE, by)).result).toEqual({ after_turn: true });
      expect((await proc.point("Stop", { stop_hook_active: false })).back).toBeUndefined();
      const n = proc.inputs.length;
      expect(await st.request("message", { to: "design@laptop", text: "в книге ещё пять таблиц" }, "near@laptop")).toMatchObject({ ok: true, result: { queued: true } });
      const over = () => (proc.send({ type: "result", subtype: "success", result: "готово", user_message_uuids: proc.inputs.map((i) => i.uuid) }), proc.send({ type: "system", subtype: "session_state_changed", state: "idle" }));
      over();
      if (by !== PULT) {
        await until(() => proc.inputs.length === n + 1 || !here(), "письмо отдано или сессии нет");
        proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
        await until(() => !here() || st!.kernel.sessions.get("design@laptop")!.state === "busy", "ход о письме или сессии нет");
        expect([here(), JSON.stringify(proc.inputs.at(-1)!.message.content)]).toEqual([true, expect.stringContaining("в книге ещё пять таблиц")]);
        over();
      }
      await until(() => !here(), "сессия убрана");
      await st.stop();
    }
  });

  // чьё: совет по выкладке прода 9 дек. — предел точки держит харнес: при молчащих службах точка должна ответить раньше него
  it("службы молчат на конце хода: точка отвечает раньше своего предела — удаление снято, уходящей сессии отказ", async () => {
    st = await stand({ modules: [chat(), work()] });
    const at = await design(st), { proc, s } = at;
    await running(at);
    expect((await st.request("session.remove", LEAVE, "design@laptop")).result).toEqual({ after_turn: true });
    st.services.handlers["panel.get"] = () => new Promise<never>(() => {});
    const asked = st.services.of("panel.get").length;
    const leaving = proc.point("Stop", { stop_hook_active: false });
    await until(() => st!.services.of("panel.get").length > asked, "вопрос службам ушёл");
    // предел точки, который держит харнес, — 30 с
    st.clock.advance(25_000);
    expect((await leaving).back).toMatch(/^Сессия не убрана: не удалось узнать, что за тобой числится, — timeout: службы не ответили за 25 с\. /);
    expect(s.rec.after).toBeUndefined();
  });
});

describe("побудка роли", () => {
  // чьё: дизайн мастерской, секция «Роль будят будильники и её условия» (слово владельца 10 дек.): побудка ход не рвёт,
  // десять срабатываний — одна побудка
  it("побудка роли: свободному — сразу новым ходом; занятому десять побудок — после хода одна сводка в десять строк; будит только «Мастерская»", async () => {
    st = await stand({ modules: [chat(), work()] });
    const WORKSHOP = ".workshop";
    projects(st);
    const spec = { name: "coder", cwd: join(st.dir, "site"), project: "site" };
    const wake = (text: string, from = WORKSHOP) => st!.request("role.wake", { to: "@laptop", name: "coder", spec, text }, from);
    expect(await wake("— стук", PULT)).toMatchObject({ ok: false, error: "forbidden" });
    // работника ещё нет — машина открывает его по документу роли; свободному побудка идёт сразу
    expect(await wake("— стук от cto@laptop: посмотри site-w1")).toMatchObject({ ok: true, result: { callsign: "coder@laptop", queued: false } });
    const p = st.proc("coder@laptop");
    await until(() => p.inputs.length === 1, "побудка во вводе");
    expect(lastInput(p)).toBe('<fleet from=".workshop" kind="wake">\n— стук от cto@laptop: посмотри site-w1\n</fleet>');
    p.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => st!.kernel.sessions.get("coder@laptop")!.state === "busy", "ход идёт");
    await take(p);
    // ход идёт: десять событий ждут его конца в очереди ввода одной побудкой
    for (let n = 1; n <= 10; n++) expect(await wake(`— событие ${n}`)).toMatchObject({ ok: true, result: { queued: true } });
    await st.settle("coder@laptop");
    expect([p.inputs.length, p.interrupts]).toEqual([1, 0]); // ход не прерван
    await st.turn("coder@laptop");
    await until(() => p.inputs.length === 2, "сводка после хода");
    const body = lastInput(p).split("\n");
    expect(body.slice(1, -1)).toEqual(Array.from({ length: 10 }, (_, n) => `— событие ${n + 1}`));
    await st.turn("coder@laptop");
    expect(p.inputs).toHaveLength(2);
  });

  // чьё: находка совета о выкладке (тикет pmx6r0757-826): сессию вне ролей будят без документа — остановленную и убранную побудка не поднимает
  it("побудка без документа: живой сессии — ввод; остановленной — отказ stopped, она остаётся остановленной; сессии нет — отказ no_session, не открыта", async () => {
    st = await stand({ modules: [chat(), work()] });
    projects(st);
    const wake = (name: string, spec?: object) => st!.request("role.wake", { to: "@laptop", name, ...(spec ? { spec } : {}), text: "— запрос слит" }, ".workshop");
    expect(await wake("design", { name: "design", cwd: join(st.dir, "site"), project: "site" })).toMatchObject({ ok: true });
    const p = st.proc("design@laptop");
    await until(() => p.inputs.length === 1, "побудка во вводе");
    await st.turn("design@laptop");
    expect(await wake("design")).toMatchObject({ ok: true, result: { callsign: "design@laptop" } });
    await until(() => p.inputs.length === 2, "побудка без документа во вводе");
    await st.turn("design@laptop");
    expect((await st.request("session.stop", { to: "design@laptop" })).ok).toBe(true);
    expect(await wake("design")).toMatchObject({ ok: false, error: "stopped", why: "design@laptop остановлена: побудка её не поднимает" });
    expect(st.kernel.sessions.get("design@laptop")!.state).toBe("stopped");
    expect(await wake("ghost")).toMatchObject({ ok: false, error: "no_session" });
    expect(st.kernel.sessions.has("ghost@laptop")).toBe(false);
  });

  // чьё: слово владельца 13 дек. («Мастерская будит сессии — это баг») и секция «Новый процесс — по просьбе или после смерти»:
  // остановили проект — 8 работников из 56 подняли побудки ролей
  it("побудка с документом роли остановленному работнику: отказ stopped, он остаётся остановленным, процесса и ввода нет; запущенному по имени — ввод", async () => {
    st = await stand({ modules: [chat(), work()] });
    projects(st);
    const spec = { name: "coder", cwd: join(st.dir, "site"), project: "site" };
    const wake = () => st!.request("role.wake", { to: "@laptop", name: "coder", spec, text: "— новый на доске" }, ".workshop");
    expect(await wake()).toMatchObject({ ok: true });
    const p = st.proc("coder@laptop");
    await until(() => p.inputs.length === 1, "побудка во вводе");
    await st.turn("coder@laptop");
    expect((await st.request("session.stop", { to: "coder@laptop" })).ok).toBe(true);
    expect(await wake()).toMatchObject({ ok: false, error: "stopped", why: "coder@laptop остановлена: побудка её не поднимает" });
    expect(st.kernel.sessions.get("coder@laptop")!.state).toBe("stopped");
    expect((await st.request("session.start", { to: "coder@laptop" })).ok).toBe(true);
    await until(() => st!.kernel.sessions.get("coder@laptop")!.state === "idle", "работник запущен по имени");
    expect(await wake()).toMatchObject({ ok: true, result: { callsign: "coder@laptop" } });
  });
});
