// Матрица смены харнеса, одно направление: node tools/fleet/live-matrix.mjs <флот> <устройство> <машина> <на какой харнес> <ключ/модель>
// Прежний харнес — SB2_HARNESS, его ключ и модель — SB2_KEY и SB2_MODEL, как у «движка»; направления — строками списка «смена: A → B».
// Ячейка — случай смены: что из разговора есть у новой модели и что осталось цело. Ячейка читает готовое состояние, а не ждёт чуда: чего нет сразу
// после хода новой модели, того нет. Идёт частями (SB2_PART): talk — один разговор со всеми случаями подряд, wait — смена, которая ждёт, past —
// прошлое, которого у новой модели нет: на настоящих моделях вся матрица в бюджет одной проверки не входит.
import zlib from "node:zlib";
import { transcript } from "@sb/protocol";
import { check, Failed, HARNESS, Strayed } from "./harness.mjs";
import { mark as latin, said, say, tool, turn as script } from "./turn.mjs";

const from = process.env.SB2_HARNESS ?? "claude", [to, seat] = process.argv.slice(5);
// уровень снимает тот, кто меняет модель, как страница: у новой сессии он записан, и чужого машина не принимает
const A = HARNESS[from], next = { key: seat.slice(0, seat.indexOf("/")), model: seat.slice(seat.indexOf("/") + 1), effort: null };

/** Число для картинки по метке проверки: четыре цифры из 0, 1, 4 и 7, соседние разные. Знаки 3×5 у них расходятся на четыре точки и больше; у «2» и «3» —
 *  на две, и GPT прочла 3155 как 2155 (дев-флот 23 дек. 2026). */
