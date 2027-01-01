// Эталоны движка Codex: сессию на аккаунте ChatGPT ведёт официальный агент OpenAI в режиме сервера приложения (codex app-server). На стенде —
// настоящее ядро, модуль «модель сессии» и чат, поддельный посредник машины, поддельный процесс Codex у поддельного держателя
// (stand/codex.ts): формы его запросов и уведомлений — записи пробы на настоящем Codex 0.177.4. Источник свойства — над каждым эталоном.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CODEX_PROGRAM, codexSecret, denialOf, RULES } from "@sb/protocol";
import type { Module } from "../src/core/contract.ts";
import { make as model } from "../src/modules/model/model.ts";
import { cutOf } from "../src/core/engine/codex-turns.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as points } from "../src/modules/points/points.ts";
import { Disk } from "../src/core/store.ts";
import { hookCommand } from "../src/core/engine/codex.ts";
import { CODEX_BIN, FakeProxy, MACHINE_PASS, probe, signal, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
let blocks: Server | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
  blocks?.closeAllConnections();
  blocks?.close();
  blocks = undefined;
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
const C1 = "chatgpt/c1@example.com";
const GPT = "gpt-5.5";
const CHATGPT = { key: "chatgpt", model: GPT };

/** Флот на стенде: один аккаунт ChatGPT у служб, каталог провайдера chatgpt, модуль «модель сессии» и чат; more — модули сверх них. */
async function fleet(...more: Module[]): Promise<Stand> {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
  st = await stand({ home, modules: [chat(), model(), ...more] });
  return answering(st);
}
function answering(s: Stand): Stand {
  s.services.handlers["keys.list"] = () => ({ keys: [{ name: C1, protocol: "chatgpt", at: 1, tail: "tail" }] });
  s.services.handlers["keys.models"] = () => ({ models: [{ id: GPT, window: 258_400, efforts: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"] }] });
  return s;
}
/** Подмена Host: прежний останавливается, процессы у держателей живут; новый Host на той же папке и тех же держателях подключается к ним. */
async function swap(): Promise<Stand> {
  const { home, holders } = st!;
  await st!.kernel.shutdown("подмена");
  st = answering(await stand({ home, holders, modules: [chat(), model()], start: false }));
  await st.kernel.start();
  return st;
}
/** Сообщение человека элементом хода. */
const said = (clientId: string) => ({ type: "userMessage", clientId, content: [] });
/** Сообщение человека принято; ход дошёл до нынешнего процесса Codex — n-й ход этого процесса. */
const say = async (text: string, n: number, more: Record<string, unknown> = {}) => {
  expect((await st!.request("message", { to: CS, text, ...more }, PULT)).ok).toBe(true);
  await until(() => st!.codex(CS)?.turns.length === n, `ход ${n} у Codex`);
};
/** Секреты, которые посредник стенда подписал общему входу Codex и двери событий. */
const row = () => st!.link.rows(CS).at(-1)?.row as any;
const ENTRY = FakeProxy.secretOf("codex"), HOOK = FakeProxy.secretOf("agy-hook");
/** Событие хука Codex в дверь событий Host: адрес — из файла хуков папки данных. */
async function hook(event: Record<string, unknown>, secret = HOOK): Promise<{ status: number; body: any }> {
  const hooks = JSON.parse(readFileSync(join(st!.home, "codex", "hooks.json"), "utf8")).hooks;
  const url = String(hooks.Stop[0].hooks[0].command).split(" ").at(-1)!;
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secret}` }, body: JSON.stringify(event) });
  return { status: r.status, body: await r.json() };
}

describe("движок Codex", () => {
  // чьё: факт — 22 дек. 2026 дочь на Codex звала board_do раньше, чем поднялся сервер флота: «is not a function», поручение вернулось без ответа;
  // опыт 23 дек. на Codex 0.179.0 — без отсрочки в настройках ход ждёт сервер секунду
  it("сервер инструментов поднялся за 3 с — первый ход его видит: и у новой сессии, и после очистки, и у поднятой; ожидание не дольше 10 с", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const turn = async (n: number) => {
      await say(`слово ${n}`, n);
      st!.codex(CS).say("готово");
      st!.codex(CS).end();
      await until(() => st!.talk().filter((r) => r.kind === "end").length === n && row().state === "idle", `ход ${n} кончился`);
    };
    const seen = () => [3000, 10_000, 10_001].map((ms) => st!.codex(CS).sees(ms));
    expect(seen()).toEqual([true, true, false]);
    await turn(1);
    expect((await st!.request("session.rewind", { to: CS }, PULT)).ok).toBe(true);
    await until(() => st!.codex(CS).of("thread/start").length === 2, "новый тред");
    expect(seen()).toEqual([true, true, false]);
    await turn(2);
    expect((await st!.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect((await st!.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    expect([st!.codex(CS).of("thread/resume").length, ...seen()]).toEqual([1, true, true, false]);
  });

  // чьё: слово code-chief, 23 дек. — «строка в журнале, когда инструменты так и не подключились: сейчас это молчит»
  it("сервер инструментов отказал или поднялся позже предела — строка в журнале с его именем и причиной; поднялся вовремя — строки нет", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS), late = () => (st!.journal() as Array<{ msg: string; level: string; why: string }>).filter((l) => l.msg === "codex.tools_late");
    cx.toolServer("ready", 9_000);
    cx.toolServer("ready", 14_200);
    cx.toolServer("failed", 30_000, "timed out after 30 seconds");
    await until(() => late().length === 2, "две строки в журнале");
    expect(late()).toMatchObject([{ level: "warn", why: expect.stringContaining("fleet подключался 14200 мс") }, { level: "warn", why: expect.stringContaining("fleet не подключился: timed out") }]);
  });

  // чьё: дизайн «Паритет харнесов», решение 1; факты проб 15–16 дек. 2026 на Codex 0.177.4 — адреса двери ключами запуска (с ними прямых
  // соединений с chatgpt.com нет), серверы инструментов и доверие хукам параметром thread/start, «разрешено всё» — granular с формами серверов
  it("запуск: app-server с адресами двери посредника и номером сессии, папка данных — в папке Host; thread/start несёт папку, модель, «разрешено всё», сервер инструментов флота и добавку; запись входа — заглушка с секретом посредника", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await cx.settle();
    const door = `${st!.proxy.door}/codex/${s.rec.serial}`;
    expect(cx.command).toBe(CODEX_BIN);
    expect(cx.args).toEqual(["app-server", "-c", `openai_base_url="${door}/codex"`, "-c", `chatgpt_base_url="${door}/backend-api"`]);
    expect(cx.env.CODEX_HOME).toBe(join(st!.home, "codex"));
    expect(st!.holders.spawns[0]!.program).toEqual({ name: "codex", version: CODEX_PROGRAM });
    expect(cx.requests.map((r) => r.method)).toEqual(["initialize", "thread/start"]);
    expect(cx.notes.map((n) => n.method)).toEqual(["initialized"]);
    expect(cx.of("initialize")[0].capabilities).toEqual({ experimentalApi: true });
    const opened = cx.of("thread/start")[0];
    expect(opened).toMatchObject({
      cwd: s.rec.cwd, model: GPT, historyMode: "paginated", sandbox: "danger-full-access",
      approvalPolicy: { granular: { mcp_elicitations: true, rules: false, sandbox_approval: false } },
    });
    expect(opened.config.bypass_hook_trust).toBe(true);
    expect(opened.config.mcp_servers.fleet).toEqual({ url: `${st!.proxy.door}/mcp`, http_headers: { Authorization: `Bearer ${FakeProxy.secretOf(s.rec.serial)}`, "x-sb-tools-lack": "turn_end", "x-sb-answer-budget": "39000" } });
    expect(opened.developerInstructions).toContain(CS);
    // чьё: факт опыта 23 дек. — инструкций сервера Codex модели не показывает: правила флота несёт добавка
    expect(opened.developerInstructions.split(RULES)).toHaveLength(2);
    expect(s.rec.sessionId).toBe(cx.sid);
    // запись входа — вид входа ChatGPT; вместо токена — заглушка с секретом общего входа, настоящего токена и пропуска машины в ней нет
    const auth = JSON.parse(readFileSync(join(st!.home, "codex", "auth.json"), "utf8"));
    expect(auth.auth_mode).toBe("chatgpt");
    expect(codexSecret(auth.tokens.access_token)).toBe(ENTRY);
    expect(codexSecret(auth.tokens.id_token)).toBe(ENTRY);
    expect(JSON.stringify([auth, cx.args, cx.env, cx.requests])).not.toContain(MACHINE_PASS);
    // общие настройки папки данных: обновления и аналитика выключены, сессионного в них нет
    const config = readFileSync(join(st!.home, "codex", "config.toml"), "utf8");
    expect(config).toContain("check_for_update_on_startup = false");
    expect(config).not.toContain(s.rec.serial);
    // чьё: поручение vizmem-lead 1 янв. 2027 — из приложений учётки видно одно видео, прочие закрыты по умолчанию; вход к ним — заглушка, командам модели её не видно
    expect(config).toContain("[apps._default]\nenabled = false");
    expect(config.match(/\[apps\.(?!_default).+\]\nenabled = true/g)).toEqual(["[apps.connector_openai_video_tool]\nenabled = true"]);
    expect(codexSecret(cx.env.CODEX_CONNECTORS_TOKEN!)).toBe(ENTRY);
    expect(config).toContain('exclude = ["CODEX_CONNECTORS_TOKEN"]');
  });

  // чьё: находка 23 дек. 2026, dev-win — файл входа переписывал каждый запуск, Windows не дала подменить его под соседним Codex: EPERM, смена
  // модели на Codex не вышла; слово code-chief — «общий файл входа лучше не переписывать, если он не изменился»
  it("второй запуск Codex файл входа не переписывает: секрет тот же — файл тот же, хотя час другой", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const file = join(st!.home, "codex", "auth.json"), was = statSync(file, { bigint: true });
    st!.clock.advance(3_600_000);
    await st!.open("near", CHATGPT);
    expect(st!.codex("near@laptop").of("thread/start")).toHaveLength(1);
    const now = statSync(file, { bigint: true });
    expect([now.ino, now.mtimeNs]).toEqual([was.ino, was.mtimeNs]);
  });

  // чьё: слово владельца 17 дек. «баг в гемини возможно и в кодексе»; факт — протокол Codex 0.177.4: элемент imageView несёт только id и path
  it("модель посмотрела картинку: вызов — чтение файла с путём, итог несёт саму картинку с диска", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    const png = Buffer.from("не настоящая картинка, но байты те же");
    const file = join(st!.home, "shot.png");
    writeFileSync(file, png);
    await say("посмотри снимок", 1);
    await cx.settle();
    cx.view("v1", file);
    cx.say("вижу");
    cx.end();
    await until(() => s.state === "idle", "ход кончился");
    const got = st!.talk();
    expect(got.find((r) => r.kind === "out")).toMatchObject({ parts: [{ t: "call", id: "v1", tool: "view_image", kind: "read", input: { path: file } }] });
    expect(got.find((r) => r.kind === "tool")).toMatchObject({ id: "v1", text: "", pics: [{ name: "shot.png", hash: createHash("sha256").update(png).digest("hex"), size: png.length }] });
  });

  // чьё: факт пробы 1 янв. 2027, 0.179.0-2 — video_view порой отвечает не картинками, а текстом, внутри которого они в base64
  it("видео ответило картинкой внутри текста: в разговоре слова остаются, base64 — нет; длинный ответ другого сервера цел", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("посмотри ролик", 1);
    await cx.settle();
    cx.mcp("m1", "codex_apps", "video_understanding.video_view", { start: 1 }, `{"text":"Frame at 1 seconds."},{"data":"${"iVBOR/0+".repeat(5000)}=="}`);
    cx.mcp("m2", "fleet", "site_get", {}, "a1".repeat(3000));
    cx.say("вижу");
    cx.end();
    await until(() => s.state === "idle", "ход кончился");
    expect(st!.talk().find((r) => r.kind === "tool" && r.id === "m2")).toMatchObject({ text: "a1".repeat(3000) });
    expect(st!.talk().find((r) => r.kind === "tool" && r.id === "m1")).toMatchObject({ text: '{"text":"Frame at 1 seconds."},{"data":"‹картинка›"}' });
  });

  // чьё: факт пробы 15–16 дек. — порядок уведомлений хода с командой: элемент команды, его итог, счёт токенов вызова, сообщение, счёт, конец
  it("ход записями: входящее, ответ с рассуждением, текстом и вызовом команды, итог команды, счёт токенов вызова, ответ со счётом и конец хода — места подряд; в ходе busy, после — idle", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("запусти echo", 1);
    expect(cx.turns[0]).toMatchObject({ threadId: cx.sid, input: [{ type: "text", text: "запусти echo" }] });
    await cx.settle();
    expect(s.state).toBe("busy");
    cx.think("нужна одна команда");
    cx.say("запускаю");
    cx.run("c1", "echo 1");
    cx.ran("c1", "echo 1", "1\n");
    cx.usage({ inputTokens: 100, outputTokens: 20, cachedInputTokens: 40 });
    cx.say("сделано");
    cx.usage({ inputTokens: 130, outputTokens: 5 });
    cx.end();
    await until(() => s.state === "idle", "ход кончился");
    const got = st!.talk();
    expect(got.map((r) => [r.seq, r.kind])).toEqual([[1, "in"], [2, "out"], [3, "tool"], [4, "out"], [5, "out"], [6, "end"]]);
    expect(got[1]).toMatchObject({
      kind: "out", harness: "codex", model: GPT,
      parts: [{ t: "think", text: "нужна одна команда" }, { t: "text", text: "запускаю" }, { t: "call", id: "c1", tool: "exec_command", kind: "command", input: { command: "echo 1" } }],
    });
    expect(got[2]).toMatchObject({ kind: "tool", id: "c1", text: "1\n" });
    // вход — без прочитанного из кэша: его Codex считает внутри входа
    expect(got[3]!.kind === "out" && [got[3]!.parts, got[3]!.usage]).toEqual([[], { in: 60, out: 20, cached: 40, think: 0 }]);
    expect(got[4]).toMatchObject({ kind: "out", parts: [{ t: "text", text: "сделано" }], usage: { in: 130, out: 5 } });
    expect(got[5]).toMatchObject({ kind: "end", stop: "done", text: "сделано" });
  });

  // чьё: слово владельца 16 дек. — «Число делай»; закреплено: число рассуждения — часть выхода. Факт — живой ход того же дня: 6 из 149
  it("число рассуждения — в счёте ответа, выход прежний", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("раз", 1);
    await cx.settle();
    cx.say("готово");
    cx.usage({ inputTokens: 100, outputTokens: 40, reasoningOutputTokens: 25 });
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end"), "ход кончился");
    expect(st!.talk().find((r) => r.kind === "out")).toMatchObject({ usage: { in: 100, out: 40, think: 25 } });
  });

  // чьё: слово владельца 22 дек. — «Да число и сам контент в истории»; без просьбы Codex пересказа не отдаёт (0 из 18 805 ответов за сутки)
  it("каждый ход просит пересказ рассуждения — он встаёт в запись ответа", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    for (const n of [1, 2]) {
      await say(`ход ${n}`, n);
      await cx.settle();
      cx.think(`мысль ${n}`);
      cx.say("готово");
      cx.usage({ inputTokens: 100, outputTokens: 40 });
      cx.end();
      await until(() => st!.talk().filter((r) => r.kind === "end").length === n, "ход кончился");
    }
    expect(st!.talk().flatMap((r) => (r.kind === "out" ? [r.parts[0]] : []))).toEqual([{ t: "think", text: "мысль 1" }, { t: "think", text: "мысль 2" }]);
  });

  // чьё: дизайн «Паритет харнесов», решение 8 — ввод посреди хода запросом turn/steer; факт пробы 15 дек. — текст доходит модели вторым запросом
  it("ввод посреди хода: сообщение уходит запросом turn/steer с номером идущего хода, нового хода нет; ход успел кончиться — оно начинает следующий ход", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("долгая задача", 1);
    cx.say("начинаю");
    expect((await st!.request("message", { to: CS, text: "и ещё проверь тесты" }, PULT)).ok).toBe(true);
    await until(() => cx.steers.length === 1, "ввод посреди хода у Codex");
    expect(cx.steers[0]).toEqual({ threadId: cx.sid, expectedTurnId: cx.turn, input: [{ type: "text", text: "и ещё проверь тесты" }], clientUserMessageId: expect.any(String) });
    expect(cx.turns).toHaveLength(1);
    cx.say("учёл");
    cx.end();
    await until(() => s.state === "idle", "ход кончился");
    expect(st!.talk().map((r) => r.kind)).toEqual(["in", "in", "out", "end"]);
    // Codex отказал вводу посреди хода — ход кончился раньше: сообщение начинает следующий ход
    await say("вторая задача", 2);
    cx.noSteer = true;
    expect((await st!.request("message", { to: CS, text: "вдогонку" }, PULT)).ok).toBe(true);
    await until(() => cx.requests.filter((r) => r.method === "turn/steer").length === 2, "отказанный ввод посреди хода");
    cx.end();
    await until(() => cx.turns.length === 3, "следующий ход");
    expect(cx.turns[2]!.input).toEqual([{ type: "text", text: "вдогонку" }]);
    cx.end();
    await until(() => s.state === "idle", "третий ход кончился");
  });

  // чьё: совет о сборке 108 (16 дек.), находка 2; слово ведущей 16 дек. — «откат без памяти харнеса — отказ до перезапуска»
  it("откат без памяти харнеса: движок отказывает до перезапуска — процесс тот же, записей и отметок не прибавилось", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    const before = { id: s.rec.sessionId, records: st!.talk().length };
    // хода не было: памяти разговора у Codex нет
    const r = await st!.request("session.rewind", { to: CS, upto: "нет-такого" }, PULT);
    expect(r.ok).toBe(false);
    expect([st!.codex(CS) === cx, s.rec.sessionId, st!.talk().length, s.state, st!.holders.spawns.length]).toEqual([true, before.id, before.records, "idle", 1]);
    expect(st!.holders.ops.filter((o) => o.op === "kill" || o.op === "close_input")).toEqual([]);
  });

  // чьё: совет о сборке 108 (16 дек.), находка 3 — после отказа прерывания естественный конец хода не «прерван», повтор возможен
  it("прерывание не принято Codex: ход кончается сам — конец «done», причина в журнале; новая просьба прервать уходит снова", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    cx.refuseInterrupt = true;
    await say("долгая задача", 1);
    cx.say("начинаю");
    expect((await st!.request("session.call", { to: CS, method: "interrupt" }, PULT)).ok).toBe(true);
    await until(() => (st!.journal() as Array<{ msg: string }>).some((l) => l.msg === "codex.error"), "отказ прерывания в журнале");
    // вторая просьба — второй запрос: признак «уже просили» снят отказом
    expect((await st!.request("session.call", { to: CS, method: "interrupt" }, PULT)).ok).toBe(true);
    await until(() => cx.requests.filter((n) => n.method === "turn/interrupt").length === 2, "второй запрос прерывания");
    await until(() => (st!.journal() as Array<{ msg: string }>).filter((l) => l.msg === "codex.error").length === 2, "второй отказ в журнале");
    cx.say("доделал");
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && s.state === "idle", "ход кончился сам");
    expect(st!.talk().flatMap((r) => (r.kind === "end" ? [r.stop] : []))).toEqual(["done"]);
  });

  // чьё: факт пробы 15 дек. — turn/interrupt: ход кончается статусом interrupted, тред жив
  it("прерывание: срочное сообщение посреди хода — Codex получил turn/interrupt с номером хода, конец хода «прерван»; тот же процесс берёт следующий ход", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("долгая задача", 1);
    cx.say("начинаю");
    const first = cx.turn;
    await say("стоп", 2, { priority: "now" });
    expect(cx.requests.filter((n) => n.method === "turn/interrupt")).toEqual([{ method: "turn/interrupt", params: { threadId: cx.sid, turnId: first } }]);
    expect(cx.turns[1]!.input).toEqual([{ type: "text", text: "стоп" }]);
    cx.say("остановился");
    cx.end();
    await until(() => st!.talk().filter((r) => r.kind === "end").length === 2 && s.state === "idle", "второй ход кончился");
    expect(st!.talk().flatMap((r) => (r.kind === "end" ? [[r.stop, r.halt]] : []))).toEqual([["interrupted", { why: "message", by: PULT }], ["done", undefined]]);
    expect(st!.holders.spawns).toHaveLength(1);
  });

  // чьё: факт пробы на Windows-машине дев-флота 16 дек. 2026 — Codex не кончил прерванный ход за предел остановки, записи конца хода не было
  it("остановка посреди хода, Codex прерывание не подтвердил: процесс закрыт по пределу — запись конца хода «прерван» есть, сессия остановлена", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("долгая команда", 1);
    cx.say("запускаю");
    cx.run("c1", "ping -n 90 127.0.0.1");
    await until(() => st!.talk().some((r) => r.kind === "out"), "запись вызова");
    cx.noInterrupt = true;
    const stopped = st!.request("session.stop", { to: CS }, PULT);
    await until(() => cx.requests.some((n) => n.method === "turn/interrupt") && st!.clock.pending().includes(30_000), "прерывание ушло, ядро ждёт конец хода");
    st!.clock.advance(30_000);
    expect((await stopped).ok).toBe(true);
    await until(() => s.state === "stopped", "сессия остановлена");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "interrupted" });
    expect(st!.talk().filter((r) => r.kind === "end")).toHaveLength(1);
  });

  // чьё: факт схемы app-server 0.177.4 — ход со статусом failed несёт слова ошибки
  it("ход кончился ошибкой: запись конца «ошибка» со словами Codex, сессия свободна", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("раз", 1);
    cx.end("failed", "usage limit reached");
    await until(() => s.state === "idle", "ход кончился");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "error", why: "usage limit reached" });
  });

  // чьё: код — так продолжает разговор движок agy; факт пробы 15 дек. — thread/resume в новом процессе продолжает тред
  it("процесс умер: сессия поднята снова, новый процесс продолжает тред — thread/resume с его номером, а не thread/start", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const first = st!.codex(CS);
    await say("раз", 1);
    first.end();
    await until(() => s.state === "idle", "ход кончился");
    first.exit(1, "упал");
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "resume");
    const second = st!.codex(CS);
    expect(second).not.toBe(first);
    expect(second.requests.map((x) => x.method)).toEqual(["initialize", "thread/resume"]);
    expect(second.of("thread/resume")[0]).toMatchObject({ threadId: first.sid, cwd: s.rec.cwd, config: { bypass_hook_trust: true } });
    expect(s.rec.sessionId).toBe(first.sid);
  });

  // чьё: факт — дев-флот, 23 дек. 2026, Codex 0.179.0: новый процесс, продолжив тред, сам повторяет счёт последнего ответа — в разговор ложилась
  // пустая запись, и расход считал тот же вызов дважды
  it.each(["простой", "ждёт сообщение", "умер посреди хода"])("поднятый процесс повторил счёт прошлого ответа, %s: записи нет; следующий ответ — со своим счётом", async (when) => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const first = st!.codex(CS), outs = () => st!.talk().filter((r) => r.kind === "out");
    await say("раз", 1);
    first.say("ответ");
    first.usage({ inputTokens: 40, outputTokens: 8 });
    await until(() => outs().length === 1, "ответ записан");
    if (when !== "умер посреди хода") first.end(), await until(() => s.state === "idle", "ход кончился");
    first.exit(1, "упал");
    await until(() => st!.holders.spawns.length === 2, "второй процесс");
    if (when === "простой") {
      await until(() => s.state === "idle", "поднята");
      await st!.codex(CS).settle();
      expect(outs().length).toBe(1);
      // занятость контекста называет и повтор
      expect(await st!.request("session.call", { to: CS, method: "contextUsage" })).toMatchObject({ ok: true, result: { used: 48 } });
    }
    expect(await st!.request("message", { to: CS, text: "два" }, PULT)).toMatchObject({ ok: true });
    const second = st!.codex(CS);
    await until(() => second.of("turn/start").length > 0, "новый ход");
    second.say("второй ответ");
    second.usage({ inputTokens: 60, outputTokens: 5 });
    second.end();
    await until(() => outs().length > 1 && s.state === "idle", "второй ход кончился");
    expect(outs().slice(1)).toMatchObject([{ parts: [{ t: "text", text: "второй ответ" }], usage: { in: 60, out: 5 } }]);
  });

  // чьё: дизайн «Паритет харнесов», решение 5 — копия у Codex: thread/fork; факт пробы 15 дек. — запрос работает
  it("копия сессии Codex: новая сессия — свой тред копией памяти исходного (thread/fork), обе сессии ведут разные треды", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const src = st!.codex(CS);
    await say("раз", 1);
    src.say("готово");
    src.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился");
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
    const copy = "copy@laptop";
    await until(() => !!st!.codex(copy) && st!.kernel.sessions.get(copy)?.state === "idle", "копия готова");
    const twin = st!.codex(copy);
    expect(twin.requests.map((r) => r.method)).toEqual(["initialize", "thread/fork"]);
    expect(twin.of("thread/fork")[0]).toMatchObject({ threadId: src.sid, config: { bypass_hook_trust: true } });
    expect([twin.sid === src.sid, st!.kernel.sessions.get(copy)!.rec.sessionId === twin.sid, st!.kernel.sessions.get(CS)!.rec.sessionId === src.sid]).toEqual([false, true, true]);
  });

  describe("архив: разговор Codex — цепочка кусков", () => {
    const at = (name: string) => st!.kernel.sessions.get(`${name}@laptop`)!;
    /** Ход сессии: сообщение и слово модели. */
    const turn = async (name: string, text: string) => {
      const cx = st!.codex(`${name}@laptop`), n = cx.turns.length + 1;
      expect((await st!.request("message", { to: `${name}@laptop`, text }, PULT)).ok).toBe(true);
      await until(() => cx.turns.length === n, `ход «${text}»`);
      cx.say(`ответ на ${text}`);
      cx.end();
      await until(() => at(name).state === "idle", "ход кончен");
    };
    const copy = async (name: string, of: string) => {
      expect(await st!.request("session.open", { to: "@laptop", spec: { name }, source: { session: `${of}@laptop` } }, PULT)).toMatchObject({ ok: true });
      await until(() => at(name)?.state === "idle", "копия готова");
    };
    /** Что помнит сессия: слова человека по порядку. */
    const recalls = (name: string) => {
      const cx = st!.codex(`${name}@laptop`);
      return cx.mem(cx.sid).flatMap((t) => t.items.filter((i) => i.type === "userMessage").flatMap((i) => (i.content as { text: string }[]).map((c) => c.text)));
    };
    /** Архив флота: блоки — у сервера ссылок, точка — последняя снятая по просьбе (save): свои точки машина кладёт и сама. Переживает подмену машины. */
    let last: any, put: any;
    async function archive() {
      const kept = new Map<string, Buffer>();
      blocks = createServer((req, res) => {
        const parts: Buffer[] = [];
        req.on("data", (d: Buffer) => parts.push(d));
        req.on("end", () => {
          if (req.method === "PUT") kept.set(req.url!, Buffer.concat(parts));
          res.writeHead(200).end(req.method === "PUT" ? "" : kept.get(req.url!));
        });
      });
      await new Promise<void>((r) => blocks!.listen(0, "127.0.0.1", r));
      const url = (h: string) => `http://127.0.0.1:${(blocks!.address() as { port: number }).port}/${h}`;
      return () => {
        st!.services.handlers["points.put"] = (f: any) => {
          put = f;
          return f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries(f.files.flatMap((x: any) => x.blocks).map((h: string) => [h, url(h)])), done: false };
        };
        st!.services.handlers["points.get"] = () => ({
          session: { sid: last.sid, machine: "server", callsign: last.callsign, cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: last.point, last: 1, bytes: 0, spec: { ...last.spec, cwd: st!.dir } },
          files: last.files.map((x: any) => ({ path: x.path, size: x.size, blocks: x.blocks.map((hash: string) => ({ hash, url: url(hash) })) })),
        });
      };
    }
    const save = async (name: string) => {
      const r = (await st!.request("points.save", { to: `${name}@laptop` })).result as { point: string; same?: boolean };
      last = put;
      return r;
    };
    /** Поднять точку сессии from под именем name. */
    const raise = async (name: string, from: string) => {
      expect(await st!.request("session.open", { to: "@laptop", spec: { name }, source: { session: `${from}@laptop` } }, PULT)).toMatchObject({ ok: true });
      await until(() => at(name)?.state === "idle", "поднята из точки");
    };

    // чьё: факт — опыт 22 дек. на Codex 0.179.0: копия хранит исходный разговор ссылкой, без его куска Codex её не поднимает
    it("точка копии и копии с копии поднимается на чистой машине и помнит разговор до места копии; исходный ушёл дальше — точка копии прежняя", async () => {
      const wire = await archive();
      await fleet(points());
      wire();
      await st!.open("site", CHATGPT);
      await turn("site", "раз");
      await copy("copy", "site");
      await turn("copy", "два");
      await copy("deep", "copy");
      await turn("deep", "три");
      const first = await save("deep");
      await turn("site", "мимо");
      await turn("copy", "и это мимо");
      expect(await save("deep")).toMatchObject({ point: first.point, same: true });
      await st!.stop();
      await fleet(points());
      wire();
      await raise("twin", "deep");
      expect(recalls("twin")).toEqual(["раз", "два", "три"]);
      await turn("twin", "четыре");
      expect(recalls("twin")).toEqual(["раз", "два", "три", "четыре"]);
    });

    // чьё: тот же опыт — откат начинает новый кусок с тем же номером разговора, прежний остаётся на диске
    it("точка после отката: на чистой машине разговор кончается местом отката и тем, что было после него", async () => {
      const wire = await archive();
      await fleet(points());
      wire();
      await st!.open("site", CHATGPT);
      await turn("site", "раз");
      await turn("site", "лишнее");
      const gone = st!.talk().filter((r) => r.kind === "in")[1]!;
      expect(await st!.request("session.rewind", { to: CS, upto: gone.id }, PULT)).toMatchObject({ ok: true });
      await until(() => at("site").state === "idle", "откат кончен");
      await turn("site", "два");
      expect(recalls("site")).toEqual(["раз", "два"]);
      await save("site");
      await st!.stop();
      await fleet(points());
      wire();
      await raise("twin", "site");
      expect(recalls("twin")).toEqual(["раз", "два"]);
    });

    // чьё: тикет «Копия сессии Codex не поднимается из архива» — память живого исходного копия не трогает
    it("копия поднята рядом с живым исходным: его память цела, хотя он ушёл дальше места копии", async () => {
      const wire = await archive();
      await fleet(points());
      wire();
      await st!.open("site", CHATGPT);
      await turn("site", "раз");
      await copy("copy", "site");
      await turn("copy", "два");
      await save("copy");
      await turn("site", "дальше");
      expect(await st!.request("session.remove", { to: "copy@laptop" }, PULT)).toMatchObject({ ok: true });
      await raise("twin", "copy");
      expect([recalls("twin"), recalls("site")]).toEqual([["раз", "два"], ["раз", "дальше"]]);
    });
  });

  // чьё: факт дев-флота 22 дек. — gpt-6.2-sol → gpt-5.6-luna, и через 100 с строка сессии говорила «ждёт нового процесса: model, key»
  it("смена модели на другую с другим окном: Codex берёт её следующим ходом, нового процесса сессия не ждёт", async () => {
    await fleet();
    const LUNA = "gpt-6-luna";
    st!.services.handlers["keys.models"] = () => ({ models: [{ id: GPT, window: 258_400 }, { id: LUNA, window: 372_000 }] });
    await st!.open("site", CHATGPT);
    expect(await st!.request("session.update", { to: CS, patch: { model: LUNA } }, PULT)).toMatchObject({ ok: true, result: { now: ["model"], later: [] } });
    await say("раз", 1);
    expect([st!.codex(CS).turns.at(-1)!.model, row().later]).toEqual([LUNA, undefined]);
  });

  // чьё: закреплённое «Обновление флота процесс не трогает» — новый Host продолжает с живым процессом
  it("подмена Host посреди хода с командой: запись вызова одна, итог один, конец хода — новому Host; прерывание после подмены называет номер подхваченного хода", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("запусти echo", 1);
    cx.say("запускаю");
    cx.run("c1", "echo 1");
    await until(() => st!.talk().some((r) => r.kind === "out"), "запись вызова до подмены");
    const turn = cx.turn;
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach", "подключение к процессу Codex");
    expect(again.state).toBe("busy");
    // новый Host процесс заново не открывает: запросов initialize и thread/start по-прежнему по одному
    expect(cx.requests.map((r) => r.method)).toEqual(["initialize", "thread/start", "turn/start"]);
    cx.ran("c1", "echo 1", "1\n");
    cx.say("сделано");
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && again.state === "idle", "подхваченный ход кончился");
    const got = st!.talk();
    expect(got.map((r) => r.kind)).toEqual(["in", "out", "tool", "out", "end"]);
    expect(got.filter((r) => r.kind === "out" && r.parts.some((p) => p.t === "call" && p.id === "c1"))).toHaveLength(1);
    expect(got.at(-1)).toMatchObject({ kind: "end", stop: "done", text: "сделано" });
    // следующий ход и его прерывание — у нового Host
    await say("ещё", 2);
    const second = cx.turn;
    expect(second).not.toBe(turn);
    await say("стоп", 3, { priority: "now" });
    expect(cx.requests.filter((n) => n.method === "turn/interrupt").at(-1)!.params).toEqual({ threadId: cx.sid, turnId: second });
  });
});

