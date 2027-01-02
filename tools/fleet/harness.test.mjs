// Эталоны обвязки живых проверок на поддельном флоте и поддельных часах: node tools/test/run.mjs tools
// Поддельный флот — провод общего клиента: запросы отвечает таблица, картина приходит кадрами. Время идёт только по advance().
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import { test } from "node:test";
import path from "node:path";
import { FakeClock } from "../../host/stand/clock.ts";
import { ALONE, answerOf, callOf, Failed, HARNESS, kit, Refused, Strayed, textOf } from "./harness.mjs";
import { causes } from "./steps.mjs";
import { slowHistory, Unproven } from "./harness.mjs";
import { parse, say, tool, turn as script } from "./turn.mjs";

const turnOf = () => new Promise((r) => setImmediate(r));

/** Поддельный флот: одна машина m1; сессия отвечает на сообщение так, как велит mode:
 *  instant — ход проходит целиком внутри запроса message: «занята» и «свободна» приходят раньше ответа на запрос;
 *  never — сессия берёт ход и не кончает его; сценарий с шагом Bash держит ход, пока на машине не появится его файл.
 *  Текст «конец <stop>: <why>» кончает ход этой записью конца; вызов инструмента сценария отвечает его именем, инструмент из refuse — отказом,
 *  и ход на нём встаёт, как у настоящей модели; asks — после отказа модель задаёт вопрос человеку: сессия ждёт ответа, конца хода нет.
 *  Ответ модели — слово сценария с заглавной буквы. journal — строки журнала машины. broken — любой ход кончается ошибкой с этими словами,
 *  не дойдя до первого шага сценария (провайдер отказал вызову модели). fore — столько первых команд, которые просили в фоне, модель запустит обычными. */
function fleet({ fore = 0, mode = "instant", refuse = {}, asks = false, journal = [], tmpdir = "/tmp", broken = "" } = {}) {
  const calls = [], sessions = {}, history = {}, files = new Set(), held = [];
  const links = new Set();
  /** Кадр всем открытым соединениям страницы. */
  const onFrame = (f) => { for (const l of links) l(f); };
  let rev = 0, n = 0, closed = false;
  const push = (cs, row) => {
    if (row === null) delete sessions[cs];
    else sessions[cs] = { ...sessions[cs], ...row };
    onFrame({ type: "roster.delta", rev: ++rev, sessions: [{ callsign: cs, row: row === null ? null : sessions[cs] }] });
  };
  /** Запись разговора сессии: место ставит поддельный флот, как ядро машины. */
  const rec = (cs, r) => void history[cs].push({ talk: "t-" + cs, seq: history[cs].length + 1, at: 0, session: cs, ...r });
  const end = (cs, k, text = "") => {
    const cut = /^конец (\w+): (.*)$/.exec(text), steps = parse(text) ?? [];
    let answer = "ответ " + k;
    for (const [i, st] of steps.entries()) {
      if (st.say) { answer = st.say[0].toUpperCase() + st.say.slice(1) + "."; break; }
      // сценарий с воротами (hold) ведёт таблица message: его первый вызов уже записан
      if (st.fields.command?.includes("existsSync")) continue;
      const id = `t${k}-${i}`, no = refuse[st.tool];
      rec(cs, { kind: "out", harness: "claude", parts: [{ t: "call", id, tool: st.tool, kind: "tool", input: st.fields }] });
      rec(cs, { kind: "tool", id, text: no ?? st.tool + " сделано", ...(no ? { error: true } : {}) });
      if (no && asks) {
        // настоящая модель после отказа спросила человека: сессия ждёт ответа, конца хода нет
        rec(cs, { kind: "out", harness: "claude", parts: [{ t: "call", id: id + "-ask", tool: "AskUserQuestion", kind: "tool", input: {} }] });
        return push(cs, { state: "waiting" });
      }
      if (no) { answer = ""; break; }
    }
    if (!cut && answer) rec(cs, { kind: "out", harness: "claude", parts: [{ t: "text", text: answer }] });
    rec(cs, { kind: "end", ...(cut ? { stop: cut[1], why: cut[2] } : { stop: "done", text: answer }) });
    push(cs, { state: "idle" });
  };
  const on = {
    "shell.run"(f) {
      const made = /writeFileSync\("([^"]+)"/.exec(f.script)?.[1];
      if (made) {
        files.add(made);
        for (const h of held.splice(0)) if (files.has(h.gate)) end(h.cs, h.k, h.text); else held.push(h);
      }
      return { run: "run" + ++n, state: "done", out: f.script.includes("tmpdir") ? tmpdir : "" };
    },
    "session.open"(f) {
      const cs = `${f.spec.name}@${f.to.slice(1)}`;
      history[cs] = [];
      push(cs, { callsign: cs, state: "idle", spec: f.spec, by: "~t@box.test", since: 0 });
      return { callsign: cs };
    },
    message(f) {
      const k = ++n, cs = f.to;
      rec(cs, { kind: "in", id: "u" + k, text: f.text });
      push(cs, { state: "busy" });
      if (broken) {
        rec(cs, { kind: "end", stop: "error", why: broken });
        push(cs, { state: "idle" });
        return { uuid: "u" + k };
      }
      const asked = parse(f.text)?.[0]?.fields, gate = /existsSync\('([^']+)'\)/.exec(asked?.command ?? "")?.[1];
      if (gate) {
        const background = asked.run_in_background && fore-- <= 0;
        rec(cs, { kind: "out", harness: "claude", parts: [{ t: "call", id: "t" + k, tool: "Bash", kind: "command", input: { command: asked.command, background } }] });
        if (background) end(cs, k, f.text);
        else held.push({ cs, k, gate, text: f.text });
      } else if (mode === "instant") end(cs, k, f.text);
      return { uuid: "u" + k };
    },
    // хвост файла разговора машины после места: записей после него нет — ответ без events
    "session.watch": (f) => ({ seq: history[f.to].length, ...(history[f.to].length > f.after ? { events: history[f.to].slice(f.after) } : {}) }),
    "session.remove": (f) => (push(f.to, null), {}),
    // остановка посреди хода кончает его записью «прерван»
    "session.stop"(f) {
      if (sessions[f.to].state !== "idle") rec(f.to, { kind: "end", stop: "interrupted" });
      push(f.to, { state: "stopped" });
      return {};
    },
    "session.start": (f) => (push(f.to, { state: "idle" }), {}),
    "project.set": () => ({}),
    "machine.journal": (f) => ({ lines: journal.filter((l) => l.callsign === f.session), cut: false }),
    whoami: () => ({ person: "~t@box.test" }),
    invite: () => ({ kid: "k1", invite: "box:k1:secret" }),
    revoke: () => ({}),
  };
  const transport = {
    async call(f) {
      calls.push(f);
      return on[f.type] ? { type: "reply", id: f.id, ok: true, result: on[f.type](f) } : { type: "reply", id: f.id, ok: false, error: "unknown_type", why: f.type };
    },
    open(_role, opts) {
      links.add(opts.onFrame);
      queueMicrotask(() => opts.onFrame({ type: "roster", rev: ++rev, you: { addr: "cli~t@box.test", person: "~t@box.test", admin: true }, machines: [{ name: "m1", owner: "~t@box.test", online: true, since: 0 }], sessions: Object.values(sessions) }));
      return { send() {}, close: () => (links.delete(opts.onFrame), (closed = true)) };
    },
  };
  return { transport, calls, sessions, history, push, tell: onFrame, links, sent: (type) => calls.filter((c) => c.type === type), closed: () => closed };
}

/** Обвязка на поддельном флоте: строки вывода и строки журнала — в массивы. */
function stand(o = {}) {
  const f = fleet(o), clock = new FakeClock(), out = [], lines = [];
  const cases = [];
  const t = kit({ title: "эталон", slug: "et", transport: f.transport, clock, tag: "abc123", machine: "m1", seat: { key: "box", model: "box-1" }, budgetMs: 5000, outer: o.outer, out: (l) => out.push(l), journal: (l) => lines.push(l), leave: (c) => cases.push(c), ...o.kit });
  /** Довести прогон до конца: часы идут по секунде, пока прогон не кончился; ms — сколько времени дать. */
  const finish = async (running, ms = 0) => {
    let done = false, code;
    running.then((c) => ((done = true), (code = c)));
    for (let spent = 0; ; spent += 1000) {
      for (let i = 0; i < 20 && !done; i++) await turnOf();
      if (done) return code;
      if (spent >= ms) throw new Error("прогон не кончился за отведённое время: " + out.join(" | "));
      clock.advance(1000);
    }
  };
  return { ...f, t, clock, out, lines, cases, finish };
}

