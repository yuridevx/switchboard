// Живая проверка отката разговора: node tools/fleet/live-rewind.ts [флот] [устройство] [машина]
// Одна сессия на ключе флота: три хода правят файл; откат «разговор и файлы» дважды подряд, затем «только разговор», показ, очистка;
// пара: ведущая читает историю ведомого, сжимает и откатывает его инструментами и получает вести; снятие пары.
// Части (SB2_PART): rewind — откат и очистка одной сессии; pair — ведущая и ведомый.
import type { InRecord, TalkRecord } from "@sb/protocol";
import { check, Failed } from "./harness.mjs";
import { said, say, tool, turn as script } from "./turn.mjs";

await check(async (t: any) => {
  const stepRewind = t.only("rewind"), stepPair = t.only("pair");
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  /** Записи разговора сессии: скрытые отметками отката и очистки уже не отдаются. */
  const records = async (s: any): Promise<TalkRecord[]> => s.records();
  /** Сообщения человека в разговоре: входящие от человека или его устройства, без входящих от флота и команд Host харнесу. */
  const humans = async (s: any) => (await records(s)).filter((r): r is InRecord => r.kind === "in" && !r.tag && !!r.from?.includes("~"));
  /** Виды записей разговора — для «видел» в красной строке. */
  const kinds = (rs: TalkRecord[]) => "записи разговора: " + (rs.map((r) => (r.kind === "mark" ? `mark ${r.what}` : r.kind)).join(", ") || "нет");
  /** Разговор очищен: отметка очистки видна, ответов модели нет — очистка скрыла всё до себя. Очистка идёт вводом сессии — ответ на запрос приходит раньше неё. */
  const cleared = (s: any) => {
    let rs: TalkRecord[] = [];
    return t.wait(`разговор ${s.callsign} очищен`, async () => {
      rs = await records(s);
      return rs.some((r) => r.kind === "mark" && r.what === "clear") && !rs.some((r) => r.kind === "out");
    }, () => kinds(rs));
  };

  /* Откат и очистка одной сессии */
  let s: any, u1 = "", u2 = "", u3 = "";
  /** Ход с записью файла; ответ — номер своего сообщения: к нему потом идёт откат. */
  const write = async (content: string, word: string): Promise<string> => {
    const u = await s.send(script(tool("Write", { file_path: `${s.cwd}/note.txt`, content }), say("записано: " + word)));
    await s.ended(u);
    return u;
  };

  await stepRewind("сессия на ключе флота: три хода правят один файл", async () => {
    s = await t.session({ name: "rw" });
    u1 = await write("один\n", "одна строка");
    u2 = await write("один\nдва\n", "две строки");
    u3 = await write("один\nдва\nтри\n", "три строки");
    let text = "";
    await t.wait("файл после трёх ходов на диске машины", async () => /три/.test((text = await s.file("note.txt"))), () => "файл: " + JSON.stringify(text));
    return `людских сообщений ${(await humans(s)).length}, файл: ${flat(text)}`;
  });

  await stepRewind("показ: записи и файлы до отката, ничего не тронуто", async () => {
    const before = (await records(s)).length;
    const r = await t.must("session.rewind", { to: s.callsign, upto: u3, files: true, dry: true });
    if (r.nofiles) throw new Failed("снимка файлов нет: " + r.nofiles);
    if (!r.gone || !r.files?.length || r.text === undefined) throw new Failed("показ: " + JSON.stringify(r));
    if ((await records(s)).length !== before || !/три/.test(await s.file("note.txt"))) throw new Failed("показ тронул разговор или файл");
    return `уйдёт ходов ${r.gone}, файлов ${r.files.length}, текст «${r.text.slice(0, 30)}…»`;
  });

  // откат отвечает после дела: файлы возвращены, сессия поднята на обрезанном разговоре, в разговоре — отметка «открыт до записи перед сообщением»
  await stepRewind("откат «разговор и файлы» к третьему сообщению: файл вернулся, лента обрезана, сессия та же", async () => {
    const before = (await humans(s)).length;
    const r = await t.must("session.rewind", { to: s.callsign, upto: u3, files: true });
    const text = await s.file("note.txt");
    if (/три/.test(text) || !/два/.test(text)) throw new Failed("файл не вернулся: " + JSON.stringify(text));
    const after = await humans(s);
    if (after.length !== before - 1 || after.some((e) => e.id === u3)) throw new Failed(`в разговоре людских сообщений ${after.length}, было ${before}`);
    const rs = await records(s);
    const mark = rs.find((x) => x.kind === "mark" && x.what === "open" && x.way === "own" && typeof x.upto === "number" && /Откат к/.test(x.text ?? ""));
    if (!mark) throw new Failed(`отметки отката в разговоре нет; ${kinds(rs)}`);
    await t.wait("сессия с тем же позывным свободна", async () => (await s.row())?.state === "idle");
    return `ушло ${r.gone}, файл: ${flat(text)}, людских сообщений ${before} → ${after.length}`;
  });

  await stepRewind("второй откат подряд с файлами — к более раннему сообщению: файл вернулся 2 раза из 2", async () => {
    const r = await t.must("session.rewind", { to: s.callsign, upto: u2, files: true });
    const text = await s.file("note.txt");
    if (/два|три/.test(text) || !/один/.test(text)) throw new Failed("файл не вернулся: " + JSON.stringify(text));
    const after = await humans(s);
    if (after.length !== 1) throw new Failed(`людских сообщений ${after.length}, ждали 1`);
    return `ушло ${r.gone}, файл: ${flat(text)}`;
  });

  await stepRewind("обрезка переживает остановку и запуск сессии до первого нового хода", async () => {
    await t.must("session.stop", { to: s.callsign });
    // картина увидела остановку — значит, «свободна» после запуска уже новая, а не прежняя
    await t.wait("сессия остановлена", async () => (await s.row())?.state === "stopped");
    await t.must("session.start", { to: s.callsign });
    await s.idle();
    const n = (await humans(s)).length;
    if (n !== 1) throw new Failed(`после перезапуска людских сообщений ${n}, ждали 1`);
    return "людских сообщений 1";
  });

  // что модель помнит, называет только она сама: утверждение — за двойником, он считает вызовы по запросу, который получил.
  // На флоте шаг утверждает состояние: ход на обрезанном разговоре принят и кончен
  await stepRewind("ход после отката принят и кончен; за двойником модели — она помнит оставшееся и не помнит ушедшее", async () => {
    // в разговоре после отката остался один вызов Write из трёх
    const reply = await s.turn(script(say("вызовов Write в разговоре: {вызовов Write}")));
    if (reply.end.stop !== "done") throw new Failed("конец хода после отката: " + JSON.stringify(reply.end).slice(0, 160));
    if (!t.lacks("mind")) return `ход кончен на месте ${reply.end.seq}`;
    if (!/разговоре: 1(?!\d)/.test(reply.scripted.toLowerCase())) throw new Failed("ответ: " + reply.scripted.slice(0, 160));
    return "вызовов Write в разговоре: 1";
  });

  await stepRewind("откат «только разговор»: файл на диске прежний", async () => {
    const u = await write("четыре\n", "четыре");
    await t.wait("ход записал файл на диск машины", async () => /четыре/.test(await s.file("note.txt")));
    const r = await t.must("session.rewind", { to: s.callsign, upto: u });
    if (!/четыре/.test(await s.file("note.txt"))) throw new Failed("файл изменился при откате без файлов");
    if ((await humans(s)).some((e) => e.id === u)) throw new Failed("сообщение осталось в разговоре");
    return `ушло ${r.gone}, файл прежний`;
  });

  await stepRewind("сообщения с таким номером нет — отказ not_found, сессия работает", async () => {
    const r = await t.call("session.rewind", { to: s.callsign, upto: "00000000-0000-4000-8000-000000000000" });
    if (r.ok || r.error !== "not_found") throw new Failed("ответ: " + (r.ok ? "ok" : r.error));
    await s.idle();
    return "idle";
  });

  await stepRewind("очистка: история пуста, сессия та же", async () => {
    await t.must("session.rewind", { to: s.callsign });
    await cleared(s);
    if ((await humans(s)).length) throw new Failed("в очищенном разговоре остались сообщения человека");
    await s.idle();
    return `записей ${(await records(s)).length}`;
  });

  /* Пара */
  let lead: any, wing: any;
  /** Входящие ведущей от ведомого: вид тега и текст, по порядку прихода. */
  const fromWing = async () => (await records(lead)).flatMap((r) => (r.kind === "in" && r.from === wing.callsign ? [{ kind: r.tag?.kind, text: r.text }] : []));
  /** Вести ведущей о ведомом. */
  const news = async () => (await fromWing()).filter((p) => p.kind === "news").map((p) => p.text);
  /** Ведущая даёт ведомому задачу ответить словом; итог хода ведомого приходит ей входящим вида result — и она на него ответила. */
  const exchange = async (word: string, ...then: unknown[]) => {
    await lead.turn(script(tool("mcp__fleet__message", { to: wing.callsign, text: script(say(word)) }), say("жду итога"), ...then));
    await t.wait(`ведущая приняла итог ведомого «${word}»`, async () => {
      const rs = await records(lead);
      const at = rs.findIndex((r) => r.kind === "in" && r.from === wing.callsign && r.tag?.kind === "result" && said(r.text, word));
      return at >= 0 && rs.slice(at + 1).some((r) => r.kind === "end");
    });
  };

  await stepPair("пара: ведущая сжимает и откатывает ведомого инструментами и получает вести", async () => {
    lead = await t.session({ name: "rwlead", pair: true });
    wing = lead.wing;
    await exchange("ready-" + t.tag, say("принято", "придёт итог ведомого"));
    await lead.turn(script(tool("mcp__fleet__session_history", { to: wing.callsign }), tool("mcp__fleet__session_call", { to: wing.callsign, method: "compact" }), tool("mcp__fleet__session_rewind", { to: wing.callsign }), say("ведомый прочитан, сжат и очищен")));
    await cleared(wing);
    // барьер вместо паузы: следующий итог ведомого идёт ведущей той же дорогой, что и вести, — весть об очистке, будь она, пришла бы раньше него
    const mark = "barrier-" + t.tag;
    await exchange(mark);
    const got = await fromWing();
    // ведущая сама сжала и очистила ведомого: ответ инструмента она уже получила, вестей об этом нет
    if (got.some((p) => p.kind === "news")) throw new Failed("ведущей пришла весть о том, что она сделала сама: " + got.find((p) => p.kind === "news")!.text.slice(0, 80));
    return `от ведомого у ведущей: ${got.map((p) => p.kind).join(", ")}`;
  });

  await stepPair("пара: ведомого очистил человек — ведущей пришла весть; сжатие ведомого вести не даёт", async () => {
    // почти пустой разговор Claude не сжимает: сначала ведомый набирает разговор
    for (let i = 1; i <= 2; i++) await wing.turn(script(say(`часть ${i}: ` + "велосипед едет, пока крутятся колёса, цепь тянет звезду, а руль держит путь; ".repeat(25))));
    const before = (await news()).length;
    await t.must("session.call", { to: wing.callsign, method: "compact" });
    // сжатие идёт вводом сессии: его конец — отметка compact в разговоре ведомого; прежние сжатия скрыты очисткой первого шага пары
    let rs: TalkRecord[] = [];
    await t.wait("отметка сжатия в разговоре ведомого", async () => {
      rs = await records(wing);
      return rs.some((r) => r.kind === "mark" && r.what === "compact");
    }, () => kinds(rs));
    await wing.idle();
    // очистка человеком весть даёт — она же барьер: весть о сжатии, будь она, пришла бы ведущей раньше вести об очистке
    await t.must("session.rewind", { to: wing.callsign });
    const got: string[] = await t.wait("весть «очищен» у ведущей", async () => {
      const n = await news();
      return n.slice(before).some((x) => x.includes("очищен")) ? n : undefined;
    });
    const extra = got.slice(before).filter((x) => !x.includes("очищен"));
    if (extra.length) throw new Failed("сжатие ведомого дало ведущей весть: " + extra[0]!.slice(0, 80));
    await cleared(wing);
    return `вестей ${got.length - before}: ${got.at(-1)!.slice(0, 60)}`;
  });

  await stepPair("пара: ведомый ждёт разрешения человека — ведущей пришла весть «ждёт ответа человека»", async () => {
    await t.must("session.update", { to: wing.callsign, patch: { mode: "ask" } });
    await t.wait("режим «спрашивать» в строке ведомого", async () => (await wing.row())?.spec?.mode === "ask");
    const asks = async () => (await news()).filter((x) => x.includes("Ждёт ответа человека")).length;
    const before = await asks();
    // задачу даёт человек: вопрос идёт человеку, а не ведущей
    const u = await wing.send(script(tool("Write", { file_path: `${wing.cwd}/ask-${t.tag}.txt`, content: "ok" }), say("записан")));
    const row = await t.wait("вопрос у ведомого", async () => {
      const r = await wing.row();
      return r?.ask ? r : undefined;
    });
    await t.wait("весть «ждёт ответа человека» у ведущей", async () => (await asks()) > before);
    await t.must("answer", { to: wing.callsign, ask: row.ask.id, answer: { action: "allow" } });
    await wing.ended(u);
    await t.must("session.update", { to: wing.callsign, patch: { mode: "all" } });
    return "весть пришла, вопрос отвечен";
  });

  await stepPair("метод вне закрытого списка от сессии — отказ; от человека — проходит", async () => {
    const r = await t.call("session.call", { to: wing.callsign, method: "permissionRules" });
    if (!r.ok) throw new Failed("человеку отказано: " + r.error);
    return "человеку — ok (отказ сессии закреплён тестом Host)";
  });

  await stepPair("пара: в строке ведомого — ведущая; пара снята — ведомый убран, ведущая работает", async () => {
    const row = await wing.row();
    if (row?.lead !== lead.callsign) throw new Failed(`в строке ведомого ведущая ${row?.lead}`);
    await t.must("session.update", { to: lead.callsign, patch: { wing: null } });
    await t.wait("ведомый убран", async () => !(await wing.row()));
    await lead.idle();
    return `${lead.callsign} ▸ ${wing.callsign}`;
  });
});