// чьё: факт 17 дек. (CI main, коробка Windows) — дочь Codex ответила за секунду до остановки Host, ход кончился при новом: итог родителю не ушёл
describe("подмена Host между ответом модели Codex и концом хода", () => {
  it("модель ответила, Host подменён, ход кончился при новом Host: конец хода несёт её слово, ход считается отвеченным", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("доложи", 1);
    cx.say("подмена пережита");
    // счёт вызова модели закрывает запись ответа: слово модели уже в разговоре, у прежнего Host оно осталось бы только в памяти
    cx.usage({ inputTokens: 100, outputTokens: 5 });
    await until(() => st!.talk().some((r) => r.kind === "out"), "запись ответа до подмены");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach", "подключение к процессу Codex");
    const was = again.rec.last;
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && again.state === "idle", "подхваченный ход кончился");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "done", text: "подмена пережита" });
    // отвеченный ход двигает время последнего ответа сессии: по нему же модуль разговора шлёт итог родителю
    expect(again.rec.last).not.toBe(was);
  });
});

// чьё: совет prod49 (17 дек.), находки Fable — слово модели, не ставшее записью, новому Host приходит заново кусками: память движка
// его не несёт, иначе итог задвоится
describe("подмена Host, пока ответ модели Codex ещё не стал записью", () => {
  it("модель ответила, счёта вызова ещё нет, Host подменён: слово восстановлено из повторённых кусков — конец хода несёт его один раз", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("доложи", 1);
    cx.say("подмена пережита");
    await cx.settle();
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach", "подключение к процессу Codex");
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && again.state === "idle", "подхваченный ход кончился");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "done", text: "подмена пережита" });
  });

  it("команда кончилась посреди ответа модели, Host подменён: итог хода — слово модели один раз, без задвоенного начала", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("запусти и доложи", 1);
    cx.run("c1", "echo 1");
    await until(() => st!.talk().some((r) => r.kind === "out"), "запись вызова");
    cx.say("итог готов");
    // конец команды — шаг с памятью движка посреди ответа, который записью ещё не стал
    cx.ran("c1", "echo 1", "1\n");
    await until(() => st!.talk().some((r) => r.kind === "tool"), "итог команды записан");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach", "подключение к процессу Codex");
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && again.state === "idle", "подхваченный ход кончился");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "done", text: "итог готов" });
  });
});