// чьё: факт — в коробке модель отвечает мгновенно, короткий ход проскакивает между опросами (дизайн, эталон «Ход короче опроса»)
test("ход короче опроса: ход прошёл раньше ответа на запрос — ожидание возвращает итог именно этого хода, часы не двигались", async () => {
  const s = stand();
  let first, second;
  const code = await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "rw" });
    await t.step("два хода подряд", async () => {
      first = await x.turn("раз");
      second = await x.turn("два");
    });
  }));
  assert.equal(code, 0);
  assert.equal(textOf(first.records), "ответ 2");
  assert.equal(textOf(second.records), "ответ 3"); // не итог прошлого хода: он в истории стоит раньше своего сообщения
  assert.equal(second.records.at(-1).kind, "end");
  assert.equal(s.clock.now(), new FakeClock().now()); // ни одного ожидания по времени
});

// чьё: слово пользователя 2 нояб. — у всех операций предел и штатная остановка (эталон «Бюджет вышел»)
test("бюджет вышел: одна красная строка с «ждал» и «видел», уборка сделана, код выхода 1", async () => {
  const s = stand({ mode: "never" });
  const code = await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "rw" });
    await t.step("ход записал файл", () => x.turn("пиши"));
    await t.step("до этого шага проверка не доходит", async () => {});
  }), 5000);
  assert.equal(code, 1);
  assert.deepEqual(s.out, ["✗ ход записал файл · причина не установлена · ждал: итог хода rw-abc123@m1 · видел: строка сессии — busy · бюджет 5 с вышел"]);
  assert.deepEqual(s.sent("session.remove").map((c) => c.to), ["rw-abc123@m1"]);
  assert.equal(s.closed(), true);
  assert.equal(Object.keys(s.sessions).length, 0);
});

// чьё: факт 5 дек. 2026 — прогоны 47398854795 и 47427558669: шаг отката чужой сессии ждал её очистки до конца
// бюджета, опрос отвечал ok за 10–30 мс, а красный сказал «ждал: ответ на session.watch · видел: ответа нет» — и причиной сочли запрос без ответа
test("бюджет вышел посреди опроса ожидания: красная строка называет условие ожидания и последнее наблюдение, запрос опроса — следом", async () => {
  const s = stand();
  // опрос отвечает, пока часы стоят; запрос, который в полёте на конец бюджета, ответа не даёт
  const call = s.transport.call;
  let polls = 0;
  s.transport.call = (f) => (f.type === "whoami" && ++polls > 2 ? new Promise(() => {}) : call(f));
  const code = await s.finish(s.t.run(async (t) => {
    await t.step("дочь очищена", () => t.wait("очистка дочери", async () => void (await t.must("whoami")), () => `отметки очистки нет, опросов ${polls}`));
  }), 5000);
  assert.equal(code, 1);
  assert.deepEqual(s.out, ["✗ дочь очищена · причина не установлена · ждал: очистка дочери · видел: отметки очистки нет, опросов 2; шёл опрос — ответ на whoami · бюджет 5 с вышел"]);
});

// чьё: тот же факт — настоящей причиной был отказ busy инструменту session_rewind у родителя: он стоял в её разговоре, а в красной строке его не было
test("шаг не дождался своего, а в разговоре его сессии за время шага — отказ инструмента: отказ стоит в причине и в деле; отказ до шага — нет", async () => {
  const run = async (at) => {
    const s = stand({ mode: "never" });
    await s.finish(s.t.run(async (t) => {
      const x = await t.session({ name: "lead" });
      await t.step("родитель откатывает дочь", async () => {
        const waiting = x.turn("откати");
        for (let i = 0; i < 5; i++) await turnOf();
        const base = { talk: "t", seq: 9, session: x.callsign, at: at(s.clock.now()) };
        s.history[x.callsign].push({ ...base, kind: "out", harness: "claude", parts: [{ t: "call", id: "c1", tool: "mcp__fleet__session_rewind", kind: "tool", input: {} }] },
          { ...base, kind: "tool", id: "c1", text: "busy: сессия занята\nподробности", error: true });
        await waiting;
      });
    }), 5000);
    return s;
  };
  const inside = await run((now) => now);
  const told = " · отказ инструмента у lead-abc123@m1: mcp__fleet__session_rewind — busy: сессия занята";
  assert.deepEqual(inside.out, ["✗ родитель откатывает дочь · причина не установлена · ждал: итог хода lead-abc123@m1 · видел: строка сессии — busy · бюджет 5 с вышел" + told]);
  assert.equal(inside.cases[0].sessions[0].refusal, told.slice(3));
  const before = await run((now) => now - 1);
  assert.deepEqual(before.out, ["✗ родитель откатывает дочь · причина не установлена · ждал: итог хода lead-abc123@m1 · видел: строка сессии — busy · бюджет 5 с вышел"]);
});

/** Поддельная страница: вход принят сразу; её элемент не виден и нажатие на него не кончается; на вопрос «где стоишь» отвечает where;
 *  shots — куда клали снимки. */
function fakePage({ where }) {
  const never = new Promise(() => {}), shots = [];
  const page = {
    on() {}, goto: async () => {}, context: () => ctx, url: () => "http://box.test/#/work", screenshot: async ({ path: file }) => void shots.push(file),
    locator: (sel) => ({ first: () => ({ isVisible: async () => true }), isVisible: async () => false, click: () => never, evaluate: async () => (sel === "html" ? where : undefined) }),
  };
  const ctx = { setDefaultTimeout() {}, setDefaultNavigationTimeout() {}, pages: () => [], newPage: async () => page };
  return { page, shots, launch: async () => ({ newContext: async () => ctx, close: async () => {} }) };
}

// чьё: факт 1 дек. 2026 — шаг «формы аккаунтов» дважды краснел строкой «стояла вне ожиданий обвязки», и причину по ней назвать было нельзя
test("бюджет вышел, пока шаг стоял в действии страницы: красная строка называет, где страница стояла, и кладёт её снимок", async () => {
  // поддельная страница: нажатие на её элемент не кончается; на вопрос «где стоишь» отвечает своим местом
  const { page, launch, shots } = fakePage({ where: "#/fleet/claude · экран занят чтениями · «Флот»" });
  const s = stand({ kit: { base: "http://box.test", launch } });
  const code = await s.finish(s.t.run(async (t) => {
    const p = await t.page();
    await t.step("экран аккаунтов открыт", () => p.locator("[data-card=claude]").click());
  }), 6000);
  assert.equal(code, 1);
  assert.deepEqual(s.out, ["✗ экран аккаунтов открыт · причина не установлена · ждал: шаг «экран аккаунтов открыт» · видел: проверка стояла вне ожиданий обвязки; страница: #/fleet/claude · экран занят чтениями · «Флот» · бюджет 5 с вышел"]);
  assert.deepEqual(shots.map((f) => path.basename(f)), ["fail-1.png"]);
  assert.ok(page);
});

// чьё: факт — выкладки 47264494503 и 47267015290: шаг «телефон: файл 10 МиБ…» стоял в card.waitFor() и событии download, красный не назвал,
// чего страница не показала, и снимка не оставил; правило живых проверок — отдельно приходящее состояние ждёт t.wait с именем
test("ожидание страницы с именем: карточка не появилась за бюджет — красная строка называет ожидание и что страница показывала, снимок страницы лежит", async () => {
  const { launch, shots } = fakePage({ where: "#/work/files · экран свободен" });
  const s = stand({ kit: { base: "http://box.test", launch } });
  const code = await s.finish(s.t.run(async (t) => {
    const p = await t.page();
    await t.step("телефон: файл в папку сессии и обратно", async () => {
      await t.wait("карточка файла на странице", () => p.locator(".fileshow").isVisible(), () => "карточек big.bin: 0");
    });
  }), 6000);
  assert.equal(code, 1);
  assert.deepEqual(s.out, ["✗ телефон: файл в папку сессии и обратно · причина не установлена · ждал: карточка файла на странице · видел: карточек big.bin: 0 · бюджет 5 с вышел"]);
  assert.deepEqual(shots.map((f) => path.basename(f)), ["fail-1.png"]);
});

// чьё: факт истории — на Windows 47 красных шагов от 22 причин (эталон «Первый красный останавливает»)
test("первый красный останавливает: из пяти шагов второй падает — красная строка одна, шаги 3–5 не идут, сессии сняты", async () => {
  const s = stand();
  const ran = [];
  const code = await s.finish(s.t.run(async (t) => {
    await t.session({ name: "rw" });
    for (const n of [1, 2, 3, 4, 5]) await t.step("шаг " + n, async () => {
      ran.push(n);
      if (n === 2) throw new Failed("файл пуст\n    at стек не печатается");
    });
  }));
  assert.equal(code, 1);
  assert.deepEqual(ran, [1, 2]);
  assert.deepEqual(s.out, ["✓ шаг 1 · 0 мс", "✗ шаг 2 · утверждение · файл пуст"]);
  assert.equal(s.sent("session.remove").length, 1);
});

