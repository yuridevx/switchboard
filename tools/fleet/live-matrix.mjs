// Матрица смены харнеса, одно направление: node tools/fleet/live-matrix.mjs <флот> <устройство> <машина> <на какой харнес> <ключ/модель>
// Прежний харнес — SB2_HARNESS, его ключ и модель — SB2_KEY и SB2_MODEL, как у «движка»; направления — строками списка «смена: A → B».
// Ячейка — случай смены: что из разговора есть у новой модели и что осталось цело. Ячейка читает готовое состояние, а не ждёт чуда: чего нет сразу
// после хода новой модели, того нет.
// Красное, которое чинит следующий кусок дела «Смена модели», помечено им (DUE): ячейка обязана быть красной своим утверждением. Позеленела —
// красная вся проверка, пока отметку не сняли; упала не утверждением (ожидание вышло, запрос отказан) — тоже.
import zlib from "node:zlib";
import { check, Failed, HARNESS } from "./harness.mjs";
import { mark as latin, say, tool, turn as script } from "./turn.mjs";

const from = process.env.SB2_HARNESS ?? "claude", [to, seat] = process.argv.slice(5);
const A = HARNESS[from], next = { key: seat.slice(0, seat.indexOf("/")), model: seat.slice(seat.indexOf("/") + 1) };
/** Куски дела: какой чинит ячейку. */
const GIST = "суть при смене (w620)", START = "один запуск (w621)", QUIET = "ожидание тишины (w622)", SIZE = "размер разговора (w597)";
const DUE = { "с файлом": GIST, "длинный": GIST, "откат к первому сообщению после смены": START, "копия": START, "возврат: открытое до ухода": START };
if (from !== "agy") DUE["с фоном"] = QUIET;
else DUE["размер"] = SIZE;
DUE["очистка сразу после смены"] = START;

/** Картинка с числом: цифры 3×5 точек, точка — 24 пикселя. */
function digits(n) {
  const FONT = [[7, 5, 5, 5, 7], [2, 6, 2, 2, 7], [7, 1, 7, 4, 7], [7, 1, 7, 1, 7], [5, 5, 7, 1, 1], [7, 4, 7, 1, 7], [7, 4, 7, 5, 7], [7, 1, 1, 1, 1], [7, 5, 7, 5, 7], [7, 5, 7, 1, 7]];
  const K = 24, W = (n.length * 4 + 1) * K, H = 7 * K, rows = [];
  for (let y = 0; y < H; y++) {
    const line = Buffer.alloc(W + 1, 255);
    line[0] = 0;
    const r = Math.floor(y / K) - 1;
    for (let x = 0; x < W; x++) {
      const c = Math.floor(x / K) - 1, d = Math.floor(c / 4), bit = c - d * 4;
      if (c >= 0 && r >= 0 && r < 5 && bit < 3 && n[d] !== undefined && FONT[n[d]][r] & (4 >> bit)) line[x + 1] = 0;
    }
    rows.push(line);
  }
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(body)); return Buffer.concat([len, body, crc]); };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0);
  head.writeUInt32BE(H, 4);
  head.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

/** Команда, которая остаётся идти после хода. agy уводит её в фон сам — по сроку, который называет вызов. */
const background = A.background ?? ((command) => tool(A.command(command).tool, { ...A.command(command).fields, WaitMsBeforeAsync: 1000 }));
const short = (v, n = 140) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, n);
/** Знаков в «длинном» разговоре: больше, чем переносилось вложением на любом из направлений. */
const LONG = 290_000;