describe("подмена Host у свободной сессии Codex с ждущим вводом", () => {
  // чьё: факт 16 дек., прод — 16 строк input_judge «процесс готов, а приветствия держателя нет» за две выкладки у восьми сессий Codex
  it("вложение ждёт следующего сообщения, Host подменён: новый Host судит очередь ввода после приветствия держателя — ошибки в журнале нет, вложение уходит с первым сообщением", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    s.input("прошлое разговора", { attach: "history" });
    await swap();
    const next = st!.kernel.sessions.get(CS)!;
    await until(() => next.launched === "attach" && next.state === "idle", "подключение к процессу Codex");
    expect((st!.journal() as Array<{ msg: string }>).filter((l) => l.msg === "input_judge" || l.msg === "input_mark")).toEqual([]);
    await say("что было раньше?", 1);
    const input = st!.codex(CS).turns[0]!.input.map((i) => i.text ?? "").join("\n");
    expect([input.includes("прошлое разговора"), input.includes("что было раньше?")]).toEqual([true, true]);
  });
});

describe("вложение и ход Codex, который его не берёт", () => {
  // чьё: договор вложения — «само хода не начинает»; тикет pmx6r0757-w1065 — после сжатия текст режима начинал ход, и отдых сбивался
  it("сжатие идёт: вложение хода не начинает, переживает подмену Host и уходит с первым сообщением", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    await say("первое", 1);
    const cx = st!.codex(CS), s = () => st!.kernel.sessions.get(CS)!;
    cx.say("ок");
    cx.end();
    await until(() => row().state === "idle", "ход кончен");
    cx.longCompact = true;
    expect((await st!.request("session.call", { to: CS, method: "compact" }, PULT)).ok).toBe(true);
    await until(() => st!.talk().some((r) => r.kind === "mark" && r.what === "compact"), "отметка сжатия");
    s().input("память проекта", { attach: "memory" });
    await cx.settle();
    cx.end();
    await until(() => row().state === "idle", "сжатие кончено");
    await cx.settle();
    expect([cx.turns.length, cx.steers.length, row().state]).toEqual([1, 0, "idle"]);
    await swap();
    await until(() => s().launched === "attach" && s().state === "idle", "подключение к процессу Codex");
    await say("второе", 2);
    expect(st!.codex(CS).turns[1]!.input.map((i) => i.text)).toEqual(["память проекта", expect.stringContaining("второе")]);
  });

  it("ход кончился раньше, чем взял вложение: своего хода оно не начинает и уходит со следующим сообщением", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    await say("первое", 1);
    const cx = st!.codex(CS);
    cx.noSteer = true;
    s.input("память проекта", { attach: "memory" });
    await until(() => cx.of("turn/steer").length === 1, "вложение предложено ходу");
    cx.say("ок");
    cx.end();
    await until(() => row().state === "idle", "ход кончен");
    await cx.settle();
    expect([cx.turns.length, row().state]).toEqual([1, "idle"]);
    await say("второе", 2);
    expect(cx.turns[1]!.input.map((i) => i.text)).toEqual(["память проекта", expect.stringContaining("второе")]);
  });
});