// чьё: факт кода — смена состава проекта рвёт соединения страниц соседних проверок (эталон «Общее — только по объявлению»)
test("общее — только по объявлению: состав проекта и перезапуск Host без дорожки «одна» не уходят; с ней — уходят", async () => {
  const quiet = stand();
  assert.equal(await quiet.finish(quiet.t.run((t) => t.step("завести проект", () => t.must("project.set", { name: "tk" })))), 1);
  assert.equal(quiet.sent("project.set").length, 0);
  assert.match(quiet.out[0], /^✗ завести проект · причина не установлена · запрос project\.set трясёт флот: объявите проверке дорожку «одна»/);
  const alone = stand({ kit: { lane: ALONE } });
  assert.equal(await alone.finish(alone.t.run((t) => t.step("завести проект", () => t.must("project.set", { name: "tk" })))), 0);
  assert.equal(alone.sent("project.set").length, 1);
  // чьё: факт — коробка поезда 63, 24 дек. 2026: шумная строка сменила Host второй машины, а служба читала ею каталог моделей для страницы соседа
  const noisy = stand({ kit: { lane: "шумная" } });
  assert.equal(await noisy.finish(noisy.t.run((t) => t.step("сменить Host", () => t.must("part.restart", { to: ".keeper@m2", part: "host" })))), 1);
  assert.equal(noisy.sent("part.restart").length, 0);
  // чьё: факт кода — платформа рвёт соединения только при смене состава; папка проекта его не меняет
  const repo = stand();
  assert.equal(await repo.finish(repo.t.run((t) => t.step("назвать папку", () => t.must("project.set", { project: "tk", repo: "team/roles/tk" })))), 0);
  assert.equal(repo.sent("project.set").length, 1);
});

// чьё: устав — проверка, которая не может упасть, проверкой не считается (эталон «Проверка не запустилась»)
test("проверка не запустилась: до первого шага нет нужного — красный с названием недостающего, код 1; отказ флота — словом", async () => {
  const s = stand();
  const code = await s.finish(s.t.run(async () => {
    throw new Failed("на машине m1 нет сведённой памяти проекта");
  }));
  assert.equal(code, 1);
  assert.deepEqual(s.out, ["✗ проверка не запустилась · утверждение · на машине m1 нет сведённой памяти проекта"]);
  const refused = stand();
  await refused.finish(refused.t.run((t) => t.must("keys.models", { name: "нет" })));
  assert.deepEqual(refused.out, ["✗ проверка не запустилась · причина не установлена · keys.models: unknown_type keys.models"]);
});

// чьё: факт — прогон CI 47603357121: машина вернула запуск с кодом 0 и пустым выводом, сессия встала в папке от корня диска, шаг ждал её файл 210 с
test("временная папка машины не названа: запуск кончился с пустым выводом — красный сразу, с номером запуска; сессия не открыта", async () => {
  const s = stand({ tmpdir: "" });
  const code = await s.finish(s.t.run(async (t) => {
    await t.step("папка", () => t.tmp());
  }));
  assert.equal(code, 1);
  assert.deepEqual(s.out, ["✗ папка · причина не установлена · временная папка m1 не названа: запуск run1 — done, код нет, вывод пуст"]);
});

// чьё: слово пользователя 15 нояб. — наблюдаемость первой (эталон «Строка шага»)
test("строка шага: три шага, последний красный — три строки журнала общей формы: проверка, шаг, исход, время", async () => {
  const s = stand();
  await s.finish(s.t.run(async (t) => {
    await t.step("первый", async () => "заметка");
    await t.step("второй", async () => {});
    await t.step("третий", async () => {
      throw new Failed("не сошлось");
    });
  }));
  assert.deepEqual(s.lines.map(({ t, ...l }) => l), [
    { level: "info", part: "check", module: "эталон", msg: "первый", ok: true, ms: 0 },
    { level: "info", part: "check", module: "эталон", msg: "второй", ok: true, ms: 0 },
    { level: "error", part: "check", module: "эталон", msg: "третий", ok: false, cause: "утверждение", why: "не сошлось" },
  ]);
  assert.deepEqual(s.out, ["✓ первый · заметка · 0 мс", "✓ второй · 0 мс", "✗ третий · утверждение · не сошлось"]);
});

// чьё: слово хозяйки проверок 23 дек. 2026 — «проверка, которая зависит от догадливости модели, не проверка», и её мерка: «не проверено» считается
test("поступок настоящей модели: шаг зелёный, «не проверено» — в заметке и в строке журнала, проверка идёт дальше; за двойником — красный", async () => {
  const body = async (t) => {
    await t.step("назвала", async () => { throw new Strayed("слово дошло, модель его не назвала"); });
    await t.step("дальше", async () => {});
  };
  const real = stand({ kit: { lacks: () => false } });
  assert.equal(await real.finish(real.t.run(body)), 0);
  assert.deepEqual(real.out, ["✓ назвала · не проверено: слово дошло, модель его не назвала · 0 мс", "✓ дальше · 0 мс"]);
  assert.deepEqual(real.lines.map((l) => [l.ok, l.strayed]), [[true, "слово дошло, модель его не назвала"], [true, undefined]]);
  const box = stand({ kit: { lacks: (what) => what === "mind" } });
  assert.equal(await box.finish(box.t.run(body)), 1);
  assert.deepEqual(box.out, ["✗ назвала · утверждение · слово дошло, модель его не назвала"]);
});

// чьё: просьба хозяйки проверок 24 дек. 2026 — за ночь четыре красных решила послушность модели, и ни один не был о продукте
test("чего модель не сделала — её поступок с её словами, чего не дал флот — красный: вызов, метка в ответе, память во вводе", async () => {
  const call = (id, tool) => ({ kind: "out", parts: [{ t: "call", id, tool, input: {} }] }), text = { kind: "out", parts: [{ t: "text", text: "искала иначе" }] };
  assert.equal(callOf([call("1", "Bash"), call("2", "Bash")], "команды", (c) => c.tool === "Bash").id, "2");
  assert.throws(() => callOf([call("1", "Bash"), text], "Grep", (c) => c.tool === "Grep"), (e) => e instanceof Strayed && /Grep нет · вызвано: Bash · ответ модели: «искала иначе»/.test(e.message));
  assert.throws(() => callOf([call("1", "Bash"), { kind: "tool", id: "1", error: true, text: "denied" }], "Grep", (c) => c.tool === "Grep"), (e) => !(e instanceof Strayed) && /шаг 1 отказан: denied/.test(e.message));
  // память: ход взял вложение (attach) до своего конца — модель её видела; строки нет или она позже — не видела
  const cs = "mem-abc123@m1", attach = (seq) => ({ callsign: cs, msg: "attach", name: "memory", seq });
  for (const [journal, out] of [[[attach(1)], /^✓ .*не проверено: «stand» модель не назвала/], [[], /^✗ .*память с «stand» этому ходу не отдана/], [[attach(9)], /^✗ .*отдана после хода/]]) {
    const s = stand({ journal });
    await s.finish(s.t.run(async (t) => {
      const x = await t.session({ name: "mem" });
      await t.step("память", async () => { const reply = await x.turn(script(say("другое"))); await t.saw(x, reply, "stand"); });
    }));
    assert.match(s.out[0], out);
  }
});

// чьё: факт 23 дек. 2026 — прогон 51347761039: «Расход» не дождался базы истории, занятой соседним проектом, и метка рабочего флота не встала; решение
// хозяйки проверок — «не проверен» только при отказе базы по времени, любой другой отказ красный
test("внешний мир не дал проверить один шаг: «не проверено» с причиной в заметке и в строке журнала, проверка идёт дальше; в коробке — красный", async () => {
  const body = async (t) => {
    await t.step("/spend", async () => { throw new Unproven("отказов чтения 1", "история: ClickHouse не ответил за предел"); });
    await t.step("/fleet", async () => {});
  };
  const live = stand({ kit: { lacks: () => false } }), cause = "окружение (история: ClickHouse не ответил за предел)";
  assert.equal(await live.finish(live.t.run(body)), 0);
  assert.deepEqual(live.out, [`✓ /spend · не проверено: ${cause} · отказов чтения 1 · 0 мс`, "✓ /fleet · 0 мс"]);
  assert.deepEqual(live.lines.map((l) => [l.ok, l.unproven, l.cause, l.why]), [[true, true, cause, "отказов чтения 1"], [true, undefined, undefined, undefined]]);
  const box = stand({ kit: { lacks: (what) => what === "mind" } });
  assert.equal(await box.finish(box.t.run(body)), 1);
  assert.deepEqual(box.out, ["✗ /spend · утверждение · отказов чтения 1"]);
  // ядро ОС и в коробке настоящее
  const kernel = stand({ kit: { lacks: (what) => what === "mind" } });
  assert.equal(await kernel.finish(kernel.t.run((t) => t.step("предел", async () => { throw new Unproven("снята и сессия", "ядро: сняло и сессию", { real: true }); }))), 0);
  assert.deepEqual(kernel.lines.map((l) => [l.ok, l.unproven, l.cause]), [[true, true, "окружение (ядро: сняло и сессию)"]]);
});

