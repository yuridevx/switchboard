// Эталоны отправки журнала машины в историю флота (ClickHouse): пачками с места остановки, место сдвигается только после ответа службы.
// Источник — дизайн «Аккаунты и модели»: слово пользователя 15 нояб. — «вся история и весь лог должен быть в ClickHouse», «observability first».
import { appendFileSync, existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TALK_BLOBS, TALK_FILE, type Frame, type LogLine, type TalkRecord } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as machine, SHIP_MS, SHIP_RETRY_MS } from "../src/modules/machine/machine.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const start = async (o: Parameters<typeof stand>[0] = {}) => {
  const st = await stand({ modules: [machine()], ...o });
  stands.push(st);
  return st;
};

/** Всё, что должно уйти в историю: строки файлов журнала машины и записи разговоров. */
const onDisk = (st: Stand): string[] => {
  const dir = join(st.home, "journal");
  return [...readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean)), ...(st.kernel.disk as any).db.prepare("select value from record").all().map((r: { value: string }) => r.value)];
};
/** Подделка истории флота: строки складываются по ключу таблицы — файл, начало пачки, номер строки; повтор пачки строк не добавляет. */
const history = () => {
  const rows = new Map<string, string>();
  const take = (f: Frame) => {
    for (const p of f.files as Part[]) p.lines.forEach((text, n) => rows.set(TALK_FILE.test(p.file) ? `${p.file}|${JSON.parse(text).talk}|${JSON.parse(text).seq}` : `${p.file}|${p.pos}|${n}`, text));
    return {};
  };
  return { rows, take };
};
/** Кусок файла в пачке. */
type Part = { file: string; pos: number; lines: string[] };
const partsOf = (f: Frame) => f.files as Part[];
const writes = (st: Stand) => st.services.of("log.write");
/** Такт отправки: прошлый проход кончен, сдвинуть часы и дождаться, пока служба увидит ещё один запрос. */
const tickShip = async (st: Stand, ms: number) => {
  await until(() => st.clock.pending().includes(ms), "проход отправки закончен");
  const before = writes(st).length;
  st.clock.advance(ms);
  await until(() => writes(st).length > before, "пачка журнала ушла службе");
};
/** Такт за тактом, пока в истории не станет столько же строк, сколько в файлах: дописанное за проход уходит следующим. */
const caughtUp = async (st: Stand, rows: Map<string, string>) => {
  const same = () => rows.size === onDisk(st).length;
  while (await until(() => same() || st.clock.pending().includes(SHIP_MS), "в истории столько же строк, сколько в файлах журнала"), !same()) st.clock.advance(SHIP_MS);
};