// чьё: тикет pmx6r0757-w1264 — проба подмены 24 дек.: сообщение, пришедшее во время сжатия, после смены Host стояло до нового процесса;
// правило code-triage — отвергнутое харнесом снова у ядра, путь один для живого Host и для ответа, пришедшего новому
describe("ввод, который ход Codex не взял", () => {
  /** Сколько раз слово дошло до модели — ходом или вводом в ход. */
  const got = (word: string) => [...st!.codex(CS).turns, ...st!.codex(CS).steers].flatMap((t) => t.input).filter((i) => i.text?.includes(word)).length;
  const session = () => st!.kernel.sessions.get(CS)!, asked = () => st!.codex(CS).of("turn/steer").length;
  /** Host закрывается: шагов движка ядро больше не разбирает, в базе — только отметка «отдаётся». */
  const deaf = () => void ((session() as any).step = () => {});
  const send = async (text: string) => expect((await st!.request("message", { to: CS, text }, PULT)).ok).toBe(true);
  async function compacting(): Promise<void> {
    await fleet();
    await st!.open("site", CHATGPT);
    await say("первое", 1);
    const cx = st!.codex(CS);
    cx.say("ок");
    cx.end();
    await until(() => row().state === "idle", "ход кончен");
    cx.longCompact = true;
    expect((await st!.request("session.call", { to: CS, method: "compact" }, PULT)).ok).toBe(true);
    await until(() => st!.talk().some((r) => r.kind === "mark" && r.what === "compact"), "отметка сжатия");
  }
  const swapped = async () => {
    await swap();
    await until(() => session().launched === "attach", "подключение к процессу Codex");
  };

  it.each([["прежний Host", false], ["новый Host", true]])("сжатие, сообщение, смена Host; отказ застал %s — после сжатия сообщение у модели один раз", async (_who, late) => {
    await compacting();
    const cx = st!.codex(CS);
    cx.slowSteer = late;
    await send("ПОСЛЕ");
    await until(() => asked() === 1, "сообщение предложено ходу сжатия");
    await cx.settle();
    await swapped();
    if (late) cx.answerSteer();
    await cx.settle();
    expect([got("ПОСЛЕ"), cx.turns.length]).toEqual([0, 1]);
    cx.end();
    await until(() => cx.turns.length === 2, "сообщение начало ход");
    cx.say("беру");
    cx.end();
    await until(() => session().state === "idle", "ход кончен");
    await say("ДАЛЬШЕ", 3);
    expect([got("ПОСЛЕ"), got("ДАЛЬШЕ"), st!.talk().filter((r) => r.kind === "in" && r.text === "ПОСЛЕ").length]).toEqual([1, 1, 1]);
  });

  it("ход ввод взял, а ответ об этом застал новый Host: сообщение — в ленте, второй раз не уходит", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    await say("первое", 1);
    const cx = st!.codex(CS);
    cx.slowSteer = true;
    await send("ВДОГОНКУ");
    await until(() => asked() === 1, "ввод посреди хода");
    await swapped();
    cx.answerSteer();
    cx.say("учёл");
    await until(() => st!.talk().some((r) => r.kind === "in" && r.text === "ВДОГОНКУ"), "сообщение в ленте");
    cx.end();
    await until(() => session().state === "idle", "ход кончен");
    await cx.settle();
    expect([got("ВДОГОНКУ"), asked(), cx.turns.length, session().messages()]).toEqual([1, 1, 1, []]);
  });

  // чьё: тикет pmx6r0757-w1741; проба 1 янв. 2027 на настоящем Codex 0.179.0-2 — модель получает ввод следующим запросом, об этом говорит элемент хода
  it.each([["тот же Host", false], ["новый Host", true], ["новый Host, а прежний закрылся, едва отдав ввод", true, true]])("ввод принят, а модель ещё пишет прежний ответ: сообщение ждёт в очереди и прочитано со следующим запросом к ней — %s", async (_who, swaps, torn = false) => {
    await fleet();
    await st!.open("site", CHATGPT);
    await say("первое", 1);
    const cx = st!.codex(CS), ins = () => st!.talk().flatMap((r) => (r.kind === "in" ? [r.text] : []));
    if (torn) deaf();
    await send("ВДОГОНКУ");
    await until(() => cx.steers.length === 1, "ход ввод принял");
    await cx.settle();
    if (swaps) await swapped();
    const [id] = session().messages();
    expect([ins(), session().messages().length]).toEqual([["первое"], 1]);
    // принятого Codex назад не отдаёт
    expect(await st!.request("message.cancel", { to: CS, uuid: id }, PULT)).toMatchObject({ ok: true, result: { cancelled: false } });
    cx.read();
    await until(() => session().messages().length === 0, "сообщение прочитано");
    expect(ins()).toEqual(["первое", "ВДОГОНКУ"]);
    cx.say("учёл");
    cx.end();
    await until(() => session().state === "idle", "ход кончен");
    expect([got("ВДОГОНКУ"), cx.turns.length]).toEqual([1, 1]);
  });

  // чьё: та же проба — прерванный ход непрочитанный ввод теряет: в памяти Codex его нет
  it.each([["тот же Host", false], ["новый Host", true], ["новый Host, а прежний закрылся, едва отдав ввод", true, true]])("ход прерван раньше, чем модель увидела ввод: сообщение не теряется, а идёт следом за срочным — %s", async (_who, swaps, torn = false) => {
    await fleet();
    await st!.open("site", CHATGPT);
    await say("первое", 1);
    const cx = st!.codex(CS);
    if (torn) deaf();
    await send("ВДОГОНКУ");
    await until(() => cx.steers.length === 1, "ход ввод принял");
    await cx.settle();
    if (swaps) await swapped();
    expect((await st!.request("message", { to: CS, text: "СРОЧНО", priority: "now" }, PULT)).ok).toBe(true);
    await until(() => cx.turns.length === 2 && cx.steers.length === 2, "оба у модели");
    cx.say("беру");
    cx.end();
    await until(() => session().state === "idle", "ход кончен");
    expect(st!.talk().flatMap((r) => (r.kind === "in" ? [r.text] : r.kind === "end" ? [r.stop] : []))).toEqual(["первое", "interrupted", "СРОЧНО", "ВДОГОНКУ", "done"]);
  });

  // чьё: совет 1 янв. 2027 — конец хода возвращал сообщение раньше, чем ложилась отметка «отдаётся», и отказ Codex его уже не возвращал
  it("ход кончился раньше, чем ввод ушёл держателю: отвергнутое сообщение начинает новый ход, и у модели оно один раз", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    await say("первое", 1);
    const cx = st!.codex(CS), { held } = (session() as any).run, { gate } = held;
    let go: (() => void) | undefined;
    held.gate = async (seq: number, line: Uint8Array) => { await new Promise<void>((r) => ((go = r), signal())); held.gate = gate; return gate(seq, line); };
    await send("ВДОГОНКУ");
    await until(() => !!go, "ввод у шлюза");
    cx.end();
    await until(() => session().state === "idle", "ход кончен");
    go!();
    await until(() => cx.turns.length === 2, "сообщение начало ход");
    cx.say("беру");
    cx.end();
    await until(() => session().state === "idle", "второй ход кончен");
    expect([got("ВДОГОНКУ"), asked(), session().messages(), st!.talk().filter((r) => r.kind === "in" && r.text === "ВДОГОНКУ").length]).toEqual([1, 1, [], 1]);
  });

  // чьё: приёмка 1 янв. 2027 — отказ на запрос прежнего Host не о том, что предложил уже новый
  it("прежний Host предложил сообщение прерванному ходу, новый — следующему: поздний отказ первого второго не снимает", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    await say("первое", 1);
    const cx = st!.codex(CS);
    cx.slowSteer = true;
    await send("ВДОГОНКУ");
    await until(() => asked() === 1, "ввод посреди хода");
    await swapped();
    cx.slowSteer = false;
    expect((await st!.request("message", { to: CS, text: "СРОЧНО", priority: "now" }, PULT)).ok).toBe(true);
    await until(() => cx.turns.length === 2 && cx.steers.length === 1, "срочное начало ход, за ним — возвращённое");
    cx.answerSteer();
    await cx.settle();
    cx.say("беру");
    cx.end();
    await until(() => session().state === "idle", "ход кончен");
    await cx.settle();
    expect([got("ВДОГОНКУ"), cx.turns.length, session().messages()]).toEqual([1, 2, []]);
  });

  it("отвергнута команда Host: она не теряется, а до конца хода ему больше ничего не предлагают", async () => {
    await compacting();
    const cx = st!.codex(CS);
    session().input("КОМАНДА");
    await until(() => asked() === 1, "команда предложена ходу сжатия");
    await send("ВТОРОЕ");
    await cx.settle();
    // до конца хода, который ввода не берёт, ему больше ничего не предлагают
    expect(asked()).toBe(1);
    cx.end();
    await until(() => got("КОМАНДА") === 1 && got("ВТОРОЕ") === 1, "оба у модели");
    cx.end();
    await until(() => session().state === "idle", "всё взято");
    expect([got("КОМАНДА"), got("ВТОРОЕ")]).toEqual([1, 1]);
  });

  it("отвергнуты двое: порядок — как пришли", async () => {
    await compacting();
    const cx = st!.codex(CS);
    await send("ПЕРВЫМ");
    await until(() => asked() === 1, "предложено ходу сжатия");
    await send("ВТОРЫМ");
    await cx.settle();
    cx.end();
    await until(() => cx.turns.length === 2 && cx.steers.length === 1, "оба у модели");
    expect([JSON.stringify(cx.turns[1]!.input).includes("ПЕРВЫМ"), JSON.stringify(cx.steers[0]!.input).includes("ВТОРЫМ")]).toEqual([true, true]);
  });
});