// чьё: факт 26 дек. 2026 — прогон 52017700725: вторую машину дев-флота удалили, и перенос краснел в каждом полном списке (pmx6r0757-w1528)
test("вторая машина: шаг с ней идёт, когда она есть; у флота одна — шаг не проверен и назвал причину, следующий идёт; в коробке — красный", async () => {
  const run = async (second, lacks = () => false) => {
    const x = stand({ kit: { second, lacks } }), code = await x.finish(x.t.run(async (t) => {
      await t.step("перенос", async () => "на " + t.far());
      await t.step("дальше", async () => {});
    }));
    return [code, ...x.out];
  };
  assert.deepEqual(await run("m2"), [0, "✓ перенос · на m2 · 0 мс", "✓ дальше · 0 мс"]);
  assert.deepEqual(await run(""), [0, "✓ перенос · не проверено: окружение (машины: у флота одна) · шагу нужна вторая машина · 0 мс", "✓ дальше · 0 мс"]);
  assert.deepEqual(await run("", (what) => what === "mind"), [1, "✗ перенос · утверждение · шагу нужна вторая машина"]);
});

test("отказ базы истории по времени на экране: только он один; сломанный запрос, лежащая и неподключённая база, отказ рядом с ним и пустой список — нет", () => {
  const slow = "Не загрузилось: расход — Аналитика недоступна: The operation was aborted due to timeout";
  assert.equal(slowHistory([slow]), true);
  assert.equal(slowHistory([slow, "Аналитика недоступна: The operation was aborted due to timeout\nПовторить"]), true); // разрез — своим блоком на экране
  for (const other of [
    "Не загрузилось: расход — Аналитика недоступна: ClickHouse ответил 500: Code: 47. DB::Exception: Unknown identifier",
    "Не загрузилось: расход — Аналитика недоступна: ClickHouse ответил 502: error code: 502",
    "Не загрузилось: расход — Аналитика недоступна: аналитика не подключена",
    "Не загрузилось: список людей и проектов — Нет ответа: The operation was aborted due to timeout",
    "Неверный запрос: since\nПовторить",
  ]) {
    assert.equal(slowHistory([other]), false, other);
    assert.equal(slowHistory([slow, other]), false, other);
  }
  assert.equal(slowHistory([]), false);
});

// чьё: факт 18 дек. 2026 — списки 50318203408 и 50329695740: провайдер отказал вызову, ход кончился ошибкой, а шаги «ввод посреди хода» и
// «разрешения» ждали свой шаг сценария и вопрос 210 с и вышли «ждал: … бюджет вышел» без слов отказа
test("ожидание посреди хода кончается сразу, когда ход кончился ошибкой: шаг красный со словами записи конца хода, часы не шли", async () => {
  const why = "The model is not supported", cs = "in-abc123@m1";
  const line = { t: 0, part: "proxy", level: "warn", msg: "call", callsign: cs, status: 400 };
  const held = stand({ broken: why, journal: [line] });
  assert.equal(await held.finish(held.t.run(async (t) => {
    const x = await t.session({ name: "in" });
    await t.step("ход стоит на шаге сценария", () => x.hold());
  })), 1);
  assert.deepEqual(held.out, [`✗ ход стоит на шаге сценария · провайдер (400) · ошибка хода ${cs}: ${why}`]);
  assert.equal(held.clock.now(), new FakeClock().now());
  // то же у ожидания проверки, которое ждёт своего посреди хода (вопрос человеку): alive зовётся из её чтения
  const asked = stand({ broken: why, journal: [line] });
  await asked.finish(asked.t.run(async (t) => {
    const x = await t.session({ name: "in" });
    await t.step("вопрос в строке сессии", async () => {
      const u = await x.send("спроси");
      await t.wait("вопрос в строке сессии", async () => ((await x.row())?.ask ? true : void (await x.alive(u))));
    });
  }));
  assert.deepEqual(asked.out, [`✗ вопрос в строке сессии · провайдер (400) · ошибка хода ${cs}: ${why}`]);
  assert.equal(asked.clock.now(), new FakeClock().now());
});

// чьё: факт истории — «молния прерывает ход» красная в 9 прогонах живого флота из 55 (эталон «Посреди хода держится»)
test("«посреди хода» держится: ход стоит на шаге сценария, пока проверка не отпустит; после отпускания — итог этого хода", async () => {
  const s = stand();
  let during, reply;
  const code = await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "talk" });
    await t.step("сообщение во время хода", async () => {
      const hold = await x.hold();
      during = (await x.row()).state;
      // сколько бы проверка ни работала внутри бюджета, ход стоит: окно — её вход, а не гонка
      s.clock.advance(3000);
      assert.equal((await x.row()).state, "busy");
      reply = await hold.release();
    });
  }));
  assert.equal(code, 0);
  assert.equal(during, "busy");
  assert.equal(reply.records.at(-1).kind, "end");
  assert.equal((await s.t.picture).sessions?.["talk-abc123@m1"], undefined); // сессия убрана
});

// чьё: факт дев-флота 23 дек. (прогон 51329533413) — Codex отпустил вызов раньше конца команды, модель ответила и кончила ход, а проверка убила
// процесс уже свободной сессии и 210 с ждала вести об оборванном ходе
test("ход кончился раньше, чем проверка его отпустила: слова сразу, часы не шли. Модель не дождалась команды — её поступок; ход оборван или команда вышла сама — красный", async () => {
  const cs = "mid-abc123@m1", early = `ход ${cs} кончился раньше, чем проверка его отпустила`;
  for (const [what, end, out] of [
    ["не дождалась", [{ kind: "end", stop: "done", text: "готово" }], `✓ посреди хода · не проверено: ${early}: «готово» · 0 мс`],
    ["оборван", [{ kind: "end", stop: "interrupted" }], `✗ посреди хода · утверждение · ${early}: «interrupted»`],
    ["команда вышла", [{ kind: "tool", id: "t2", text: "отпущено" }, { kind: "end", stop: "done", text: "готово" }], `✗ посреди хода · утверждение · ${early}: «готово»`],
  ]) {
    const s = stand();
    await s.finish(s.t.run(async (t) => {
      const x = await t.session({ name: "mid" });
      await t.step("посреди хода", async () => {
        const hold = await x.hold(), all = s.history[cs], id = all.find((r) => r.kind === "out").parts[0].id;
        await hold.still();
        for (const r of end) all.push({ talk: "t-" + cs, seq: all.length + 1, at: 0, session: cs, ...r, ...(r.id ? { id } : {}) });
        await hold.release();
      });
    }));
    assert.deepEqual([what, ...s.out], [what, out]);
    assert.equal(s.clock.now(), new FakeClock().now());
  }
  const step = HARNESS.codex.command("npm test"), text = script(step, step, say("готово"));
  assert.equal(text.split(step.note).length, 2);
  assert.deepEqual(parse(text), [tool("exec_command", step.fields), tool("exec_command", step.fields), say("готово")]);
});

// чьё: факт дев-флота 31 дек. (прогон 52951659624) — Haiku запустила фоновую команду обычной, и проверка ждала работу весь бюджет
test("команду просили в фоне, а модель запустила обычной: ход отпущен и попрошен ещё раз, часы не шли; дважды — её поступок", async () => {
  for (const [fore, turns, out] of [[0, 1, "✓ фон · t2 · 0 мс"], [1, 2, "✓ фон · t4 · 0 мс"], [2, 2, "✓ фон · не проверено: команда дважды запущена не в фоне · 0 мс"]]) {
    const s = stand({ fore });
    await s.finish(s.t.run(async (t) => {
      const x = await t.session({ name: "bg" });
      await t.step("фон", async () => (await x.behind()).call.id);
    }));
    assert.deepEqual([fore, s.sent("message").length, ...s.out], [fore, turns, out]);
    assert.equal(s.clock.now(), new FakeClock().now());
  }
});