function readable(tag) {
  let v = parseInt(tag, 16), n = "147"[v % 3];
  while (n.length < 4) n += "0147".replace(n.at(-1), "")[(v = Math.floor(v / 3)) % 3];
  return n;
}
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
  /** Просьба назвать слово. Двойник берёт строку контекста, где стоит начало слова; настоящую модель спрашивают прямо и теми же словами, какими ей
   *  слово сказали: на «поставь строку, в которой есть…» и «назови слова на fact-, как они были сказаны» она отвечала «нет», а слово знала
   *  (дев-флот 22 и 23 дек., 5 раз). */
  const RECALL = (name) => (t.lacks("mind") ? script(say(`помню: {в контексте fact-${name}}`)) : "Без инструментов: какие кодовые слова у этого разговора? Назови все. Не знаешь ни одного — ответь «не знаю».");
  /** Что команда записала в файл. PowerShell на Windows пишет его в UTF-16: слово стоит в нём через нули. */
  const written = async (s, name) => (await s.file(name)).replaceAll("\0", "");
  /** Идёт ли часть проверки; часть не названа — идут все. */
  const part = (name) => (process.env.SB2_PART ?? name) === name;

  const open = async (name, more) => {
    const s = await t.session({ name: `sw-${name}`, ...more });
    await s.turn(TELL(fact(name)));
    return s;
  };
  const isMove = (r) => r.kind === "mark" && r.what === "open" && r.way === "history";
  const opened = async (s) => (await s.records()).filter(isMove);
  /** Строки журнала машины о сессии. */
  const journal = async (s) => (await t.journal({ session: s.callsign, limit: 1000 })).sort((a, b) => a.t - b.t);
  /** Отметка n-й смены. Новый процесс не встал — Host вернул прежний и сказал причину: ждать больше нечего. Причина — в журнале, и читается он, только
   *  когда отметки нет, а сессия свободна и смены не ждёт: чтение журнала на каждом опросе задерживало его, когда смена уже встала (23 дек. 2026). */
  const moved = (s, n = 1) => t.wait(`смена встала у ${s.callsign}`, async () => {
    const mark = (await opened(s))[n - 1];
    const row = await s.row();
    if (mark || row?.next || row?.state !== "idle") return mark;
    const no = (await journal(s)).findLast((l) => l.msg === "undone");
    if (no) throw new Failed(`смена отменена: ${no.why}`);
  });
  /** Смена у свободной сессии: отметка перехода в том же разговоре, сессия свободна. */
  const move = async (s, doc = next) => {
    const had = (await opened(s)).length;
    await t.must("session.update", { to: s.callsign, patch: doc });
    const mark = await moved(s, had + 1);
    await s.idle();
    return mark;
  };
  /** Суть перед сменой написала прежняя модель: на просьбу ответила она, и до отметки перехода. Слово факта доходит и дословной записью — кто писал
   *  суть, видно только здесь (дев-флот 22 дек.: просьба доставалась новой модели, а ячейки были зелёными). */
  const gisted = async (s) => {
    const all = await s.records(), i = all.findLastIndex((r) => r.kind === "in" && r.tag?.kind === "gist"), next = all.slice(i + 1);
    const out = next.find((r) => r.kind === "out"), mark = next.find((r) => r.kind === "mark" && r.what === "open");
    if (i < 0) throw new Failed("прежнюю модель о сути не просили");
    if (!mark || !out || out.seq > mark.seq || out.harness !== mark.was) throw new Failed(`суть написала не прежняя модель: ответил ${out?.harness ?? "никто"} · отметка ${short(mark)}`);
  };
  /** Где потерялось слово, которого модель не назвала; дошло до неё — undefined. Прошлое складывает тот же код, что у Host: суть, последний ход и всё
   *  после них. Отдал ли его Host, говорит строка attach его журнала — с сообщением, которое ещё стоит в разговоре. Вернувшаяся модель сказанное
   *  при ней помнит сама, когда её процесс поднят на прежней памяти. source — записи разговора, с которого снята копия. */
  const lost = async (s, word, source = []) => {
    const all = await s.records(), at = all.findLastIndex(isMove), { harness } = all[at], lines = await journal(s);
    const past = [...source, ...all.slice(0, at)], own = past.findLastIndex((r) => r.kind === "out" && r.harness === harness);
    const kept = own >= 0 && lines.findLast((l) => l.msg === "launch")?.start === "resume" ? past.findIndex((r, i) => i > own && isMove(r)) : 0;
    if (said(JSON.stringify(past.slice(0, kept)), word)) return undefined;
    if (!said(transcript(past.slice(kept)).text, word)) return "в прошлом, которое собрано для модели, слова нет";
    const ins = new Set(all.slice(at).filter((r) => r.kind === "in").map((r) => r.id));
    if (!lines.some((l) => l.msg === "attach" && l.name === "history" && ins.has(l.message))) return "прошлое собрано, но модели не отдано";
  };
  /** Слово названо. Не названо: не дошло — потеря памяти, дошло — поступок модели. */
  const named = async (got, s, word, source) => {
    if (got.has(word)) return;
    const why = await lost(s, word, source);
    throw why ? new Failed(`потеря памяти: «${word}» — ${why} · ${got.quote}`) : new Strayed(`«${word}» до модели дошло, а она его не назвала · ${got.quote}`);
  };
  /** Ход новой модели после смены: ответила она, кончила обычно; word — чего ждать в ответе. */
  const recall = async (s, name, { word = fact(name), ask = RECALL(name), source } = {}) => {
    const got = await s.turn(ask), out = got.records.findLast((r) => r.kind === "out");
    if (out?.harness !== to) throw new Failed(`ответил ${out?.harness ?? "никто"}, а не ${to}`);
    await named(got, s, word, source);
    return out;
  };

  if (part("talk")) {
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

    await t.step("размер", async () => {
      const used = (await t.must("session.call", { to: s.callsign, method: "contextUsage" })).used, size = (await s.row()).cache?.size;
      if (!size || size > used * 1.5) throw new Failed(`разговор назван ${size ?? "никак"}, а занято ${used} токенов`);
      return `назван ${size}, занято ${used}`;
    });

    await t.step("помнит факт", async () => {
      const mark = await move(s);
      if (mark.talk !== talk || mark.was !== from || mark.harness !== to) throw new Failed(`отметка: ${short(mark)}`);
      await gisted(s);
      const out = await recall(s, "main");
      // разговор флота один, места записей подряд, вложение записью не становится
      const all = await s.records();
      if (all.some((r, i) => r.seq !== i + 1 || r.talk !== talk)) throw new Failed("места записей разговора не подряд или разговор не один");
      // просьба о сути — запись машины со своим тегом
      if (all.filter((r) => r.kind === "in" && r.tag?.kind !== "gist").length !== 5) throw new Failed("вложенная история стала записью входящего");
      return `${from} → ${to} · отметка на месте ${mark.seq}, ответ — ${out.seq}`;
    });

    await t.step("не делает дважды", async () => {
      const times = (await written(s, "log.txt")).split("once").length - 1;
      if (times !== 1) throw new Failed(`команда, исполненная до смены, исполнена раз: ${times}`);
      return "команда исполнена один раз";
    });

    await t.step("с файлом", async () => {
      // путь, по которому файл лежит в папке сессии: без него новой модели остаётся искать по диску
      if (!(await s.file(`uploads/${file}`))) throw new Error(`файла uploads/${file} в папке сессии нет`);
      await recall(s, "", { word: `uploads/${file}`, ask: t.lacks("mind") ? script(say(`{в контексте uploads/${file.slice(0, 4)}}`)) : "Без инструментов: какой файл приложен к этому разговору? Ответь его путём, как он назван." });
      return `файл назван путём uploads/${file}`;
    });

    await t.step("возврат", async () => {
      const word = fact("back");
      await s.turn(`Второе кодовое слово этого разговора — ${word}. Запомни и его и ответь: принято.`);
      const mark = await move(s, home);
      if (mark.was !== to || mark.harness !== from) throw new Failed(`отметка возврата: ${short(mark)}`);
      let got;
      for (const name of ["main", "back"]) {
        // настоящая модель называет оба слова одним ответом: повтор того же вопроса Haiku читает как сомнение и убирает слово, сказанное без неё
        // (опыт 22 дек.: сразу 45 из 45, повторно 25 из 45), а правилам из той же части следует — 28 из 28
        if (!got || t.lacks("mind")) got = await s.turn(RECALL(name));
        await named(got, s, fact(name));
      }
      return "прежняя модель называет и своё, и сказанное без неё";
    });

    await t.step("возврат: открытое до ухода", async () => {
      // итог последнего вызова до ухода есть только в памяти самой модели; настоящую об этом спрашивает картинка — двойник их не видит
      if (!t.lacks("mind")) {
        const n = readable(t.tag), image = `eyes-${t.tag}.png`, x = await open("eyes");
        await x.turn("На приложенной картинке число. Открой её и запомни число: спрошу позже. Сейчас ответь одним словом: готово.", { files: [await t.put(image, digits(n))] });
        for (const doc of [next, home]) {
          await move(x, doc);
          await x.turn("Ответь: на месте.");
        }
        const got = await x.turn("Без инструментов: какое число было на картинке? Не знаешь — ответь «не знаю».");
        if (!got.has(n)) {
          // не помнит или не прочла: спрашивается та же картинка заново
          const again = await x.turn(`Открой картинку uploads/${image}. Какое на ней число? Ответь одним числом.`);
          if (!again.has(n)) throw new Strayed(`числа ${n} на картинке модель не читает · помнит — ${got.quote} · читает — ${again.quote}`);
          throw new Failed(`числа с картинки прежняя модель не помнит, а прочесть может · ${got.quote}`);
        }
        return "число с картинки названо без нового чтения";
      }
      const got = await s.turn(script(say("итог: {прошлый итог}")));
      if (!got.has("step-14")) throw new Failed(`своего последнего вызова прежняя модель не помнит · ${got.quote}`);
      return "итог своего вызова модель помнит";
    });
  }

  if (part("wait")) {
    /* ===== свой разговор на случай ===== */
    await t.step("из остановки", async () => {
      const x = await open("stop");
      await t.must("session.stop", { to: x.callsign });
      await t.wait("сессия остановлена", async () => (await x.row())?.state === "stopped");
      await t.must("session.update", { to: x.callsign, patch: next });
      await t.must("session.start", { to: x.callsign });
      await moved(x);
      await x.idle();
      await recall(x, "stop");
      return "поднята на новой модели и помнит";
    });

    await t.step("после сжатия", async () => {
      const x = await open("compact"), squeezed = async () => (await x.records()).some((r) => r.kind === "mark" && r.what === "compact");
      const r = await t.call("session.call", { to: x.callsign, method: "compact" });
      if (!r.ok && r.error !== "not_supported") throw new Failed(`сжатие: ${r.error} ${short(r.why ?? "")}`);
      // agy сжимает сам, когда окно полно: у двойника его называет ответ, у настоящей модели такой разговор не набрать
      if (!r.ok && !t.lacks("mind")) return `сжатия по просьбе у ${from} нет: ${short(r.why ?? "")}`;
      if (!r.ok) for (const text of ["занято 900000", "после сводки"]) await x.turn(script(say(text)));
      await t.wait("отметка сжатия", squeezed);
      await x.idle();
      await move(x);
      const got = await x.turn(RECALL("compact"));
      // сводку двойник пишет свою, факта в ней нет: проверяется, что смена после сжатия даёт отвечающую сессию
      if (!t.lacks("mind")) await named(got, x, fact("compact"));
      if (got.records.findLast((r) => r.kind === "out")?.harness !== to) throw new Failed("ответила не новая модель");
      return r.ok ? "сжато по просьбе" : "сжал сам: окно полно";
    });

    await t.step("посреди хода", async () => {
      const x = await open("mid"), h = await x.hold(say(latin(`held-${t.tag}`)));
      const r = await t.must("session.update", { to: x.callsign, patch: next });
      if (!(r.later ?? []).includes("key")) throw new Failed(`смена посреди хода не ждёт его конца: ${short(r)}`);
      const { records } = await h.release();
      if (records.findLast((y) => y.kind === "out")?.harness !== from) throw new Failed("ход довела не прежняя модель");
      await moved(x);
      await x.idle();
      await gisted(x);
      await recall(x, "mid");
      return "ход довела прежняя, следующий — новая";
    });

    await t.step("с фоном", async () => {
      const x = await open("bg"), g = t.gate(t.machine, x.cwd), out = latin(`bg-${t.tag}.txt`);
      // у agy ход не кончается, пока идёт его команда: смену просят, когда команда пошла
      const uuid = await x.send(script(background(`${g.command("done")} > ${out}`), say("запустила")));
      if (A.background) await x.ended(uuid);
      else await t.wait("команда пошла", async () => JSON.stringify((await x.records()).filter((r) => r.kind === "out")).includes(g.id));
      const r = await t.must("session.update", { to: x.callsign, patch: next }), waits = (r.later ?? []).includes("key");
      await g.open();
      if (waits) await t.wait("фоновая команда дошла до конца", async () => (await written(x, out)).includes("done"));
      await moved(x);
      await x.idle();
      await gisted(x);
      await recall(x, "bg");
      // ворота открыты до хода новой модели, команда смотрит на них пять раз в секунду: живая к концу хода своё написала
      if (!(await written(x, out)).includes("done")) throw new Failed("фоновую команду смена оборвала");
      return waits ? "фоновая команда дошла до конца, потом смена" : "смена не ждала, команда дошла до конца сама";
    });
  }

  if (part("past")) {
    await t.step("длинный", async () => {
      const x = await open("long");
      for (let n = 1; n <= 5; n++) await x.turn(`Данные, часть ${n}. Прочти и ответь: принято.\n${Array.from({ length: LONG / 5 / 40 }, (_, i) => `строка ${n}.${i}: груз стоит на складе ${i % 17}`.padEnd(39, ".")).join("\n")}`);
      await move(x);
      await gisted(x);
      await recall(x, "long");
      return `факт из начала разговора в ${LONG / 1000} тысяч знаков назван`;
    });

    await t.step("откат к первому сообщению после смены", async () => {
      const x = await open("rewind");
      await move(x);
      const uuid = await x.send("Ответь: первый.");
      await x.ended(uuid);
      await t.must("session.rewind", { to: x.callsign, upto: uuid });
      await x.idle();
      await recall(x, "rewind");
      return "сказанное до смены цело";
    });

    await t.step("копия", async () => {
      const x = await open("copy");
      const y = await t.session({ name: "sw-kid", cwd: x.cwd, source: { session: x.callsign } });
      await y.turn("Ответь: копия.");
      await move(y);
      await recall(y, "copy", { source: await x.records() });
      return "копия на новой модели помнит разговор источника";
    });

    await t.step("очистка сразу после смены", async () => {
      const x = await open("clear");
      await move(x);
      const r = await t.call("session.rewind", { to: x.callsign });
      if (!r.ok) throw new Failed(`очистка отказана: ${short(r.why ?? r.error)}`);
      await x.idle();
      const got = await x.turn(RECALL("clear"));
      if (got.has(fact("clear"))) throw new Failed(`вложенное прошлое пришло после очистки · ${got.quote}`);
      return "прошлого у модели нет";
    });
  }
});