describe("сессия на аккаунте ChatGPT, чей разговор вёл Claude Code", () => {
  // чьё: тикет pmx6r0757-w305 — прод 16 дек.: первый ход переведённой сессии не состоялся, вложение истории ушло с ним; памяти у Codex нет
  it("сессия Codex без памяти харнеса, а записи разговора флота есть: перезапуск начинает новый разговор с историей вложением", async () => {
    st = answering(await stand({ modules: [chat(), model()] }));
    const { s } = await st.open("site", { key: "claude", model: GPT });
    expect((await st.request("message", { to: CS, text: "Запомни слово: ЛАЗУРИТ-733" }, PULT)).ok).toBe(true);
    await st.settle(CS);
    await st.turn(CS, [{ type: "assistant", uuid: "a1", user_message_uuids: st.proc(CS).inputs.map((i) => i.uuid), message: { id: "msg_a1", model: GPT, content: [{ type: "text", text: "Запомнил" }] } }]);
    expect(await st.request("session.update", { to: CS, patch: CHATGPT }, PULT)).toMatchObject({ ok: true });
    await until(() => !!st!.codex(CS) && s.state === "idle", "первый процесс Codex");
    const first = st.codex(CS);
    // хода не было: памяти разговора у Codex нет, вида ход не взял — следующий процесс получает его снова, а смена в разговоре одна
    // нового номера разговора нет в памяти ни одного харнеса машины — как на проде: стенд Claude Code иначе «помнит» любой номер
    (st.sdk as unknown as { functions: unknown }).functions = new Proxy({}, { get: (_t, name) => async () => (name === "getSessionMessages" ? [] : undefined) });
    await s.restart(PULT);
    await until(() => !!st!.codex(CS) && st!.codex(CS) !== first && s.state === "idle", "второй процесс Codex");
    expect(st.talk().filter((r) => r.talk === s.rec.talk && r.kind === "mark" && r.what === "open")).toMatchObject([{ way: "history", harness: "codex", was: "claude" }]);
    await say("Какое было слово?", 1);
    expect(st.codex(CS).turns[0]!.input.map((i) => i.text ?? "").join("\n")).toContain("Запомни слово: ЛАЗУРИТ-733");
  });

  // чьё: тикет pmx6r0757-w293 — условие совета prod37: «запуск остановленной сессии с прежней памятью»
  it("остановленная сессия на аккаунте ChatGPT с разговором Claude Code: запуск поднимает Codex с историей вложением", async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
    st = await stand({ home, modules: [chat()] });
    await st.open("site");
    expect((await st.request("message", { to: CS, text: "Запомни слово: ЛАЗУРИТ-733" }, PULT)).ok).toBe(true);
    await st.settle(CS);
    await st.turn(CS, [{ type: "assistant", uuid: "a1", user_message_uuids: st.proc(CS).inputs.map((i) => i.uuid), message: { id: "msg_a1", model: GPT, content: [{ type: "text", text: "Запомнил" }] } }]);
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    const { holders } = st;
    await st.kernel.shutdown("подмена");
    const d = new Disk(join(home, "store"));
    const rec = d.records()[0]!;
    d.saveRecord({ ...rec, spec: { ...rec.spec, ...CHATGPT } });
    d.close();
    st = answering(await stand({ home, holders, modules: [chat(), model()], start: false }));
    await st.kernel.start();
    const s = st.kernel.sessions.get(CS)!;
    expect(s.state).toBe("stopped");
    expect((await st.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    await until(() => !!st!.codex(CS) && s.state === "idle", "запуск — Codex");
    expect(st.holders.spawns.map((x) => x.program.name)).toEqual(["claude", "codex"]);
    expect(s.rec.sessionId).not.toBe(rec.sessionId);
    expect(st.talk().filter((r) => r.talk === s.rec.talk && r.kind === "mark" && r.what === "open").at(-1)).toMatchObject({ way: "history", harness: "codex", was: "claude" });
    await say("Какое было слово?", 1);
    expect(st.codex(CS).turns[0]!.input.map((i) => i.text ?? "").join("\n")).toContain("Запомни слово: ЛАЗУРИТ-733");
  });
});

describe("движок Codex: вопросы человеку", () => {
  // чьё: факт схемы app-server 0.177.4 — item/commandExecution/requestApproval, решения accept и decline
  it("вопрос о разрешении команды: сессия ждёт, «да» человека — accept, «нет» — decline, и запись итога команды несёт denied", async () => {
    await fleet();
    const { s } = await st!.open("site", { ...CHATGPT, mode: "ask" });
    const cx = st!.codex(CS);
    expect(cx.of("thread/start")[0]).toMatchObject({ approvalPolicy: "untrusted", sandbox: "danger-full-access" });
    await say("удали файл", 1);
    const decided = async (id: string, command: string, answer: unknown) => {
      const early: { v?: unknown } = {};
      cx.run(id, command);
      const asked = cx.askCommand(id, command);
      void asked.then((v) => ((early.v = v), signal()));
      await until(() => row()?.ask?.id === id || early.v, `вопрос ${id} в строке`);
      // ответ пришёл Codex раньше, чем человек его увидел, — его решил не человек
      expect(early.v).toBeUndefined();
      expect(row().ask).toMatchObject({ id, kind: "permission", title: "Команда", text: command, options: [{ label: "Разрешить" }, { label: "Отклонить" }] });
      expect(s.state).toBe("waiting");
      expect((await st!.request("answer", { to: CS, ask: id, answer }, PULT)).ok).toBe(true);
      return asked;
    };
    // чьё: приёмка code-triage 23 дек. — разрешают ровно то, что прочли: опасная вторая строка команды стоит в вопросе
    expect(await decided("c1", "cd ~/site\nrm -rf /srv/data", "allow")).toEqual({ decision: "accept" });
    cx.ran("c1", "cd ~/site\nrm -rf /srv/data", "");
    expect(await decided("c2", "rm b.txt", { action: "deny", message: "не надо" })).toEqual({ decision: "decline" });
    cx.ran("c2", "rm b.txt", "", -1, "declined");
    // правка: какие файлы — из начатого элемента, почему — словами Codex
    const patch = cx.askPatch("p1", ["src/a.ts", "src/b.ts"], "вне рабочей папки");
    await until(() => row()?.ask?.id === "p1", "вопрос о правке");
    expect(row().ask).toMatchObject({ kind: "permission", title: "Правка", text: "src/a.ts\nsrc/b.ts", notes: "вне рабочей папки" });
    expect((await st!.request("answer", { to: CS, ask: "p1", answer: "deny" }, PULT)).ok).toBe(true);
    expect(await patch).toEqual({ decision: "decline" });
    cx.end();
    await until(() => s.state === "idle", "ход кончился");
    expect(st!.talk().filter((r) => r.kind === "tool")).toMatchObject([{ id: "c1" }, { id: "c2", error: true }]);
    expect(st!.talk().flatMap((r) => { const no = r.kind === "mark" && r.what === "answer" && denialOf(r); return no ? [[r.id, no.why]] : []; })).toEqual([["c2", "не надо"], ["p1", undefined]]);
  });

  // чьё: живая проверка поручений 22 дек. — отказ встроенному вопросу доходил пустым ответом, и дочь не знала, как спросить
  it("задачу дала сессия: на встроенный вопрос Codex получает слова отказа ответом — кого и как спросить", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    expect((await st!.request("notice", { to: CS, kind: "task", ticket: "site-w7", text: "проверь трафик" }, "lead@laptop")).ok).toBe(true);
    const answer = await st!.codex(CS).askUser("ask-1", [{ id: "city", header: "Город", question: "Город?", options: [{ label: "Рига", description: "" }] }]);
    expect(answer).toEqual({ answers: { city: { answers: [expect.stringMatching(/^спроси lead@laptop сам: верни поручение со словами вопроса/)] } } });
  });
});

describe("движок Codex: вызов инструмента сервера", () => {
  // чьё: факт пробы 16 дек. 2026 в коробке на Codex 0.177.4 — о вызове инструмента сервера Codex спрашивает формой сервера с пометкой
  // codex_approval_kind: mcp_tool_call и в режиме «разрешено всё»: без ответа сессия стояла «ждёт»
  it("вопрос Codex о вызове инструмента сервера: «разрешено всё» — «да» сразу, человеку вопроса нет; режим ask — вопрос человеку с именем инструмента и входом", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("напиши соседу", 1);
    expect(await cx.askMcp("fleet", "message", { to: "peer@laptop", text: "привет" })).toEqual({ action: "accept", content: {} });
    expect([s.state, row()?.ask ?? null]).toEqual(["busy", null]);
    cx.end();
    await until(() => s.state === "idle", "ход кончился");
    await st!.stop();
    await fleet();
    const asking = (await st!.open("site", { ...CHATGPT, mode: "ask" })).s;
    const cy = st!.codex(CS);
    await say("напиши соседу", 1);
    const asked = cy.askMcp("fleet", "message", { to: "peer@laptop", text: "привет" });
    await until(() => row()?.ask?.kind === "permission", "вопрос человеку");
    expect(row().ask).toMatchObject({ kind: "permission", title: "fleet · message", text: "to: peer@laptop\ntext: привет" });
    expect(asking.state).toBe("waiting");
    expect((await st!.request("answer", { to: CS, ask: row().ask.id, answer: { action: "deny", message: "не надо" } }, PULT)).ok).toBe(true);
    expect(await asked).toEqual({ action: "decline" });
  });
});

describe("движок Codex: точки хода хуками Codex", () => {
  // чьё: факт пробы 15 дек. — хуки Codex под app-server: события и ответы в форме хуков Claude Code
  it("запуск пишет хуки Codex в папку данных; запрет инструмента — deny с причиной; конец хода — block со словами модуля", async () => {
    let why: string | undefined = "нельзя", again: string | undefined = "доделай";
    const p = probe("probe", { before: () => why, end: () => again });
    const seen = p.seen;
    await fleet(p.module);
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    const hooks = JSON.parse(readFileSync(join(st!.home, "codex", "hooks.json"), "utf8")).hooks;
    expect(Object.keys(hooks).sort()).toEqual(["PreToolUse", "Stop"]);
    expect(String(hooks.Stop[0].hooks[0].command)).toContain(process.execPath);
    // чьё: факт пробы на Windows-машине дев-флота 16 дек. 2026 — в PowerShell строка в кавычках без оператора вызова не исполняется: хук кончался кодом 1
    expect([hookCommand("C:\\Program Files\\nodejs\\node.exe", "D:\\data\\fleet-hook.mjs", "http://127.0.0.1:7/codex/hook", "win32"), hookCommand("/usr/bin/node", "/data/fleet-hook.mjs", "http://127.0.0.1:7/codex/hook", "linux")])
      .toEqual(['& "C:\\Program Files\\nodejs\\node.exe" "D:\\data\\fleet-hook.mjs" http://127.0.0.1:7/codex/hook', '"/usr/bin/node" "/data/fleet-hook.mjs" http://127.0.0.1:7/codex/hook']);
    const base = { session_id: cx.sid, cwd: "/", model: GPT };
    expect((await hook({ ...base, hook_event_name: "PreToolUse", turn_id: "t2", tool_name: "Bash", tool_input: { command: "rm -rf /" }, tool_use_id: "c1" })).body).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "нельзя" } });
    // запрещённый вызов Codex элементом хода не называет: запись вызова и его итога со словами запрета — от движка
    await until(() => st!.talk().some((r) => r.kind === "tool" && r.id === "c1"), "запись запрещённого вызова");
    expect(st!.talk().filter((r) => r.kind === "out" || r.kind === "tool").slice(-2)).toMatchObject([{ kind: "out", parts: [{ t: "call", id: "c1", tool: "exec_command", kind: "command", input: { command: "rm -rf /" } }] }, { kind: "tool", id: "c1", text: "нельзя", error: true }]);
    why = undefined;
    expect((await hook({ ...base, hook_event_name: "PreToolUse", turn_id: "t2", tool_name: "Bash", tool_input: { command: "ls" }, tool_use_id: "c2" })).body).toEqual({});
    expect(seen.at(-1)).toEqual(["before", { tool: "Bash", kind: "command", input: { command: "ls" } }]);
    expect((await hook({ ...base, hook_event_name: "Stop", turn_id: "t2", stop_hook_active: false, last_assistant_message: "готово" })).body).toEqual({ decision: "block", reason: "доделай" });
    expect(seen.at(-1)).toEqual(["end"]);
    again = undefined;
    expect((await hook({ ...base, hook_event_name: "Stop", turn_id: "t2", stop_hook_active: true, last_assistant_message: "теперь всё" })).body).toEqual({});
    expect(seen.at(-1)).toEqual(["end"]);
    // заплатка на два файла: точке — вызов на каждый файл с его путём; запрет одного — запрет всей заплатки
    const patch = "*** Begin Patch\n*** Add File: /repo/a.md\n+раз\n*** Update File: /repo/b.md\n@@\n-было\n+стало\n*** End Patch\n";
    await hook({ ...base, hook_event_name: "PreToolUse", turn_id: "t2", tool_name: "apply_patch", tool_input: { command: patch }, tool_use_id: "c3" });
    expect(seen.slice(-2)).toEqual([["before", { tool: "apply_patch", kind: "edit", input: { path: "/repo/a.md", content: patch } }], ["before", { tool: "apply_patch", kind: "edit", input: { path: "/repo/b.md", content: patch } }]]);
    why = "нельзя";
    expect((await hook({ ...base, hook_event_name: "PreToolUse", turn_id: "t2", tool_name: "apply_patch", tool_input: { command: patch }, tool_use_id: "c4" })).body).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    const calls = seen.length;
    // чужой тред и событие без секрета двери: точки не позваны
    expect((await hook({ ...base, session_id: "чужой", hook_event_name: "Stop" })).body).toEqual({});
    expect((await hook({ ...base, hook_event_name: "Stop" }, "wrong-secret")).status).toBe(403);
    expect(seen).toHaveLength(calls);
  });
});