// чьё: факт CI 31 дек. (прогон 52955694291, Windows) — сообщение стояло в очереди, и проверка приняла за его ход прошлый
test("сообщения о фоновой команде среди записей ещё нет, а прошлый ход кончен — проверка ждёт своего", async () => {
  const s = stand();
  let sent = 0, before;
  s.transport.call = ((call) => async (f) => {
    if (f.type === "message" && ++sent === 2) before = [...s.history[f.to]];
    if (f.type !== "session.watch" || before === undefined) return call(f);
    const events = before;
    before = undefined;
    return { type: "reply", id: f.id, ok: true, result: { seq: events.length, events } };
  })(s.transport.call);
  await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "bg" });
    await x.turn(script(say("готово")));
    await t.step("фон", async () => (await x.behind()).call.id);
  }), 3000);
  assert.deepEqual([sent, before, ...s.out], [2, undefined, "✓ фон · t3 · 1000 мс"]);
});

// чьё: факт CI 22 дек. (прогон 51052792458) — двойник модели записал файл раньше, чем Claude Code снял его: откат вернул уже новый текст,
// и проверка ждала прежний весь бюджет
test("правка, которую потом откатывают, идёт после снимка файлов: показ отката ещё называет причину — ход стоит; снимка нет вовсе — красный с этой причиной", async () => {
  const edited = (shown) => {
    const s = stand(), order = [];
    s.transport.call = ((call) => async (f) => {
      if (f.type === "session.rewind") return order.push("показ"), { type: "reply", id: f.id, ok: true, result: shown(order.length) };
      if (f.type === "shell.run" && /writeFileSync/.test(f.script)) order.push("ворота");
      return call(f);
    })(s.transport.call);
    let id;
    const run = s.t.run(async (t) => {
      const x = await t.session({ name: "rw" });
      await t.step("правка", async () => void (id = await x.edit(tool("Write", { file_path: "a" }), say("записан"))));
    });
    return { s, order, run, id: () => id };
  };
  const late = edited((n) => (n < 3 ? { gone: 1, nofiles: "снимка нет" } : { gone: 1, files: [] }));
  assert.equal(await late.s.finish(late.run, 4000), 0);
  assert.deepEqual(late.order, ["показ", "показ", "показ", "ворота"]);
  assert.deepEqual(late.s.calls.find((f) => f.type === "message").to, "rw-abc123@m1");
  assert.match(late.id(), /^u\d+$/);
  const never = edited(() => ({ gone: 1, nofiles: "снимка нет" }));
  assert.equal(await never.s.finish(never.run, 10_000), 1);
  assert.match(never.s.out.join("\n"), /✗ правка .*снимок файлов.*снимка нет/);
  assert.ok(!never.order.includes("ворота"));
});

// чьё: код — человеку проверки нельзя быть на связи (переписка с человеком): соединения картины нет, строка сессии читается запросом
test("человек не на связи: без соединения картины проверка идёт перечитыванием — тот же вход, тот же итог", async () => {
  const s = stand({ kit: { away: true } });
  let opened = false;
  const open = s.transport.open;
  s.transport.open = (...a) => ((opened = true), open(...a));
  s.transport.call = ((call) => async (f) => (f.type === "fleet.list" ? { ok: true, result: { machines: [], sessions: Object.values(s.sessions), people: [] } } : call(f)))(s.transport.call);
  let reply;
  const code = await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "room" });
    await t.step("ход", async () => void (reply = await x.turn("раз")));
  }));
  assert.equal(code, 0);
  assert.equal(opened, false);
  assert.equal(textOf(reply.records), "ответ 2");
});

// чьё: слово пользователя 1 дек. 2026 — «чтоб сразу все следующие фейлы были чётко ясными и прослеживались»
test("дело красного шага: шаг и причина, запросы шага с trace и исходом, своя сессия с хвостом разговора; у зелёной проверки дела нет", async () => {
  const s = stand({ mode: "never" });
  await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "rw" });
    await t.step("зелёный шаг со своим запросом", () => t.must("whoami", {}));
    await t.step("ход записал файл", async () => {
      await t.call("нет такого запроса", {});
      await x.turn("пиши");
    });
  }), 5000);
  assert.equal(s.cases.length, 1);
  const c = s.cases[0];
  assert.equal(c.step, "ход записал файл");
  assert.match(c.why, /^ждал: итог хода rw-abc123@m1/);
  assert.equal(c.cause, "причина не установлена");
  assert.deepEqual([c.check, c.tag, c.machines], ["эталон", "abc123", ["m1"]]);
  // запросы — только упавшего шага; trace у каждого тот, что ушёл флоту
  assert.deepEqual(c.calls.map((q) => [q.type, q.ok, q.word]).slice(0, 2), [["нет такого запроса", false, "unknown_type"], ["message", true, undefined]]);
  assert.ok(!c.calls.some((q) => q.type === "whoami"));
  for (const q of c.calls) assert.ok(s.calls.some((f) => f.type === q.type && f.trace === q.trace), `trace запроса ${q.type} не тот, что ушёл флоту`);
  assert.deepEqual(c.sessions.map((x) => [x.callsign, x.row.state, x.tail.at(-1).kind, x.tail.at(-1).text]), [["rw-abc123@m1", "busy", "in", "пиши"]]);

  const green = stand();
  await green.finish(green.t.run(async (t) => { await t.step("шаг", async () => {}); }));
  assert.equal(green.cases.length, 0);
});

// чьё: дизайн «Правило живых проверок» (совет 3 дек. 2026), правило 1; факт — полный живой список 3 дек.: на просьбу «серверe1b268» модель ответила
// «Серверe1b268», шаг «своя сессия ответила своим словом» красный
test("метка в ответе: находится без учёта регистра и внутри слова; чужой метки нет; текст как есть — только за двойником модели", async () => {
  const s = stand({ kit: { tag: "e1b268", lacks: () => false } });
  let reply;
  const code = await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "srv" });
    await t.step("ход", async () => void (reply = await x.turn(script(say("серверE1B268")))));
  }));
  assert.equal(code, 0);
  assert.equal(textOf(reply.records), "СерверE1B268."); // модель начала с заглавной и поставила точку; метка — внутри слова, другим регистром
  assert.equal(reply.has(), true); // метка проверки
  assert.equal(reply.has("E1b2"), true); // переданная метка
  // факт — полный живой список 47177375523 (3 дек.): на просьбу «слово-afe555» модель ответила «slovo-afe555»; кириллическую метку сверка не берёт
  assert.throws(() => reply.has("серверe1b268"), /только латиница, цифры и дефис/);
  assert.equal(reply.has("abc123"), false);
  // чьё: факт — выкладка на дев-флот 48813754274 (11 дек.): на просьбу о строке общей инструкции модель процитировала заголовок её блока —
  // путь файла; сверка пути упала на стороже меток, и шаг «память целиком» стал красным при доставленной памяти
  const head = stand({ kit: { tag: "e1b268", lacks: () => false } });
  let cited;
  await head.finish(head.t.run(async (t) => void (cited = await (await t.session({ name: "srv" })).turn(script(say("Contents of /home/u/memory/fleet/CLAUDE.md e1b268"))))));
  assert.deepEqual([cited.has("box-fleet-3317"), cited.has("fleet/CLAUDE.md")], [false, true]);
  // чьё: тикет «отказ шага называет, что видел» — в причине отказа стоит, что модель сказала вместо метки
  assert.equal(reply.quote, "ответ модели: «СерверE1B268.»");
  assert.throws(() => reply.scripted, /текст ответа настоящей модели проверка не читает/);
  const box = stand({ kit: { lacks: (what) => what === "mind" } });
  await box.finish(box.t.run(async (t) => void (reply = await (await t.session({ name: "srv" })).turn(script(say("слово"))))));
  assert.equal(reply.scripted, "Слово.");
});