describe("журнал машины → история флота", () => {
  // эталон: «ClickHouse недоступен час; сессии работают» — чьё: слово пользователя 15 нояб. — «observability first»; устав — часть падает одна
  it("ClickHouse недоступен час: сессия работает; после возврата отправка продолжилась с места остановки, потерянных строк 0", async () => {
    const st = await start();
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    await tickShip(st, SHIP_MS);
    await caughtUp(st, ch.rows);
    // проход отправки закончен — следующий такт поставлен: иначе строки открытия сессии ушли бы хвостом этого же прохода
    await until(() => st.clock.pending().includes(SHIP_MS), "проход отправки закончен");
    const accepted = writes(st).length;

    st.services.handlers["log.write"] = () => {
      throw { word: "analytics_unavailable", why: "ClickHouse ответил 503" };
    };
    // час без ClickHouse: сессия открывается и ходит, журнал пишется в файл
    await st.open("site", { model: "claude-fable-5-2" });
    await st.turn("site@laptop");
    // первую попытку зовёт конец хода, дальше — раз в минуту
    await until(() => writes(st).length > accepted, "пачка конца хода отказана");
    for (let minute = 1; minute < 60; minute++) {
      st.kernel.log.info("probe", { why: `минута ${minute}` });
      await tickShip(st, SHIP_RETRY_MS);
    }
    expect(st.kernel.sessions.get("site@laptop")!.state).toBe("idle");
    const refused = writes(st).slice(accepted);
    expect(refused).toHaveLength(60);
    // места не сдвинулись: каждая попытка — с начала файла разговора, он в пачке первый
    const [talk] = partsOf(refused[0]!), first = (f: Frame) => { const { file, pos } = partsOf(f)[0]!; return `${file}|${pos}`; };
    expect(TALK_FILE.test(talk!.file)).toBe(true);
    expect(new Set(refused.map(first))).toEqual(new Set([`${talk!.file}|0`]));
    // отказ — одна строка журнала, а не строка на попытку
    expect(st.journal().filter((l) => l.msg === "log_ship")).toMatchObject([{ level: "warn", word: "analytics_unavailable" }]);

    st.services.handlers["log.write"] = ch.take;
    await tickShip(st, SHIP_RETRY_MS);
    // возврат — строка журнала; она сама уходит следующей пачкой
    await until(() => st.journal().some((l) => l.msg === "log_ship" && l.level === "info"), "строка о возврате истории");
    await caughtUp(st, ch.rows);
    expect(first(writes(st)[accepted + 60]!)).toBe(`${talk!.file}|0`);
    expect([...ch.rows.values()].sort()).toEqual(onDisk(st).sort());
    expect(st.journal().filter((l) => l.msg === "log_ship").map((l) => l.level)).toEqual(["warn", "info"]);
  });

  // эталон: «Машину остановили посреди отправки пачки» — чьё: слово пользователя 2 нояб. — «у всех операций лимит и graceful shutdown»
  it("машину остановили посреди отправки: остановка не ждёт ответа; новая машина отправила с того же места, строк в истории — как в файле", async () => {
    const first = await start();
    const ch = history();
    first.services.handlers["log.write"] = ch.take;
    await tickShip(first, SHIP_MS);
    await caughtUp(first, ch.rows);
    // пачка записана, а ответ до машины не дошёл: запрос висит
    first.services.handlers["log.write"] = (f) => (ch.take(f), new Promise(() => {}));
    first.kernel.log.info("probe", { why: "строка перед остановкой" });
    await tickShip(first, SHIP_MS);
    const hung = partsOf(writes(first).at(-1)!)[0]!;
    expect(hung.pos).toBeGreaterThan(0);
    await first.stop();
    expect(first.exits).toEqual([0]);

    const second = await start({ home: first.home });
    second.services.handlers["log.write"] = ch.take;
    await tickShip(second, SHIP_MS);
    const again = partsOf(writes(second)[0]!).find((p) => p.file === hung.file)!;
    expect(again.pos).toBe(hung.pos);
    // новая пачка с того же места длиннее прежней: в ней и строки остановки, и строки нового старта
    expect(again.lines.length).toBeGreaterThan(hung.lines.length);
    await caughtUp(second, ch.rows);
    expect([...ch.rows.values()].sort()).toEqual(onDisk(second).sort());
  });

  // чьё: замер на проде, 22 дек. 2026 — 117 тысяч вызовов в сутки по три строки: пока шёл запрос одного файла, дописывался другой, и такт не ждали
  it("такт — один вызов на все файлы, разговор первым; дописанное, пока он шёл, ждёт следующего такта", async () => {
    const st = await start();
    const ch = history(), dir = join(st.home, "journal"), day = new Date(st.clock.now()).toISOString().slice(0, 10);
    const proxy = join(dir, `proxy-${day}.jsonl`);
    let seq = 0;
    const record = () => st.kernel.talk.append({ talk: "t", seq: ++seq, at: st.clock.now(), session: "site@laptop", kind: "end", stop: "done" });
    record();
    writeFileSync(proxy, `${JSON.stringify({ t: 1, msg: "call" })}\n`);
    st.services.handlers["log.write"] = (f) => (record(), ch.take(f));
    for (let n = 1; n <= 3; n++) {
      appendFileSync(proxy, `${JSON.stringify({ t: n, msg: "call" })}\n`);
      await tickShip(st, SHIP_MS);
      // такт кончается взведением следующего
      await until(() => st.clock.pending().includes(SHIP_MS), "такт отправки прошёл");
      expect(writes(st)).toHaveLength(n);
      expect(partsOf(writes(st).at(-1)!).map((p) => p.file.split("-")[0])).toEqual(n === 1 ? ["talk", "host", "proxy"] : ["talk", "proxy"]);
    }
  });

  // дизайн: пачка — целые строки файла не больше предела; пока есть что слать, пачки идут подряд, место — в записи модуля
  it("журнал длиннее пачки уходит несколькими пачками подряд, каждая — целыми строками; дописанное уходит следующим тактом", async () => {
    const st = await stand({ modules: [machine({ batch: 600 })] });
    stands.push(st);
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    for (let i = 0; i < 12; i++) st.kernel.log.info("probe", { why: `строка ${i} ${"x".repeat(80)}` });
    await tickShip(st, SHIP_MS);
    await caughtUp(st, ch.rows);
    const sent = writes(st).flatMap(partsOf);
    expect(sent.length).toBeGreaterThan(2);
    for (const p of sent) for (const text of p.lines) expect(() => JSON.parse(text)).not.toThrow();
    // пачки встык: следующая начинается там, где кончилась прежняя
    for (let i = 1; i < sent.length; i++) expect(sent[i]!.pos).toBe(sent[i - 1]!.pos + Buffer.byteLength(sent[i - 1]!.lines.join("\n") + "\n"));
    // предел — на пачку целиком: два файла вместе его не перешагивают, остаток уходит тем же тактом
    const dir = join(st.home, "journal"), row = (i: number) => `${JSON.stringify({ t: i, msg: "call", why: "x".repeat(150) })}\n`;
    for (const part of ["keeper", "proxy"]) writeFileSync(join(dir, `${part}-2026-10-30.jsonl`), [1, 2].map(row).join(""));
    await tickShip(st, SHIP_MS);
    await caughtUp(st, ch.rows);
    for (const f of writes(st)) expect(partsOf(f).reduce((n, p) => n + Buffer.byteLength(p.lines.join("\n") + "\n"), 0)).toBeLessThanOrEqual(600);
    await until(() => st.clock.pending().includes(SHIP_MS), "проход отправки закончен");
    const before = writes(st).length;
    st.clock.advance(SHIP_MS);
    // такт кончается взведением следующего: пачка, будь она, ушла бы раньше
    await until(() => st.clock.pending().includes(SHIP_MS), "такт отправки прошёл");
    expect(writes(st)).toHaveLength(before);
    st.kernel.log.info("probe", { why: "дописано" });
    await tickShip(st, SHIP_MS);
    await caughtUp(st, ch.rows);
    expect([...ch.rows.values()].sort()).toEqual(onDisk(st).sort());
  });

  // чьё: тикет «качество по модулям» hosta-machine-2 — место отправки не уходит в середину строки, несданная запись не считается доставленной
  it("запись разговора длиной в три пачки: в истории её нет, запись за ней пришла целой, несданная осталась на машине", async () => {
    const st = await stand({ modules: [machine({ batch: 600 })] });
    stands.push(st);
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    // записи давнего дня: принятые, они были бы убраны
    const base = { talk: "t1", at: Date.UTC(2000, 0, 1), session: "site@laptop" }, file = "talk-2000-01-01.jsonl";
    const long = { ...base, kind: "tool", seq: 1, id: "x", text: "x".repeat(1500) } as TalkRecord, after = { ...base, kind: "end", seq: 2, stop: "done" } as TalkRecord;
    for (const r of [long, after]) st.kernel.talk.append(r);
    await tickShip(st, SHIP_MS);
    const ofFile = () => [...ch.rows].filter(([key]) => key.startsWith(`${file}|`)).map(([, text]) => JSON.parse(text));
    await until(() => ofFile().length > 0, "запись за длинной дошла до истории");
    // проход кончился уборкой: следующий такт взведён
    await until(() => st.clock.pending().includes(SHIP_MS), "проход отправки закончен");
    expect(ofFile()).toEqual([after]);
    expect(st.journal().filter((l) => l.msg === "log_ship")).toMatchObject([{ level: "error", word: "line_too_long" }]);
    expect(st.talk()).toEqual([long]);
  });

  // чьё: слово code-chief, 23 дек. 2026 — «ни одна запись, не дошедшая до истории, не должна пропасть»: прежняя сборка вела разговоры файлами дня
  it("хвост разговоров прежней сборки уходит вместе с вложением записи, и вложение с диска убрано", async () => {
    const st = await start(), ch = history(), journal = join(st.home, "journal");
    const stored: string[] = [], store = createServer((q, r) => void q.resume().on("end", () => (stored.push(q.url!), r.end("{}"))));
    await new Promise<void>((done) => store.listen(0, "127.0.0.1", done));
    const url = `http://127.0.0.1:${(store.address() as AddressInfo).port}/`;
    st.services.handlers["log.write"] = ch.take;
    st.services.handlers["files.put"] = (f) => ({ upload: Object.fromEntries((f.files as Array<{ hash: string }>).map((x) => [x.hash, url + x.hash])) });
    const pic = st.kernel.talk.blob(Buffer.from("картинка")), blob = join(journal, TALK_BLOBS, pic.hash);
    const old = { talk: "t1", seq: 7, at: Date.UTC(2026, 11, 23), session: "site@laptop", kind: "tool", id: "x", text: "", pics: [{ name: "image.png", ...pic }], src: { start: 1, seq: 4, i: 0 } };
    appendFileSync(join(journal, "talk-2026-12-23.jsonl"), `${JSON.stringify(old)}\n`);
    await tickShip(st, SHIP_MS);
    await until(() => ch.rows.has("talk-2026-12-23.jsonl|t1|7"), "запись прежней сборки в истории");
    store.close();
    expect([stored, existsSync(blob)]).toEqual([[`/${pic.hash}`], false]);
  });

  // чьё: совет prod78 (Neon), 24 дек. 2026 — одна битая строка с вложением останавливала отправку истории с машины навсегда
  it("недописанная строка со словом о вложении — в журнале и в хвосте разговоров: отправку не держит, следующие строки в истории", async () => {
    const st = await start(), journal = join(st.home, "journal"), lines: string[] = [];
    st.services.handlers["log.write"] = (f) => (lines.push(...partsOf(f).flatMap((p) => p.lines)), {});
    for (const f of ["keeper-2026-12-23.jsonl", "talk-2026-12-23.jsonl"]) appendFileSync(join(journal, f), `{"kind":"tool","more":{"ha\n${JSON.stringify({ talk: "t1", seq: 8, msg: `за битой в ${f}` })}\n`);
    await tickShip(st, SHIP_MS);
    await until(() => ["keeper", "talk"].every((f) => lines.some((l) => l.includes(`за битой в ${f}`))), "строки за битой в истории");
  });

  // чьё: совет prod78 (Neon, Opus), 24 дек. 2026 — вкладка «Журнал» 10 с вместо 0,2: читались файлы разговоров прежней сборки, сотни мегабайт
  it("журнал машины берёт строки Host и Keeper, а файла разговоров прежней сборки не касается", async () => {
    const st = await start(), journal = join(st.home, "journal"), line = (msg: string) => `${JSON.stringify({ t: Date.UTC(2026, 11, 23), level: "info", part: "keeper", msg })}\n`;
    writeFileSync(join(journal, "keeper-2026-12-23.jsonl"), line("своя"));
    writeFileSync(join(journal, "talk-2026-12-23.jsonl"), line("чужая"));
    const { lines } = (await st.request("machine.journal", { to: "@laptop", limit: 1000 })).result as { lines: LogLine[] };
    expect(lines.map((l) => l.msg).filter((m) => m === "своя" || m === "чужая")).toEqual(["своя"]);
  });

  // чьё: совет prod78 (Neon), 24 дек. 2026 — длинные записи остаются на машине и занимали всё, что уборка смотрит за вызов
  it("пятьсот записей длиннее пачки лежат первыми: принятая запись за ними с машины убрана", async () => {
    const st = await start(), log = st.kernel.talk, base = { talk: "t1", at: Date.UTC(2000, 0, 1), session: "site@laptop", kind: "end", stop: "done" };
    for (let seq = 1; seq <= 501; seq++) log.append({ ...base, seq } as TalkRecord);
    const all = [...log.unsent()].map((r) => r.n);
    log.sent(all.at(-1)!, all.slice(0, 500));
    log.drop("9999");
    expect(st.talk().map((r) => r.seq)).toEqual(Array.from({ length: 500 }, (_, i) => i + 1));
  });

  // чьё: тикет hosta-machine-1 — «конец хода — досылка сразу» шлёт разговор, а не журнал, накопленный перед ним
  it("недосланы пачки журнала Host и запись конца хода: первой в историю приходит запись разговора", async () => {
    const st = await stand({ modules: [machine({ batch: 4000 })] });
    stands.push(st);
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    // журнала — на три пачки с лишним; такт отправки ещё не шёл
    for (let i = 0; i < 40; i++) st.kernel.log.info("probe", { why: `строка ${i} ${"x".repeat(300)}` });
    await st.open("site", { model: "claude-fable-5-2" });
    await st.turn("site@laptop");
    await caughtUp(st, ch.rows);
    const sent = writes(st).flatMap(partsOf);
    const ended = sent.findIndex((p) => p.lines.some((text) => (JSON.parse(text) as { kind?: string }).kind === "end"));
    const journal = sent.findIndex((p) => !TALK_FILE.test(p.file));
    expect(sent.filter((p) => !TALK_FILE.test(p.file)).length).toBeGreaterThan(3);
    expect(ended).toBe(0);
    expect(journal).toBeGreaterThan(ended);
  });

  // чьё: тикет pmx6r0757-w1428, замер 24 дек. 2026 — каждый четвёртый первый вызов сессии идёт раньше шести секунд после слова человека, а такт отправки — пять
  it("слово человека — в истории сразу, посреди хода и без такта отправки", async () => {
    const st = await start({ modules: [machine(), chat()] }), ch = history();
    st.services.handlers["log.write"] = ch.take;
    await st.open("site", { model: "claude-fable-5-2" });
    await tickShip(st, SHIP_MS);
    await until(() => st.clock.pending().includes(SHIP_MS), "проход отправки закончен");
    const said = (text: string) => [...ch.rows.values()].some((l) => l.includes(text));
    expect((await st.request("message", { to: "site@laptop", text: "слово человека" }, "pult~yuri@example.com")).ok).toBe(true);
    await st.settle("site@laptop");
    st.proc("site@laptop").play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    st.proc("site@laptop").send({ ...st.proc("site@laptop").take(), type: "assistant", uuid: "a1", message: { id: "msg_1", model: "claude-fable-5-2", content: [{ type: "text", text: "берусь" }] } });
    await until(() => said("слово человека"), "слово человека в истории без такта");
  });

  // чьё: тикет hosta-machine-9 — свой сбой назван своей строкой журнала. Файл, которого нет к чтению, — ссылка в никуда: в списке папки она есть
  it.skipIf(process.platform === "win32")("файл журнала исчез между списком и чтением: строка журнала называет файл и свою причину, а не отказ истории", async () => {
    const st = await start();
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    const dir = join(st.home, "journal");
    const gone = "keeper-2000-01-01.jsonl";
    symlinkSync(join(dir, "нет-такого"), join(dir, gone));
    writeFileSync(join(dir, "proxy-2026-10-30.jsonl"), `${JSON.stringify({ t: 1, msg: "call" })}\n`);
    await tickShip(st, SHIP_MS);
    const said = (): LogLine[] =>
      readdirSync(dir).filter((f) => f.startsWith("host-")).flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as LogLine))
        .filter((l) => l.msg === "log_ship");
    await until(() => said().length > 0, "строка журнала о сбое отправки");
    expect(said()).toMatchObject([{ level: "warn", word: "unread" }]);
    expect(said()[0]!.why).toContain(gone);
    expect(said()[0]!.why).toContain("ENOENT");
    expect(said()[0]!.why).not.toContain("не приняла");
    // негодный файл держит только себя: стоящие за ним по порядку тоже ушли
    expect(existsSync(join(dir, gone))).toBe(false);
    expect([...ch.rows.keys()].map((k) => k.split("-")[0])).toEqual(expect.arrayContaining(["host", "proxy"]));
  });
});