// Формы запросов и порядок уведомлений — пробы на настоящем Codex 0.177.4 (15–16 дек. 2026): номер сообщения клиента Codex хранит при
// сообщении и отдаёт в thread/read; сжатие — свой ход с элементом contextCompaction; thread/revert убирает ход и всё после него.
describe("движок Codex: действия над разговором", () => {
  /** n ходов «сообщение → готово»: каждый кончен, сессия свободна. */
  const turns = async (...texts: string[]) => {
    for (const [n, text] of texts.entries()) {
      await say(text, st!.codex(CS).turns.length + 1);
      st!.codex(CS).usage({ inputTokens: 40_000 + n, outputTokens: 2 });
      st!.codex(CS).say("готово");
      const ends = st!.talk().filter((r) => r.kind === "end").length;
      st!.codex(CS).end();
      await until(() => st!.talk().filter((r) => r.kind === "end").length === ends + 1 && row().state === "idle", `ход «${text}» кончился`);
    }
  };

  // чьё: находка дизайна смены модели (тикет pmx6r0757-w616); факт — проба 22 дек. 2026, codex 0.179.0: список ходов у треда без ходов — отказ
  it("разговор Codex без единого хода: очистка — «готово» и новый тред, побочный вопрос — отказ «хода ещё не было»; другой отказ списка ходов остаётся отказом", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS), was = cx.sid;
    expect(await st!.request("session.call", { to: CS, method: "sideQuestion", args: ["что?"] }, PULT)).toMatchObject({ ok: false, why: expect.stringContaining("хода ещё не было") });
    expect(await st!.request("session.rewind", { to: CS }, PULT)).toMatchObject({ ok: true, result: { gone: 0 } });
    await until(() => st!.talk().some((r) => r.kind === "mark" && r.what === "clear") && s.rec.sessionId !== was, "разговор начат заново");
    cx.failTurns = "thread not loaded: x";
    const r = await st!.request("session.rewind", { to: CS }, PULT);
    expect([r.ok, JSON.stringify(r)]).toEqual([false, expect.stringContaining("thread not loaded: x")]);
  });

  // чьё: дизайн «Паритет харнесов», кусок 7 — очистка у Codex: thread/start в том же процессе; устав — у операции срок
  it("очистка у Codex: новый тред в том же процессе с теми же настройками, отметка очистки, следующий ход — в новом треде; Codex отказал — причина в журнале, разговор прежний", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await turns("раз", "два");
    const was = cx.sid;
    // показ: два сообщения человека и два ответа — из памяти Codex, ничего не меняя
    expect(await st!.request("session.rewind", { to: CS, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2 } });
    expect([cx.of("thread/start").length, cx.sid]).toEqual([1, was]);
    expect(await st!.request("session.rewind", { to: CS }, PULT)).toMatchObject({ ok: true, result: { gone: 2 } });
    await until(() => st!.talk().some((r) => r.kind === "mark" && r.what === "clear"), "отметка очистки");
    expect(cx.of("thread/start")[1]).toMatchObject({ cwd: s.rec.cwd, model: GPT, historyMode: "paginated", config: { bypass_hook_trust: true } });
    expect([cx.sid === was, s.rec.sessionId === cx.sid, st!.holders.spawns.length]).toEqual([false, true, 1]);
    await turns("три");
    expect(cx.turns[2]!.threadId).toBe(cx.sid);
    // отказ Codex: приказ взят, разговор прежний
    const now = cx.sid;
    cx.noThread = true;
    await s.act("clear", []);
    await until(() => st!.journal().some((l) => l.msg === "codex.clear"), "отказ очистки в журнале");
    expect(String(st!.journal().find((l) => l.msg === "codex.clear")!.why)).toContain("не начал разговор заново: thread start failed");
    expect([st!.talk().filter((r) => r.kind === "mark" && r.what === "clear").length, s.rec.sessionId]).toEqual([1, now]);
  });

  // чьё: дизайн «Паритет харнесов», кусок 7 — сжатие у Codex: thread/compact/start, отметка по элементу contextCompaction
  it("сжатие у Codex: запрос thread/compact/start, в записях отметка сжатия и конец хода без слов модели; Codex отказал — конец «ошибка», отметки нет", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await turns("раз");
    const before = st!.talk().length;
    expect(await st!.request("session.call", { to: CS, method: "compact" }, PULT)).toMatchObject({ ok: true });
    await until(() => st!.talk().some((r) => r.kind === "mark" && r.what === "compact") && row().state === "idle", "отметка сжатия, сессия свободна");
    expect(cx.of("thread/compact/start")).toEqual([{ threadId: cx.sid }]);
    const after = st!.talk().slice(before);
    expect(after.filter((r) => r.kind === "mark" && r.what === "compact")).toEqual([expect.not.objectContaining({ size: expect.anything() })]);
    expect([after.filter((r) => r.kind === "out").length, after.at(-1)]).toMatchObject([0, { kind: "end", stop: "done" }]);
    expect(cx.turns).toHaveLength(1);
    cx.noCompact = true;
    expect(await st!.request("session.call", { to: CS, method: "compact" }, PULT)).toMatchObject({ ok: true });
    const ended = () => st!.talk().at(-1) as { kind: string; stop?: string; why?: string };
    await until(() => ended().kind === "end" && ended().stop === "error" && row().state === "idle", "сжатие кончилось ошибкой");
    expect([ended().why, st!.talk().filter((r) => r.kind === "mark" && r.what === "compact").length]).toEqual(["compact failed", 1]);
  });

  // чьё: дизайн «Паритет харнесов», кусок 7 — откат у Codex: thread/revert до хода; пробы 16 дек. — номер сообщения флота Codex отдаёт в памяти
  it("откат к сообщению у Codex: место — ход сообщения в памяти Codex по номеру флота; показ ничего не меняет; откат — новый процесс и thread/revert с хода этого сообщения", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    let cx = st!.codex(CS);
    await turns("раз", "два", "три");
    const ins = st!.talk().filter((r) => r.kind === "in");
    // каждое сообщение ушло Codex со своим номером флота
    expect(cx.turns.map((t) => t.clientUserMessageId)).toEqual(ins.map((r) => r.id));
    const was = cx.sid, second = ins[1]!.id!, ids = cx.mem(was).map((t) => t.id);
    expect(await st!.request("session.rewind", { to: CS, upto: "нет-такого" }, PULT)).toMatchObject({ ok: false, error: "not_found" });
    // второе сообщение и всё после него: два сообщения человека и два ответа; его слова — в ответе
    expect(await st!.request("session.rewind", { to: CS, upto: second, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2, text: "два" } });
    // файлов харнес не возвращает: причина — о файлах, в ответе показа и отката; разговор откатывается
    expect(await st!.request("session.rewind", { to: CS, upto: second, files: true, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2, text: "два", nofiles: "снимков файлов Codex не ведёт: его откат разговора файлы не меняет" } });
    expect([cx.of("thread/revert"), st!.holders.spawns.length]).toEqual([[], 1]);
    expect(await st!.request("session.rewind", { to: CS, upto: second, files: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2, nofiles: "снимков файлов Codex не ведёт: его откат разговора файлы не меняет" } });
    await until(() => st!.holders.spawns.length === 2 && row().state === "idle", "новый процесс после отката");
    expect(st!.talk().findLast((r) => r.kind === "mark" && r.what === "open")).toMatchObject({ text: "Откат к «два» · файлы не возвращены: снимков файлов Codex не ведёт: его откат разговора файлы не меняет" });
    cx = st!.codex(CS);
    // тред тот же; убраны ход второго сообщения и всё после него — память кончается первым ходом
    expect(cx.of("thread/resume")).toMatchObject([{ threadId: was }]);
    expect(cx.of("thread/revert")).toEqual([{ threadId: was, beforeTurnId: ids[1] }]);
    expect([cx.mem(was).map((t) => t.id), s.rec.sessionId, s.rec.upto]).toEqual([[ids[0]], was, undefined]);
    await turns("заново");
    expect(cx.turns[0]!.threadId).toBe(was);
  });

  // чьё: факт пробы 16 дек. — ввод посреди хода Codex хранит вторым сообщением того же хода; thread/revert режет только по ходам
  it("откат к сообщению, пришедшему посреди хода, — отказ словами: Codex откатывает по границе хода", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("долгая задача", 1);
    expect((await st!.request("message", { to: CS, text: "и ещё проверь тесты" }, PULT)).ok).toBe(true);
    await until(() => cx.steers.length === 1, "ввод посреди хода у Codex");
    cx.say("учёл");
    cx.end();
    await until(() => row().state === "idle", "ход кончился");
    const [first, steered] = st!.talk().filter((r) => r.kind === "in").map((r) => r.id!);
    expect(await st!.request("session.rewind", { to: CS, upto: first, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 1, text: "долгая задача" } });
    const r = await st!.request("session.rewind", { to: CS, upto: steered, dry: true }, PULT);
    expect(r).toMatchObject({ ok: false, error: "not_found" });
    expect(String((r as { why?: string }).why)).toMatch(/^Codex режет разговор только по началу хода/);
  });

  // чьё: дизайн «Паритет харнесов», решение 5 — копия до места у Codex: thread/fork по ход включительно
  it("копия сессии Codex до места: тред копии — память исходного по ход перед названным сообщением (thread/fork с lastTurnId)", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const src = st!.codex(CS);
    await turns("раз", "два");
    const ids = src.mem(src.sid).map((t) => t.id), second = st!.talk().filter((r) => r.kind === "in")[1]!;
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS, upto: second.seq - 1 } }, PULT)).toMatchObject({ ok: true });
    const copy = "copy@laptop";
    await until(() => !!st!.codex(copy) && st!.kernel.sessions.get(copy)?.state === "idle", "копия готова");
    const twin = st!.codex(copy);
    expect(twin.of("thread/fork")[0]).toMatchObject({ threadId: src.sid, lastTurnId: ids[0], excludeTurns: true });
    expect([twin.mem(twin.sid).map((t) => t.id), src.mem(src.sid).map((t) => t.id)]).toEqual([[ids[0]], ids]);
  });

  // чьё: слово владельца 27 дек. — «Форк отсюда» работает у каждого сообщения, где стоит кнопка; тикет pmx6r0757-w1536
  it("копия сессии Codex до сообщения, пришедшего посреди хода: прошлое — по записям, с началом того же хода и без того, что после", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("ДОЛГАЯ", 1);
    cx.say("НАЧАЛО");
    cx.usage({ inputTokens: 100, outputTokens: 5 });
    await until(() => st!.talk().some((r) => r.kind === "out"), "первые слова в разговоре");
    expect((await st!.request("message", { to: CS, text: "ВСТАВКА" }, PULT)).ok).toBe(true);
    await until(() => cx.steers.length === 1, "ввод посреди хода у Codex");
    cx.say("УЧЁЛ");
    cx.end();
    await until(() => row().state === "idle", "ход кончился");
    const mid = st!.talk().find((r) => r.kind === "in" && r.text === "ВСТАВКА")!, copy = "copy@laptop";
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS, upto: mid.seq - 1 } }, PULT)).toMatchObject({ ok: true });
    await until(() => !!st!.codex(copy) && st!.kernel.sessions.get(copy)?.state === "idle", "копия готова");
    expect(st!.kernel.talk.after(st!.kernel.sessions.get(copy)!.rec.talk!, 0)![0]).toMatchObject({ what: "open", way: "history", upto: mid.seq - 1 });
    expect(st!.codex(copy).of("thread/fork")).toEqual([]);
    expect((await st!.request("message", { to: copy, text: "дальше" }, PULT)).ok).toBe(true);
    await until(() => st!.codex(copy).turns.length === 1, "первый ход копии");
    const got = JSON.stringify(st!.codex(copy).turns[0]!.input);
    expect(["ДОЛГАЯ", "НАЧАЛО", "дальше", "ВСТАВКА", "УЧЁЛ"].filter((w) => got.includes(w))).toEqual(["ДОЛГАЯ", "НАЧАЛО", "дальше"]);
  });

  // чьё: живая проба code-dev 22 дек. (codex 0.179.0) — пока память сжимается перед ходом, thread/turns/list отдаёт ход без сообщения
  it("Codex сжимает память перед ходом: копия занятой сессии берёт разговор до этого хода — и после подмены Host; постороннее сообщение местом не становится", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await turns("раз", "два");
    const ids = cx.mem(cx.sid).map((t) => t.id);
    cx.precompact = true;
    await say("три", 3);
    await until(() => row().state === "busy", "ход идёт");
    const copy = async (name: string) => {
      expect(await st!.request("session.open", { to: "@laptop", spec: { name }, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
      await until(() => !!st!.codex(`${name}@laptop`)?.of("thread/fork").length, "копия открыта");
      return st!.codex(`${name}@laptop`).of("thread/fork")[0];
    };
    expect(await copy("one")).toMatchObject({ threadId: cx.sid, lastTurnId: ids[1] });
    expect(await st!.request("session.rewind", { to: CS, upto: "нет-такого", dry: true }, PULT)).toMatchObject({ ok: false, error: "not_found" });
    await swap();
    await until(() => st!.kernel.sessions.get(CS)!.launched === "attach" && row()?.state === "busy", "подключение к процессу Codex");
    expect(await copy("two")).toMatchObject({ threadId: cx.sid, lastTurnId: ids[1] });
  });

  // чьё: находка совета prod64 (Opus) — номер сообщения, которым начат ход, писался только с turn/started
  it("ход взят, Codex о его начале ещё не сказал, Host подменён: копия находит место по памяти движка", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await turns("раз");
    const ids = cx.mem(cx.sid).map((t) => t.id);
    cx.precompact = true;
    cx.silentStart = true;
    await say("два", 2);
    await until(() => row().state === "busy", "ход идёт");
    await swap();
    await until(() => st!.kernel.sessions.get(CS)!.launched === "attach" && row()?.state === "busy", "подключение к процессу Codex");
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
    await until(() => !!st!.codex("copy@laptop")?.of("thread/fork").length, "копия открыта");
    expect(st!.codex("copy@laptop").of("thread/fork")[0]).toMatchObject({ lastTurnId: ids[0] });
  });

  // чьё: находка совета prod64 (Opus) — место становилось концом списка, когда идёт ход с другим сообщением
  it.each([
    ["ход без сообщения — он сам", [{ id: "t1", status: "completed", items: [said("m1")] }, { id: "t2", status: "inProgress", items: [] }], { gone: 1, kept: "t1" }],
    ["хода в списке ещё нет — конец списка", [{ id: "t1", status: "completed", items: [said("m1")] }], { gone: 0, kept: "t1" }],
    ["идёт ход с другим сообщением — отказ", [{ id: "t1", status: "completed", items: [said("m1")] }, { id: "t2", status: "inProgress", items: [said("m9")] }], "not_found"],
  ])("место сообщения, которым начат идущий ход: %s", async (_, data, want) => {
    const cut = cutOf(async () => ({ data, nextCursor: null }), "t", "m2", "m2");
    if (typeof want === "string") await expect(cut).rejects.toMatchObject({ word: want });
    else expect(await cut).toEqual(want);
  });

  // чьё: замер 22 дек. 2026 — разговоры прода одним ответом весили 41 и 54 МиБ, один ход — 27: строка длиннее 32 МиБ снимает процесс;
  // страницы элементов того же разговора — 47 МиБ: посреди хода они заняли бы буфер держателя, и ход встал бы (pmx6r0757-w422)
  it("длинный разговор: откат, копия и побочный вопрос читают память Codex страницами ходов; ни весь разговор одной строкой, ни элементы ходов Host не просит", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await turns("раз", "два", "три", "четыре", "пять");
    const ins = st!.talk().filter((r) => r.kind === "in"), before = cx.requests.length;
    expect(await st!.request("session.rewind", { to: CS, upto: ins[1]!.id, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 4, text: "два" } });
    expect(await st!.request("session.call", { to: CS, method: "sideQuestion", args: ["что дальше?"] }, PULT)).toMatchObject({ ok: true });
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
    await until(() => !!st!.codex("copy@laptop") && st!.kernel.sessions.get("copy@laptop")?.state === "idle", "копия готова");
    const asked = [...cx.requests.slice(before), ...st!.codex("copy@laptop").requests];
    expect(asked.filter((r) => ["thread/read", "thread/items/list"].includes(r.method) || (r.method === "thread/fork" && !r.params.excludeTurns))).toEqual([]);
    expect(asked.filter((r) => r.method === "thread/turns/list").every((r) => r.params.limit > 0)).toBe(true);
  });

  // чьё: дизайн «Паритет харнесов», кусок 7 — справки Codex запросами app-server; чего он не умеет — отказ со словами причины из записи движка
  it("справки у Codex: занятость контекста — из его счёта, серверы и хуки — его списками, побочный вопрос — от последнего хода мимо разговора; до первого хода и неумеемое — отказ словами", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    const call = (method: string, args?: unknown) => st!.request("session.call", { to: CS, method, ...(args !== undefined ? { args } : {}) }, PULT);
    expect(await call("contextUsage")).toMatchObject({ ok: false, error: "not_supported" });
    expect(await call("sideQuestion", ["что дальше?"])).toMatchObject({ ok: false, error: "not_supported" });
    await turns("раз");
    expect(await call("contextUsage")).toMatchObject({ ok: true, result: { used: 40_002, max: 258_400, parts: [{ name: "Разговор", tokens: 40_002 }] } });
    cx.servers = [{ name: "fleet", runtimeStatus: "connected", tools: { message: {}, fleet_list: {} }, authStatus: "bearerToken" }, { name: "docs", runtimeStatus: "authenticationRequired", tools: {}, toolsError: "нужен вход" }];
    expect(await call("mcpStatus")).toMatchObject({ ok: true, result: [{ name: "fleet", status: "connected", tools: 2 }, { name: "docs", status: "needs-auth", error: "нужен вход", tools: 0 }] });
    expect(cx.of("mcpServerStatus/list")).toMatchObject([{ threadId: cx.sid }]);
    cx.hooks = [{ eventName: "preToolUse", matcher: null, command: "node hook.mjs" }, { eventName: "stop", matcher: "Bash", command: "node stop.mjs" }];
    expect(await call("hooks")).toMatchObject({ ok: true, result: [{ event: "preToolUse", text: "node hook.mjs" }, { event: "stop", matcher: "Bash", text: "node stop.mjs" }] });
    const records = st!.talk().length;
    cx.aside = "дальше — тесты";
    expect(await call("sideQuestion", ["что дальше?"])).toMatchObject({ ok: true, result: { text: "дальше — тесты" } });
    expect(cx.of("thread/sample")).toEqual([{ threadId: cx.sid, expectedTurnId: cx.mem(cx.sid)[0]!.id, prompt: "что дальше?" }]);
    expect([st!.talk().length, cx.turns.length]).toEqual([records, 1]);
    // чьё: слово ведущей 16 дек. — причины отказа видны до вызова: строка сессии называет их по записи движка; умеемого и перезапуска в ней нет
    expect(Object.keys(row().unable).sort()).toEqual(["agents", "commands", "mcpAuthenticate", "mcpReconnect", "mcpToggle", "permissionRules", "status", "tasks"]);
    expect(row().unable.tasks).toContain("уводит сама модель");
    for (const [method, word] of [["commands", "списка команд нет"], ["tasks", "уводит сама модель"], ["mcpReconnect", "при открытии треда"]] as const) {
      const r = await call(method, ["x"]);
      expect(r).toMatchObject({ ok: false, error: "not_supported" });
      expect(String((r as { why?: string }).why)).toContain(word);
    }
  });

  // чьё: дизайн «Паритет харнесов», ячейка «Фоновые задачи · Codex»; факт — проба 16 дек. 2026, Codex 0.177.4: команда жива после конца хода,
  // её конец — элементом команды, остановка — thread/backgroundTerminals/terminate по номеру процесса из списка
  it("фоновая команда Codex — работа флота: идёт после конца хода, вывод — действием по её номеру, «стоп» кончает её у Codex; итог вызова — одной записью, вызов — одной", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    const call = (method: string, args?: unknown) => st!.request("session.call", { to: CS, method, ...(args !== undefined ? { args } : {}) }, PULT);
    const lives: Array<Record<string, unknown>> = [];
    st!.kernel.sessions.get(CS)!.tell = ((tell) => function (this: unknown, l: Record<string, unknown>) { if (l.t === "task") lives.push(l); return tell.call(this, l as never); })(s.tell);
    await say("подними сервер", 1);
    cx.run("c1", "npm run dev");
    await until(() => s.rec.tasks?.length === 1, "команда — идущая работа");
    cx.printed("c1", "ready\n");
    cx.say("сервер поднят");
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился, команда идёт");
    expect(lives).toMatchObject([{ t: "task", id: "c1", call: "c1", title: "npm run dev", bg: false }, { t: "task", id: "c1", bg: true }]);
    expect([s.rec.tasks?.map((t) => t.id), st!.talk().map((r) => r.kind)]).toEqual([["c1"], ["in", "out", "out", "end"]]);
    expect(await call("taskOutput", ["c1"])).toMatchObject({ ok: true, result: { text: "ready\n", total: 6 } });
    expect(await call("taskStop", ["нет такой"])).toMatchObject({ ok: false, error: "not_found" });
    expect(await call("taskStop", ["c1"])).toMatchObject({ ok: true });
    expect(cx.of("thread/backgroundTerminals/terminate")).toEqual([{ threadId: cx.sid, processId: "p-c1" }]);
    await until(() => !s.rec.tasks, "работа кончена");
    expect(lives.at(-1)).toMatchObject({ t: "task", id: "c1", end: "stopped" });
    const got = st!.talk();
    expect(got.map((r) => r.kind)).toEqual(["in", "out", "out", "end", "tool"]);
    expect(got.filter((r) => r.kind === "out" && r.parts.some((p) => p.t === "call" && p.id === "c1"))).toHaveLength(1);
    expect(got.at(-1)).toMatchObject({ kind: "tool", id: "c1", text: "ready\n", error: true });
    expect(await call("taskOutput", ["c1"])).toMatchObject({ ok: false, error: "not_found" });
  });

  // чьё: факт — находка pmx6r0757-w798: от конца команды до смены модели 30 с простоя, хода о её конце Codex не начинает
  it("просьба о перезапуске при фоновой команде Codex: новый процесс встаёт по её концу, а не через ступень ожидания", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS), spawns = () => st!.holders.spawns.length, was = spawns();
    await say("подними сервер", 1);
    cx.run("c1", "npm run dev");
    await until(() => s.rec.tasks?.length === 1, "команда — идущая работа");
    cx.say("сервер поднят");
    cx.end();
    await until(() => row().state === "idle", "ход кончился, команда идёт");
    expect(await st!.request("session.call", { to: CS, method: "restart" }, PULT)).toMatchObject({ ok: true });
    expect([spawns(), !!s.rec.after]).toEqual([was, true]);
    cx.ran("c1", "npm run dev", "готово");
    // часы стенда стоят: ступень ожидания сама не настанет
    await until(() => spawns() === was + 1, "новый процесс");
    expect(s.rec.after).toBeUndefined();
  });

  // чьё: договор живого куска — фоновую работу страница показывает строкой; порядок строк — проба 22 дек. 2026, 0.179.0-2: ввод посреди хода
  // отпускает команду, которая ещё не началась, модель её не ждёт — item/started приходит за turn/completed
  it("команда Codex началась за концом хода: она в фоне сразу, вызов и итог — по записи, следующий ход кончается своими словами", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS), lives: Array<Record<string, unknown>> = [];
    s.tell = ((tell) => function (this: unknown, l: Record<string, unknown>) { if (l.t === "task") lives.push(l); return tell.call(this, l as never); })(s.tell);
    await say("прогони тесты", 1);
    cx.say("запустил");
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился");
    cx.run("c1", "npm test");
    await until(() => s.rec.tasks?.length === 1, "команда — идущая работа");
    expect(lives).toMatchObject([{ t: "task", id: "c1", title: "npm test", bg: true }]);
    cx.ran("c1", "npm test", "ok\n");
    await until(() => !s.rec.tasks, "работа кончена");
    await say("что вышло?", 2);
    cx.say("зелёные");
    cx.end();
    await until(() => st!.talk().filter((r) => r.kind === "end").length === 2, "второй ход кончился");
    expect(st!.talk().map((r) => [r.kind, r.kind === "out" ? r.parts[0]?.t : r.kind === "tool" ? r.id : (r as { text?: string }).text])).toEqual([
      ["in", "прогони тесты"], ["out", "text"], ["end", "запустил"], ["out", "call"], ["tool", "c1"], ["in", "что вышло?"], ["out", "text"], ["end", "зелёные"],
    ]);
  });

  // чьё: закреплено «Одно действие — три харнеса» — прерывание; факт — проба 22 дек. 2026, 0.179.0-2: turn/interrupt команду хода не снимает
  it.each([["тот же Host", false], ["после подмены Host", true]])("«прервать» у Codex снимает команды, которых ждал ход, и опрошенную тоже; уведённая в фон идёт дальше: %s", async (_name, swapped) => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS), usage = { inputTokens: 10, outputTokens: 1 };
    await say("подними сервер и прогони тесты", 1);
    cx.run("dev", "npm run dev");
    cx.usage(usage);
    // команды следующего ответа: сервер остался в фоне; счёт этого ответа — модель опрашивает тесты, нового элемента нет
    cx.run("test", "npm test");
    cx.run("lint", "npm run lint");
    cx.usage(usage);
    await until(() => s.rec.tasks?.length === 3, "три идущие работы");
    await cx.settle();
    if (swapped) await swap(), await until(() => st!.kernel.sessions.get(CS)!.launched === "attach", "подключение к процессу Codex");
    expect((await st!.request("session.call", { to: CS, method: "interrupt" }, PULT)).ok).toBe(true);
    await until(() => st!.talk().filter((r) => r.kind === "tool").length === 2, "итоги снятых команд");
    expect(cx.of("thread/backgroundTerminals/terminate").map((p) => p.processId)).toEqual(["p-test", "p-lint"]);
    expect(st!.talk().find((r) => r.kind === "end")).toMatchObject({ stop: "interrupted" });
    expect(st!.kernel.sessions.get(CS)!.rec.tasks).toMatchObject([{ id: "dev" }]);
  });

  // чьё: закреплённая секция «Обновление флота процесс не трогает» — то, что Host помнит о живом процессе, новая сборка читает у прежней
  it("подмена Host при идущей фоновой команде Codex: её конец новый Host пишет итогом без второго вызова, работа кончена", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("подними сервер", 1);
    cx.run("c1", "npm run dev");
    cx.say("сервер поднят");
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился, команда идёт");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach", "подключение к процессу Codex");
    expect(again.rec.tasks).toMatchObject([{ id: "c1" }]);
    cx.ran("c1", "npm run dev", "bye\n");
    await until(() => !again.rec.tasks, "работа кончена");
    const got = st!.talk();
    expect(got.map((r) => r.kind)).toEqual(["in", "out", "out", "end", "tool"]);
    expect(got.filter((r) => r.kind === "out" && r.parts.some((p) => p.t === "call" && p.id === "c1"))).toHaveLength(1);
  });

  // чьё: прототип code-think 23 дек. (pmx6r0757-w1105) — ответ на запрос хода прежнего Host уходил в никуда: сессия оставалась занятой навсегда
  it("Host сменился раньше ответа на запрос хода, и Codex в ходе отказал: ход кончен ошибкой с его словами, сессия берёт следующее", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    cx.silentStart = true;
    await say("работай", 1);
    await cx.settle();
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && again.state === "busy", "ход подхвачен");
    cx.silentStart = false;
    cx.refuseStart("модель недоступна");
    await until(() => again.state === "idle", "ход кончен");
    expect(st!.talk().filter((r) => r.kind === "end")).toMatchObject([{ stop: "error", why: "модель недоступна" }]);
    await say("ещё раз", 2);
  });

  it("процесс Codex умер посреди хода: слова, ещё не ставшие записью, — в разговоре, идущая команда сосчитана", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("подними сервер", 1);
    cx.run("c1", "npm run dev");
    cx.say("сервер поднят");
    await until(() => s.rec.tasks?.length === 1, "работа идёт");
    await cx.settle();
    cx.exit(null, "", "SIGKILL");
    await until(() => st!.codex(CS) !== cx && st!.codex(CS)?.turns.length === 1, "весть у нового процесса");
    expect(JSON.stringify(st!.codex(CS).turns[0]!.input)).toContain("Итога фоновых работ прежнего процесса (1) не будет");
    expect(st!.talk().flatMap((r) => (r.kind === "out" ? r.parts.flatMap((p) => (p.t === "text" ? [p.text] : [])) : []))).toEqual(["сервер поднят"]);
  });

  // чьё: закреплено «Одно действие — три харнеса» — работа субагента записями разговора; факт — проба 22 дек., 0.179.0-2
  it("субагент Codex: запуск — вызов, его слова, команды и счёт — записями под этим вызовом, конец — итог вызова; ответ главного с ними не смешан; подмена Host связь не теряет", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("поручи", 1);
    await cx.settle();
    const sub = cx.helper("call_1", "t-sub", "probe");
    cx.say("жду");
    sub.run("c-9", "echo раз", "раз");
    sub.usage({ inputTokens: 50, outputTokens: 9, reasoningOutputTokens: 4 });
    await cx.settle();
    await swap();
    await until(() => st!.kernel.sessions.get(CS)!.launched === "attach", "подключение");
    sub.say("субагент кончил");
    sub.usage({ inputTokens: 60, outputTokens: 3 });
    sub.end();
    cx.usage({ inputTokens: 100, outputTokens: 5 });
    cx.end();
    await until(() => st!.talk().some((r) => r.kind === "end"), "ход кончился");
    const got = st!.talk();
    expect(got.find((r) => r.kind === "out" && r.parts[0]?.t === "call")).toMatchObject({ parts: [{ t: "call", id: "call_1", kind: "agent", input: { description: "probe", model: "gpt-6-luna" } }] });
    expect(got.filter((r) => r.under === "call_1").map((r) => (r.kind === "out" ? [r.parts.map((p) => (p.t === "call" ? p.id : p.text)).join(), r.usage?.out] : [r.kind, (r as { text?: string }).text]))).toEqual([["c-9", undefined], ["tool", "раз"], ["", 9], ["субагент кончил", 3]]);
    // записи субагента — его моделью, а не моделью главного
    expect(new Set(got.flatMap((r) => (r.kind === "out" && r.under === "call_1" ? [r.model] : [])))).toEqual(new Set(["gpt-6-luna"]));
    expect(got.find((r) => r.kind === "tool" && r.id === "call_1")).toMatchObject({ text: "субагент кончил" });
    expect(got.filter((r) => r.kind === "out" && !r.under).flatMap((r) => (r.kind === "out" ? r.parts.map((p) => (p.t === "text" ? p.text : p.t)) : []))).toEqual(["call", "жду"]);
    expect(got.at(-1)).toMatchObject({ kind: "end", text: "жду" });
  });

  // чьё: приёмка w502 (code-triage, 22 дек.); закреплено «Обновление флота процесс не трогает»
  it("подмена Host посреди команды субагента: вызов в разговоре один, итог — под ним", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("поручи", 1);
    await cx.settle();
    const sub = cx.helper("call_1", "t-sub", "probe");
    sub.began("c-10", "echo два");
    await until(() => st!.talk().some((r) => r.under === "call_1"), "вызов субагента в разговоре");
    await cx.settle();
    await swap();
    await until(() => st!.kernel.sessions.get(CS)!.launched === "attach", "подключение");
    sub.ended("c-10", "echo два", "два");
    await until(() => st!.talk().some((r) => r.kind === "tool" && r.id === "c-10"), "итог команды субагента");
    expect(st!.talk().filter((r) => r.under === "call_1").map((r) => r.kind)).toEqual(["out", "tool"]);
  });

  // чьё: pmx6r0757-w1192 — «стоп» у субагента отвечал «уже кончила», а он шёл дальше; как Codex его снимает — проба на настоящей программе 23 дек.
  it("«стоп» снимает субагента Codex: его ход прерван, его команда снята, работа кончена и держать перезапуск нечему — и после подмены Host", async () => {
    for (const after of [false, true]) {
      await fleet();
      await st!.open("site", CHATGPT);
      const cx = st!.codex(CS);
      await say("поручи", 1);
      await cx.settle();
      const sub = cx.helper("call_1", "t-sub", "probe");
      sub.say("начал");
      sub.began("c-10", "npm test");
      cx.end();
      const s = () => st!.kernel.sessions.get(CS)!;
      await until(() => s().rec.tasks?.length === 1 && s().state === "idle" && st!.talk().some((r) => r.under === "call_1"), "субагент — идущая работа");
      if (after) {
        await cx.settle();
        await swap();
        await until(() => s().launched === "attach" && s().state === "idle", "подключение");
      }
      expect(await st!.request("session.call", { to: CS, method: "taskStop", args: ["t-sub"] }, PULT)).toMatchObject({ ok: true });
      await until(() => !s().rec.tasks, "работы нет");
      expect([cx.of("turn/interrupt").at(-1), cx.asides.get("t-sub")!.size, s().free]).toEqual([{ threadId: "t-sub", turnId: "turn-t-sub" }, 0, true]);
      expect(st!.talk().find((r) => r.kind === "tool" && r.id === "call_1")).toMatchObject({ error: true, ...(after ? {} : { text: "начал" }) });
      expect(await st!.request("session.call", { to: CS, method: "taskStop", args: ["t-sub"] }, PULT)).toMatchObject({ ok: false, error: "not_found" });
    }
  });

  // чьё: приёмка w502 (code-triage, 22 дек.) — прежний тред движок больше не слушает: без конца работа держала бы перезапуск и удаление до 6 часов
  it("очистка у Codex при идущем субагенте: его работа у сессии кончена", async () => {
    await fleet();
    const { s } = await st!.open("site", CHATGPT);
    const cx = st!.codex(CS);
    await say("поручи", 1);
    await cx.settle();
    cx.helper("call_1", "t-sub", "probe");
    cx.end();
    await until(() => s.rec.tasks?.length === 1 && s.state === "idle", "субагент — идущая работа");
    await s.act("clear", []);
    await until(() => st!.talk().some((r) => r.kind === "mark" && r.what === "clear"), "разговор начат заново");
    expect(s.rec.tasks).toBeUndefined();
  });

  it("режимов «план», «правки» и «авто» у Codex нет — отказ с причиной, а не «спрашивать» молча", async () => {
    await fleet();
    await st!.open("site", CHATGPT);
    for (const mode of ["plan", "edits", "auto"]) expect(await st!.request("session.update", { to: CS, patch: { mode } }, PULT)).toMatchObject({ ok: false, error: "not_supported", why: expect.stringContaining("два режима") });
    expect(st!.kernel.sessions.get(CS)!.rec.spec.mode).not.toBe("plan");
  });

  // чьё: дизайн «Паритет харнесов», кусок 7 — усилие мысли и режим разрешений Codex берёт живому треду, со следующего хода
  it("настройки у Codex: усилие мысли из документа сессии идёт с первым ходом; правка усилия и режима — запросом живому треду без нового процесса; после «спрашивать» вызов инструмента сервера — вопрос человеку", async () => {
    await fleet();
    await st!.open("site", { ...CHATGPT, effort: "high" });
    const cx = st!.codex(CS);
    await turns("раз");
    expect(cx.turns[0]).toMatchObject({ effort: "high" });
    expect(await st!.request("session.update", { to: CS, patch: { effort: "low", mode: "ask" } }, PULT)).toMatchObject({ ok: true });
    await until(() => cx.of("thread/settings/update").some((p) => p.effort === "low"), "правка ушла треду");
    expect(cx.of("thread/settings/update").filter((p) => p.effort || p.approvalPolicy)).toEqual([{ threadId: cx.sid, approvalPolicy: "untrusted", effort: "low" }]);
    expect(st!.holders.spawns).toHaveLength(1);
    await say("два", 2);
    expect(cx.turns[1]).toMatchObject({ effort: "low" });
    // режим «спрашивать»: о вызове инструмента сервера Codex спрашивает формой — теперь её решает человек, а не «да» сразу
    const asked = cx.askMcp("fleet", "message", { to: "a@b" });
    await until(() => row().state === "waiting", "вопрос человеку");
    cx.end("interrupted");
    await asked;
    // снятый уровень (находка совета prod58, 21 дек.): треду — effort: null, следующий ход идёт без прежнего уровня
    await until(() => row().state === "idle", "ход прерван");
    expect(await st!.request("session.update", { to: CS, patch: { effort: null } }, PULT)).toMatchObject({ ok: true });
    await until(() => cx.of("thread/settings/update").some((p) => "effort" in p && p.effort === null), "снятие ушло треду");
    await turns("три");
    expect(cx.turns.at(-1)).not.toHaveProperty("effort");
  });
});