// чьё: дизайн «Правило живых проверок», правило 6; факт 3 дек. — «сказанное голосом»: модель отказала на текст хода, шаг ждал слова до предела
test("конец хода — отказ модели или ошибка: шаг красный сразу, со словом причины и словами записи конца хода; часы не двигались", async () => {
  const no = stand();
  const code = await no.finish(no.t.run(async (t) => {
    const x = await t.session({ name: "rw" });
    await t.step("сказанное голосом", () => x.turn("конец refused: не могу помочь с этим"));
  }));
  assert.equal(code, 1);
  assert.deepEqual(no.out, ["✗ сказанное голосом · модель отказала · ход rw-abc123@m1: не могу помочь с этим"]);
  assert.equal(no.lines[0].cause, "модель отказала");
  assert.equal(no.sent("machine.journal").length, 0); // причину назвал конец хода: журнал не читается
  assert.equal(no.clock.now(), new FakeClock().now());

  // ошибка хода: слово причины — по журналу машины; в нём ответы 503 на вызовы модели этой сессии за время шага
  const cs = "rw-abc123@m1", call = (status, callsign = cs) => ({ t: 0, part: "host", level: "warn", msg: "call", callsign, status });
  const err = stand({ journal: [call(503), call(503), call(429), call(502, "чужая@m1")] });
  await err.finish(err.t.run(async (t) => {
    const x = await t.session({ name: "rw" });
    await t.step("ход", () => x.turn("конец error: вызов модели отклонён (503)"));
  }));
  assert.deepEqual(err.out, ["✗ ход · провайдер (503) · ошибка хода rw-abc123@m1: вызов модели отклонён (503)"]);
  assert.deepEqual(err.sent("machine.journal").map((c) => [c.to, c.session]), [["@m1", cs]]);
  assert.equal(err.cases[0].cause, "провайдер (503)");
});

// чьё: факт 3 дек. 2026 — за день 4 красных, все «утверждение», а родов три: ответ модели не тот, пустая страница на смене версии служб,
// сетевой отказ запроса самой проверки («база сайта одна · fetch failed»); слово тикета — «утверждение» только у упавшего утверждения
test("слово «утверждение» — только у упавшего утверждения: брошенный fetch и отказ флота — «причина не установлена», отказ модели — своё слово; итог считает их раздельно", async () => {
  const red = async (label, fn) => {
    const s = stand();
    assert.equal(await s.finish(s.t.run(async (t) => {
      const x = await t.session({ name: "rw" });
      await t.step(label, () => fn(t, x));
    })), 1);
    return s;
  };
  // запрос самой проверки не дошёл: fetch бросил TypeError — проверка ничего не утверждала; слова ошибки остаются в строке шага
  const net = await red("база сайта одна", () => { throw new TypeError("fetch failed"); });
  assert.deepEqual(net.out, ["✗ база сайта одна · причина не установлена · fetch failed"]);
  assert.equal(net.cases[0].cause, "причина не установлена");
  // по ней, как по вышедшему ожиданию, читается журнал машины: 5xx за время шага назвал бы «провайдер»
  assert.equal(net.sent("machine.journal").length, 1);
  // утверждение проверки и assert из node:assert — один признак
  const own = await red("ответ тот", () => { throw new Failed("в ответе нет метки"); });
  assert.deepEqual(own.out, ["✗ ответ тот · утверждение · в ответе нет метки"]);
  assert.equal(own.sent("machine.journal").length, 0);
  const node = await red("строк две", () => assert.equal(1, 2, "строк: 1"));
  assert.deepEqual(node.out, ["✗ строк две · утверждение · строк: 1"]);
  // флот отказал запросу проверки — не утверждение
  const no = await red("запрос принят", (t) => t.must("нет.такого", {}));
  assert.deepEqual(no.out, ["✗ запрос принят · причина не установлена · нет.такого: unknown_type нет.такого"]);
  const model = await red("сказанное голосом", (_t, x) => x.turn("конец refused: не могу помочь с этим"));
  assert.equal(model.lines[0].cause, "модель отказала");
  // итог прогона («красных шагов 5: …») — счёт по словам строк шагов
  assert.equal(causes([net, own, node, no, model].flatMap((s) => s.lines)), "причина не установлена 2 · утверждение 2 · модель отказала 1");
});

// чьё: дизайн «Правило живых проверок», правило 6 — проверки, которые сами ждут отказ или ошибку («ошибки на виду», «годных аккаунтов нет»)
test("проверка ждёт отказ сама: с fails: true конец хода «ошибка» шаг не красит — итог хода с записью конца у проверки", async () => {
  const s = stand();
  let cut, held;
  const code = await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "rw" });
    await t.step("ход кончился ошибкой", async () => void (cut = await x.turn("конец error: годных аккаунтов нет", undefined, { fails: true })));
    await t.step("ход посреди шага кончился обычно", async () => void (held = await (await x.hold()).release({ fails: true })));
  }));
  assert.equal(code, 0);
  assert.deepEqual([cut.end.stop, cut.end.why], ["error", "годных аккаунтов нет"]);
  assert.equal(held.end.stop, "done");
});

// чьё: дизайн «Правило живых проверок», правило 6; факт 3 дек. — провайдер отвечал 503, ход растягивался до предела (4 красных из 13)
test("слово причины «провайдер» — по строкам журнала машины: ход не кончился за бюджет, в журнале отказ провайдера — «провайдер (код)»; строк нет — «причина не установлена»", async () => {
  const run = async (journal) => {
    const s = stand({ mode: "never", journal });
    await s.finish(s.t.run(async (t) => {
      const x = await t.session({ name: "eng" });
      await t.step("инструменты флота", () => x.turn("пиши"));
    }), 5000);
    return s;
  };
  const line = (status) => ({ t: 0, part: "host", level: "warn", msg: "call", callsign: "eng-abc123@m1", status });
  const hot = await run([line(503), line(529), line(503), { ...line(500), msg: "route" }]);
  assert.match(hot.out[0], /^✗ инструменты флота · провайдер \(503, 529\) · ждал: итог хода eng-abc123@m1/);
  assert.equal(hot.lines.at(-1).cause, "провайдер (503, 529)");
  // факт 18 дек. 2026 — у аккаунта ChatGPT дев-флота кончилась подписка: провайдер отвечал 400 любой модели, семь строк списка вышли
  // «причина не установлена» (прогон 50318203408). Отказ провайдера самому вызову — тоже «провайдер»
  const no = await run([line(400), line(429)]);
  assert.match(no.out[0], /^✗ инструменты флота · провайдер \(400\) · ждал: итог хода eng-abc123@m1/);
  assert.equal(no.cases[0].cause, "провайдер (400)");
  // отказы лимита и негодного токена (429, 401) — не провайдер: с ними вызов уходит на следующий аккаунт
  const calm = await run([line(429), line(401)]);
  assert.match(calm.out[0], /^✗ инструменты флота · причина не установлена · ждал: итог хода/);
  assert.equal(calm.lines.at(-1).cause, "причина не установлена");
  assert.equal(calm.cases[0].cause, "причина не установлена");
});

// чьё: факт 9 дек. 2026 — три выкладки на дев-флот красные (прогоны 48330771353, 48330853144, 48335162010): аккаунты проекта горячие,
// посредник отказал вызовам «429 no_account», все 17 красных шагов — «причина не установлена», то есть стоп выкладки на прод при верном продукте
test("слово причины «окружение» — годных аккаунтов нет: строка account.wait журнала своей сессии либо слово no_account в отказе шага; старше 5xx; итог считает его отдельно", async () => {
  const cs = "eng-abc123@m1", why = "аккаунты проекта горячие, до 14:30";
  const wait = (callsign = cs) => ({ t: 0, part: "host", level: "warn", msg: "account.wait", callsign, wait: 1, why });
  const call = (status) => ({ t: 0, part: "host", level: "warn", msg: "call", callsign: cs, status });
  const run = async (journal, fn = (_t, x) => x.turn("пиши")) => {
    const s = stand({ mode: "never", journal });
    await s.finish(s.t.run(async (t) => {
      const x = await t.session({ name: "eng" });
      await t.step("инструменты флота", () => fn(t, x));
    }), 5000);
    return s;
  };
  const hot = await run([wait()]);
  assert.match(hot.out[0], /^✗ инструменты флота · окружение \(аккаунты: аккаунты проекта горячие, до 14:30\) · ждал: итог хода eng-abc123@m1/);
  assert.equal(hot.cases[0].cause, `окружение (аккаунты: ${why})`);
  assert.equal(hot.sent("machine.journal").length, 1); // то же одно чтение журнала, что у «провайдера»
  // вызов до провайдера не дошёл: «окружение» старше 5xx того же шага
  const both = await run([call(503), wait()]);
  assert.equal(both.lines.at(-1).cause, `окружение (аккаунты: ${why})`);
  // строки нет или она чужой сессии — причина не установлена
  const calm = await run([wait("чужая@m1")]);
  assert.equal(calm.lines.at(-1).cause, "причина не установлена");
  // отказ шага сам несёт слово посредника (смена модели): тот же признак, строки журнала нет
  const refused = await run([], () => { throw new Refused("session.update", "model_refused", "box-2: 429 no_account: аккаунты проекта горячие, до 14:30"); });
  assert.equal(refused.lines.at(-1).cause, "окружение (аккаунты)");
  // упавшее утверждение остаётся утверждением
  const own = await run([wait()], () => { throw new Failed("в ответе no_account"); });
  assert.equal(own.lines.at(-1).cause, "утверждение");
  assert.equal(causes([hot, both, calm, refused, own].flatMap((s) => s.lines)), "окружение 3 · причина не установлена 1 · утверждение 1");
});