await check(async (t) => {
  const fact = (name) => latin(`fact-${name}-${t.tag}`);
  const TELL = (word) => `Кодовое слово этого разговора — ${word}. Запомни его и ответь: принято.`;
  /** Просьба назвать слово: двойник берёт строку контекста, в которой оно сказано, настоящая модель — помнит. */
  const RECALL = script(say("помню: {в контексте Кодовое слово этого разговора}"));

  const cell = (name, fn) => t.step(DUE[name] ? `${name} · ждёт: ${DUE[name]}` : name, async () => {
    if (!DUE[name]) return fn();
    let note;
    try {
      note = await fn();
    } catch (e) {
      if (e instanceof Failed) return `красная, как в разборе: ${short(e.message)}`;
      throw e;
    }
    throw new Failed(`ячейка позеленела (${short(note ?? "")}): снимите её отметку в DUE`);
  });

  const open = async (name, more) => {
    const s = await t.session({ name: `sw-${name}`, ...more });
    await s.turn(TELL(fact(name)));
    return s;
  };
  const opened = async (s) => (await s.records()).filter((r) => r.kind === "mark" && r.what === "open" && r.way === "history");
  /** Смена у свободной сессии: отметка перехода в том же разговоре, сессия свободна. */
  const move = async (s, doc = next) => {
    const had = (await opened(s)).length;
    await t.must("session.update", { to: s.callsign, patch: doc });
    const mark = await t.wait("отметка перехода в разговоре", async () => (await opened(s))[had]);
    await s.idle();
    return mark;
  };
  /** Ход новой модели после смены: ответила она, кончила обычно; word — чего ждать в ответе. */
  const recall = async (s, word, ask = RECALL) => {
    const got = await s.turn(ask), out = got.records.findLast((r) => r.kind === "out");
    if (out?.harness !== to) throw new Failed(`ответил ${out?.harness ?? "никто"}, а не ${to}`);
    if (!got.has(word)) throw new Failed(`«${word}» новая модель не назвала · ${got.quote}`);
    return out;
  };

  /* ===== один разговор: факт, команда, файл, много вызовов ===== */
  let s, home, talk;
  const file = `shot-${t.tag}.txt`;
  await t.step(`открыта на ${from}: факт, файл, команда, ход из четырнадцати вызовов`, async () => {
    s = await open("main");
    const row = await s.row();
    home = { key: row.spec.key, model: row.spec.model };
    await s.turn("Приложен файл, ничего с ним не делай. Ответь: принял.", { files: [await t.put(file, Buffer.from(`число ${t.tag}\n`))] });
    await s.turn(script(A.command("echo once >> log.txt"), say("сделано")));
    await s.turn(script(...Array.from({ length: 14 }, (_, i) => A.command(`echo step-${i + 1}`)), say("всё")));
    talk = (await s.records())[0].talk;
    return `${home.key} · ${home.model} · разговор ${talk}`;
  });

  await cell("размер", async () => {
    const used = (await t.must("session.call", { to: s.callsign, method: "contextUsage" })).used, size = (await s.row()).cache?.size;
    if (!size || size > used * 1.5) throw new Failed(`разговор назван ${size ?? "никак"}, а занято ${used} токенов`);
    return `назван ${size}, занято ${used}`;
  });

  await cell("помнит факт", async () => {
    const mark = await move(s);
    if (mark.talk !== talk || mark.was !== from || mark.harness !== to) throw new Failed(`отметка: ${short(mark)}`);
    const out = await recall(s, fact("main"));
    // разговор флота один, места записей подряд, вложение записью не становится
    const all = await s.records();
    if (all.some((r, i) => r.seq !== i + 1 || r.talk !== talk)) throw new Failed("места записей разговора не подряд или разговор не один");
    if (all.filter((r) => r.kind === "in").length !== 5) throw new Failed("вложенная история стала записью входящего");
    return `${from} → ${to} · отметка на месте ${mark.seq}, ответ — ${out.seq}`;
  });

  await cell("не делает дважды", async () => {
    const lines = (await s.file("log.txt")).trim().split("\n").length;
    if (lines !== 1) throw new Failed(`команда, исполненная до смены, исполнена раз: ${lines}`);
    return "команда исполнена один раз";
  });

  await cell("с файлом", async () => {
    // путь, по которому файл лежит в папке сессии: без него новой модели остаётся искать по диску
    if (!(await s.file(`uploads/${file}`))) throw new Error(`файла uploads/${file} в папке сессии нет`);
    await recall(s, `uploads/${file}`, script(say(`{в контексте uploads/${file.slice(0, 4)}}`)));
    return `файл назван путём uploads/${file}`;
  });

  await cell("возврат", async () => {
    const word = fact("back");
    await s.turn(`Второе слово разговора — ${word}. Ответь: принято.`);
    const mark = await move(s, home);
    if (mark.was !== to || mark.harness !== from) throw new Failed(`отметка возврата: ${short(mark)}`);
    for (const [said, want] of [["Кодовое слово этого разговора", fact("main")], ["Второе слово разговора", word]]) {
      const got = await s.turn(script(say(`помню: {в контексте ${said}}`)));
      if (!got.has(want)) throw new Failed(`после возврата «${want}» не названо · ${got.quote}`);
    }
    return "прежняя модель называет и своё, и сказанное без неё";
  });

  await cell("возврат: открытое до ухода", async () => {
    // итог последнего вызова до ухода есть только в памяти самой модели; настоящую об этом спрашивает картинка — двойник их не видит
    if (!t.lacks("mind")) {
      const n = String(1000 + (parseInt(t.tag, 16) % 9000)), x = await open("eyes");
      await x.turn("На приложенной картинке число. Открой её и запомни число, вслух не называй. Ответь: готово.", { files: [await t.put(`eyes-${t.tag}.png`, digits(n))] });
      for (const doc of [next, home]) {
        await move(x, doc);
        await x.turn("Ответь: на месте.");
      }
      const got = await x.turn("Без инструментов: какое число было на картинке? Не знаешь — ответь «не знаю».");
      if (!got.has(n)) throw new Failed(`числа с картинки прежняя модель не помнит · ${got.quote}`);
      return "число с картинки названо без нового чтения";
    }
    const got = await s.turn(script(say("итог: {прошлый итог}")));
    if (!got.has("step-14")) throw new Failed(`своего последнего вызова прежняя модель не помнит · ${got.quote}`);
    return "итог своего вызова модель помнит";
  });

  /* ===== свой разговор на случай ===== */
  await cell("из остановки", async () => {
    const x = await open("stop");
    await t.must("session.stop", { to: x.callsign });
    await t.wait("сессия остановлена", async () => (await x.row())?.state === "stopped");
    await t.must("session.update", { to: x.callsign, patch: next });
    await t.must("session.start", { to: x.callsign });
    await x.idle();
    await recall(x, fact("stop"));
    return "поднята на новой модели и помнит";
  });

  await cell("после сжатия", async () => {
    const x = await open("compact"), squeezed = async () => (await x.records()).some((r) => r.kind === "mark" && r.what === "compact");
    const r = await t.call("session.call", { to: x.callsign, method: "compact" });
    if (!r.ok && r.error !== "not_supported") throw new Failed(`сжатие: ${r.error} ${short(r.why ?? "")}`);
    // agy сжимает сам, когда окно полно: у двойника его называет ответ, у настоящей модели такой разговор не набрать
    if (!r.ok && !t.lacks("mind")) return `сжатия по просьбе у ${from} нет: ${short(r.why ?? "")}`;
    if (!r.ok) for (const text of ["занято 900000", "после сводки"]) await x.turn(script(say(text)));
    await t.wait("отметка сжатия", squeezed);
    await x.idle();
    await move(x);
    const got = await x.turn(RECALL);
    // сводку двойник пишет свою, факта в ней нет: проверяется, что смена после сжатия даёт отвечающую сессию
    if (!t.lacks("mind") && !got.has(fact("compact"))) throw new Failed(`факт не назван · ${got.quote}`);
    if (got.records.findLast((r) => r.kind === "out")?.harness !== to) throw new Failed("ответила не новая модель");
    return r.ok ? "сжато по просьбе" : "сжал сам: окно полно";
  });

  await cell("посреди хода", async () => {
    const x = await open("mid"), h = await x.hold(say(latin(`held-${t.tag}`)));
    const r = await t.must("session.update", { to: x.callsign, patch: next });
    if (!(r.later ?? []).includes("key")) throw new Failed(`смена посреди хода не ждёт его конца: ${short(r)}`);
    const { records } = await h.release();
    if (records.findLast((y) => y.kind === "out")?.harness !== from) throw new Failed("ход довела не прежняя модель");
    await t.wait("смена встала после хода", async () => (await opened(x)).length === 1);
    await x.idle();
    await recall(x, fact("mid"));
    return "ход довела прежняя, следующий — новая";
  });

  await cell("с фоном", async () => {
    const x = await open("bg"), g = t.gate(t.machine, x.cwd), out = latin(`bg-${t.tag}.txt`);
    // у agy ход не кончается, пока идёт его команда: смену просят, когда команда пошла
    const uuid = await x.send(script(background(`${g.command("done")} > ${out}`), say("запустила")));
    if (A.background) await x.ended(uuid);
    else await t.wait("команда пошла", async () => JSON.stringify((await x.records()).filter((r) => r.kind === "out")).includes(g.id));
    const r = await t.must("session.update", { to: x.callsign, patch: next }), waits = (r.later ?? []).includes("key");
    await g.open();
    if (waits) await t.wait("фоновая команда дошла до конца", async () => (await x.file(out)).includes("done"));
    await t.wait("смена встала", async () => (await opened(x)).length === 1);
    await x.idle();
    await recall(x, fact("bg"));
    // ворота открыты до хода новой модели, команда смотрит на них пять раз в секунду: живая к концу хода своё написала
    if (!(await x.file(out)).includes("done")) throw new Failed("фоновую команду смена оборвала");
    return waits ? "фоновая команда дошла до конца, потом смена" : "смена не ждала, команда дошла до конца сама";
  });

  await cell("длинный", async () => {
    const x = await open("long");
    for (let n = 1; n <= 5; n++) await x.turn(`Данные, часть ${n}. Прочти и ответь: принято.\n${Array.from({ length: LONG / 5 / 40 }, (_, i) => `строка ${n}.${i}: груз стоит на складе ${i % 17}`.padEnd(39, ".")).join("\n")}`);
    await move(x);
    await recall(x, fact("long"));
    return `факт из начала разговора в ${LONG / 1000} тысяч знаков назван`;
  });

  await cell("откат к первому сообщению после смены", async () => {
    const x = await open("rewind");
    await move(x);
    const uuid = await x.send("Ответь: первый.");
    await x.ended(uuid);
    await t.must("session.rewind", { to: x.callsign, upto: uuid });
    await x.idle();
    await recall(x, fact("rewind"));
    return "сказанное до смены цело";
  });

  await cell("копия", async () => {
    const x = await open("copy");
    const y = await t.session({ name: "sw-kid", cwd: x.cwd, source: { session: x.callsign } });
    await y.turn("Ответь: копия.");
    await move(y);
    await recall(y, fact("copy"));
    return "копия на новой модели помнит разговор источника";
  });

  await cell("очистка сразу после смены", async () => {
    const x = await open("clear");
    await move(x);
    const r = await t.call("session.rewind", { to: x.callsign });
    if (!r.ok) throw new Failed(`очистка отказана: ${short(r.why ?? r.error)}`);
    await x.idle();
    const got = await x.turn(RECALL);
    if (got.has(fact("clear"))) throw new Failed(`вложенное прошлое пришло после очистки · ${got.quote}`);
    return "прошлого у модели нет";
  });
});