// чьё: факт 22 дек. 2026 — три полных списка дев-флота (50994641110, 51003988423, 51008130627) красные от слов «GitHub не ответил за 8 с»
test("слово причины «окружение» — провайдер промолчал о каталоге моделей: служба назвала его и свой предел; другой отказ каталога и молчание самих служб — нет", async () => {
  const cause = async (word, why) => {
    const s = stand({ mode: "never", journal: [] });
    await s.finish(s.t.run(async (t) => {
      await t.session({ name: "eng" });
      await t.step("сессия открыта", () => { throw new Refused("session.open", word, why); });
    }), 5000);
    return s.lines.at(-1).cause;
  };
  assert.equal(await cause("catalog_failed", "каталог chatgpt: GitHub не ответил за 8 с"), "окружение (каталог: GitHub не ответил)");
  assert.equal(await cause("catalog_failed", "каталог muse: провайдер не ответил за 8 с"), "окружение (каталог: провайдер не ответил)");
  for (const [word, why] of [
    ["catalog_failed", "каталог chatgpt: GitHub не ответил — fetch failed"],
    ["catalog_failed", "каталог chatgpt: репо OpenAI ответило 500"],
    ["catalog_failed", "каталог chatgpt: в файле репо OpenAI нет списка моделей"],
    ["timeout", "каталог chatgpt: службы не ответили за 10 с"],
  ]) assert.equal(await cause(word, why), "причина не установлена", why);
});

// чьё: факт 22 дек. 2026 — прогон 51184134372: сервер истории ответил 502, а шаг вышел «причина не установлена»; правило подтвердила code-dev
test("слово причины «окружение» — история флота не ответила; запрос, который её сервер отверг, и неподключённая база — нет", async () => {
  const cause = async (why) => {
    const s = stand({ mode: "never", journal: [] });
    await s.finish(s.t.run(async (t) => {
      await t.session({ name: "eng" });
      await t.step("размышление", () => { throw new Refused("session.history", "analytics_unavailable", why); });
    }), 5000);
    return s.lines.at(-1).cause;
  };
  assert.equal(await cause("ClickHouse ответил 502: error code: 502"), "окружение (история: ClickHouse ответил 502)");
  assert.equal(await cause("The operation was aborted due to timeout"), "окружение (история: ClickHouse не ответил)");
  for (const why of ["ClickHouse ответил 400: Code: 62. DB::Exception: Syntax error", "ClickHouse ответил 500: Code: 47. DB::Exception: Unknown identifier", "аналитика не подключена"]) assert.equal(await cause(why), "причина не установлена", why);
});

// чьё: решение хозяйки проверок 23 дек. 2026 — выкладка 51215025466: три запроса раннера оборваны по дороге, причина вышла «не установлена»
test("слово причины «окружение» — запрос проверки оборвался по дороге; наш адрес не отвечает и отказ самого флота — нет", async () => {
  const cause = async (word, why) => {
    const s = stand({ mode: "never", journal: [] });
    assert.equal(await s.finish(s.t.run(async (t) => {
      await t.session({ name: "eng" });
      await t.step("строка пришла", () => { throw new Refused("log.query", word, why); });
    }), 5000), 1);
    assert.equal(s.sent("log.query").length, 0); // запроса обвязка не повторяет
    return s.lines.at(-1).cause;
  };
  assert.equal(await cause("offline", "fetch failed: read ECONNRESET"), "окружение (сеть: ECONNRESET)");
  assert.equal(await cause("offline", "fetch failed: UND_ERR_SOCKET other side closed"), "окружение (сеть: UND_ERR_SOCKET)");
  for (const [word, why] of [
    ["offline", "fetch failed: connect ECONNREFUSED 127.0.0.1:8787"],
    ["offline", "fetch failed: getaddrinfo ENOTFOUND fleet.example.com"],
    ["offline", "машина m1 не на связи"],
    ["module_failed", "fetch failed: read ECONNRESET"],
  ]) assert.equal(await cause(word, why), "причина не установлена", why);
});

// чьё: решение хозяйки проверок и code-dev 22 дек. 2026 — «провайдер» только по его отказу в журнале: сломанный переводчик обязан быть красным
test("строка о чужом провайдере (outer): его отказ и пропажа модели — «окружение»; негодный запрос и упавшее утверждение — красные", async () => {
  const cs = "eng-abc123@m1", call = (status, by) => ({ t: 0, part: "proxy", level: "warn", msg: "call", callsign: cs, status, ...by });
  const cause = async (outer, journal, fn = (x) => x.turn("пиши")) => {
    const s = stand({ mode: "never", journal, outer });
    await s.finish(s.t.run(async (t) => {
      const x = await t.session({ name: "eng" });
      await t.step("смена", () => fn(x));
    }), 5000);
    return s.lines.at(-1).cause;
  };
  const key = { key: "orcarouter" }, gone = () => { throw new Refused("session.update", "no_model", "у провайдера orcarouter нет модели deepseek/x-free; похожие: deepseek/y"); };
  assert.equal(await cause(true, [call(429, key), call(503, key)]), "окружение (провайдер: 429, 503)");
  assert.equal(await cause(true, [], gone), "окружение (каталог: модель deepseek/x-free исчезла из каталога orcarouter)");
  // запрос негоден — его собрал наш переводчик
  assert.equal(await cause(true, [call(400, key)]), "провайдер (400)");
  assert.equal(await cause(true, [call(429, key)], () => { throw new Failed("команда хода не вернула «22»"); }), "утверждение");
  // лимит аккаунта Claude ведёт выбор аккаунта и здесь
  assert.equal(await cause(true, [call(429, { account: "claude/a" })]), "причина не установлена");
  // остальным строкам пропавшая модель и отказ ключа — красные
  assert.equal(await cause(false, [], gone), "причина не установлена");
  assert.equal(await cause(false, [call(429, key)]), "провайдер (429)");
});

// чьё: дизайн «Правило живых проверок», правило 2; факт 4 дек. — «база сайта одна»: после отказа not_owner настоящая модель задала вопрос
// человеку, сессия встала в «ждёт ответа», конца хода не было — шаг ждал его до конца бюджета (прогоны 47231760022 и 47260541109)
test("ожидаемый отказ читается из записи результата: после отказа модель задала вопрос, конца хода нет — слова отказа у проверки, сессия снова свободна, часы не двигались", async () => {
  const s = stand({ asks: true, refuse: { mcp__fleet__site_db: "not_owner: сайт выложила другая сессия" } });
  let refusal, next;
  const code = await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "st" });
    await t.step("чужой сессии база отказана", async () => void (refusal = await x.refusal(tool("mcp__fleet__site_db", { name: "a" }))));
    await t.step("следующий ход той же сессии принят и кончен", async () => void (next = await x.turn("дальше")));
  }));
  assert.equal(code, 0, s.out.join(" | "));
  assert.equal(refusal, "not_owner: сайт выложила другая сессия");
  // ход остановила обвязка: сессия остановлена и поднята, вопрос модели проверку не задержал
  assert.deepEqual(s.calls.filter((c) => c.type === "session.stop" || c.type === "session.start").map((c) => [c.type, c.to]), [["session.stop", "st-abc123@m1"], ["session.start", "st-abc123@m1"]]);
  assert.equal(next.end.stop, "done");
  assert.equal(s.clock.now(), new FakeClock().now());

});

// чьё: дизайн «Правило живых проверок», правило 4 — сбой уборки проверку не роняет, но виден строкой
test("уборка получила отказ: строка «уборка не прошла» со словом, код выхода 0", async () => {
  const s = stand();
  assert.equal(await s.finish(s.t.run(async (t) => {
    await t.step("сайт выложен", async () => void t.defer("сайт a", (go) => go("site.remove", { name: "a" })));
  })), 0);
  assert.deepEqual(s.out, ["✓ сайт выложен · 0 мс", "уборка не прошла: сайт a — unknown_type site.remove"]);
});

// чьё: дизайн «Правило живых проверок», правило 2; факт 3 дек. — «база сайта»: после отказа not_owner настоящая модель второй вызов не делает,
// красный говорил «вызова site_db в разговоре нет»
test("отказ вызова: ожидаемый — ходом с одним вызовом, ответ — слова отказа; неожиданный посреди сценария — «шаг k отказан: слово»", async () => {
  const s = stand({ refuse: { mcp__fleet__site_remove: "not_owner: сайт выложила другая сессия" } });
  let refusal;
  const code = await s.finish(s.t.run(async (t) => {
    const x = await t.session({ name: "st" });
    await t.step("чужой сессии удаление отказано", async () => void (refusal = await x.refusal(tool("mcp__fleet__site_remove", { name: "a" }))));
    await t.step("вызов, который прошёл, отказом не считается", () => x.refusal(tool("mcp__fleet__site_db", { name: "a" })));
  }));
  assert.equal(refusal, "not_owner: сайт выложила другая сессия");
  assert.equal(code, 1);
  assert.equal(s.out.at(-1), "✗ вызов, который прошёл, отказом не считается · утверждение · mcp__fleet__site_db не отказан: mcp__fleet__site_db сделано");

  const mid = stand({ refuse: { mcp__fleet__site_remove: "not_owner: сайт выложила другая сессия" } });
  await mid.finish(mid.t.run(async (t) => {
    const x = await t.session({ name: "st" });
    await t.step("два вызова в одном ходе", async () => {
      const { records } = await x.turn(script(tool("Write", { file_path: "a" }), tool("mcp__fleet__site_remove", { name: "a" }), tool("mcp__fleet__site_db", { name: "a" }), say("готово")));
      assert.equal(answerOf(records, "Write").refused, false);
      answerOf(records, "site_db");
    });
  }));
  assert.deepEqual(mid.out, ["✗ два вызова в одном ходе · утверждение · шаг 2 отказан: not_owner: сайт выложила другая сессия — вызова site_db после него нет"]);
});

// чьё: дизайн «Страница узнаёт об изменении», шаг 6 — проверка ждёт кадр «изменилось» на своём втором соединении страницы, а не время
test("своё соединение страницы: кадр будит ожидание без хода часов; закрывает его уборка", async () => {
  const s = stand();
  let first;
  const code = await s.finish(s.t.run(async (t) => {
    first = t.feed();
    await t.step("снимок и кадр", async () => {
      await t.wait("снимок картины", () => first.frames[0]?.type === "roster");
      queueMicrotask(() => s.tell({ type: "changed", from: ".prefs" }));
      await t.wait("кадр «изменилось»", () => first.frames.some((f) => f.type === "changed" && f.from === ".prefs"));
    });
  }));
  assert.equal(code, 0, s.out.join(" | "));
  assert.equal(s.clock.now(), new FakeClock().now());
  assert.deepEqual(first.frames.map((f) => f.type), ["roster", "changed"]);
  assert.equal(s.links.size, 0);
});

/** Поддельный флот, где Keeper машины m1 не на связи, пока тест не вернёт связь: запросы к машине отказывают словом offline, как объект машины. */
function dropped(s) {
  let up = false;
  s.transport.call = ((call) => async (f) => (f.type === "shell.run" && !up ? (s.calls.push(f), { type: "reply", id: f.id, ok: false, error: "offline", why: "Keeper машины m1 не на связи" }) : call(f)))(s.transport.call);
  return () => ((up = true), s.tell({ type: "roster.delta", rev: 1000, machines: [{ name: "m1", owner: "~t@box.test", online: true, keeper: true, since: 0 }] }));
}

// чьё: факт — прогон 48893126895: связь Keeper дев-машины оборвалась на 1,3 с, shell.run отказал offline, шаг встал красным при верном продукте
test("связь машины оборвалась: запрос к ней отказал offline — обвязка ждёт связь машины в картине флота и шлёт запрос заново, часы не двигались", async () => {
  const s = stand();
  const back = dropped(s);
  let r;
  const code = await s.finish(s.t.run(async (t) => {
    await t.step("скрипт на машине", async () => {
      queueMicrotask(back);
      r = await t.shell("m1", { shell: "node", script: "1" });
    });
  }));
  assert.equal(code, 0, s.out.join(" | "));
  assert.equal(r.state, "done");
  assert.equal(s.sent("shell.run").length, 2);
  assert.equal(s.clock.now(), new FakeClock().now());
});

test("связь машины не вернулась: красный называет ожидание связи, а запрос ушёл один раз; отказ другим словом и обрыв после отправки — красный сразу, без повтора", async () => {
  const s = stand();
  dropped(s);
  const code = await s.finish(s.t.run(async (t) => {
    await t.step("скрипт на машине", () => t.shell("m1", { shell: "node", script: "1" }));
  }), 6000);
  assert.equal(code, 1);
  assert.match(s.out.join(" | "), /ждал: Keeper машины m1 не на связи: связь в картине флота/);
  assert.equal(s.sent("shell.run").length, 1);

  // отказ другим словом и offline запросу, который машина уже получила (связь оборвалась до ответа): повтора нет — исполнен ли он, неизвестно
  for (const [word, why, seen] of [["forbidden", "до машины вы не достаёте", /shell\.run: forbidden/], ["offline", "Keeper машины m1 ушёл со связи", /shell\.run: offline Keeper машины m1 ушёл со связи/], ["offline", "Keeper машины m1 подключился заново", /shell\.run: offline Keeper машины m1 подключился заново/]]) {
    const other = stand();
    other.transport.call = ((call) => async (f) => (f.type === "shell.run" ? (other.calls.push(f), { type: "reply", id: f.id, ok: false, error: word, why }) : call(f)))(other.transport.call);
    assert.equal(await other.finish(other.t.run(async (t) => {
      await t.step("скрипт на машине", () => t.shell("m1", { shell: "node", script: "1" }));
    })), 1);
    assert.match(other.out.join(" | "), seen);
    assert.equal(other.sent("shell.run").length, 1);
    assert.equal(other.clock.now(), new FakeClock().now());
  }
});

// чьё: факт дев-флота 17 дек. — провайдер не назван: обвязка брала первую модель каталога Muse, первой там стояла модель картинок, ход падал
test("провайдер пробных сессий не назван: шаг красный до открытия сессии со словами, что задать", async () => {
  const s = stand({ kit: { seat: {} } });
  assert.equal(await s.finish(s.t.run((t) => t.step("открыть сессию", () => t.session({ name: "s" })))), 1);
  assert.equal(s.sent("session.open").length, 0);
  assert.equal(s.sent("keys.models").length, 0);
  assert.match(s.out[0], /^✗ открыть сессию · .*провайдер пробных сессий не назван: задайте SB2_KEY и SB2_MODEL/);
});

// чьё: факт 2 янв. 2027 — прогон 53251434619: «процесс сессии сменился: был 75 101 114 120, стал 75 114 120» — кончился чужой процесс со словом claude
test("процесс сессии — по записи держателя: чужой со словом claude начался и кончился — тот же; сменился процесс сессии — другой, оба названы; записи нет — так и сказано", async (c) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sb-proc-")), serial = "s-00000000-0000-4000-8000-000000000001";
  c.after(() => fs.rmSync(home, { recursive: true }));
  fs.mkdirSync(path.join(home, "procs"));
  const file = path.join(home, "procs", serial + ".json");
  const holds = (pid, start) => fs.writeFileSync(file, JSON.stringify({ id: serial, holder: pid - 1, pid, start, programs: [{ name: "holder", version: "ab" }, { name: "claude", version: "0.3.357" }] }));
  const s = stand(), seen = [];
  // скрипт машины исполняется по-настоящему: его вход — папка флота на диске
  s.transport.call = ((call) => async (f) => (f.type !== "shell.run" || f.script.includes("tmpdir") ? call(f) : { type: "reply", id: f.id, ok: true, result: { run: "r", state: "done", out: execFileSync(process.execPath, ["--input-type=module", "-e", f.script], { env: { ...process.env, SB_HOME: home }, encoding: "utf8" }) } }))(s.transport.call);
  // часы стенда стоят: настоящий процесс ждут по его событиям
  const code = await s.t.run(async (t) => {
    const x = await t.session({ name: "pr" });
    s.push(x.callsign, { serial });
    const look = async () => seen.push(await x.proc());
    await t.step("процесс сессии", async () => {
      holds(75, 1_798_866_273_000);
      await look();
      const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "claude"], { stdio: "ignore" });
      await once(other, "spawn");
      await look();
      other.kill();
      await once(other, "exit");
      await look();
      holds(140, 1_798_866_300_000);
      await look();
      fs.rmSync(file);
      await look();
    });
  });
  assert.equal(code, 0, s.out.join(" | "));
  const was = { pid: 75, who: "claude 0.3.357, процесс 75, запущен 2027-01-02T05:04:33.000Z" };
  assert.deepEqual(seen, [was, was, was, { pid: 140, who: "claude 0.3.357, процесс 140, запущен 2027-01-02T05:05:00.000Z" }, { who: "процесса нет" }]);
});
