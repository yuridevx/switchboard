// Живая проверка отката разговора: node tools/fleet/live-rewind.ts [флот] [устройство] [машина]
// Одна сессия на ключе флота: три хода правят файл; откат «разговор и файлы» дважды подряд, затем «только разговор», показ, очистка; Затем одна сессия сжимает и очищает другую инструментами.
import type { InRecord, TalkRecord } from "@sb/protocol";
import { check, Failed } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

await check(async (t: any) => {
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
  let s: any, u2 = "", u3 = "";
  /** Ход с записью файла; ответ — номер своего сообщения: к нему потом идёт откат. */
  const write = (content: string, word: string): Promise<string> => s.edit(tool("Write", { file_path: `${s.cwd}/note.txt`, content }), say("записано: " + word));

  await t.step("сессия на ключе флота: три хода правят один файл", async () => {
    s = await t.session({ name: "rw" });
    await write("один\n", "одна строка");
    u2 = await write("один\nдва\n", "две строки");
    u3 = await write("один\nдва\nтри\n", "три строки");
    let text = "";
    await t.wait("файл после трёх ходов на диске машины", async () => /три/.test((text = await s.file("note.txt"))), () => "файл: " + JSON.stringify(text));
    return `людских сообщений ${(await humans(s)).length}, файл: ${flat(text)}`;
  });

  await t.step("показ: записи и файлы до отката, ничего не тронуто", async () => {
    const before = (await records(s)).length;
    const r = await t.must("session.rewind", { to: s.callsign, upto: u3, files: true, dry: true });
    if (r.nofiles) throw new Failed("снимка файлов нет: " + r.nofiles);
    if (!r.gone || !r.files?.length || r.text === undefined) throw new Failed("показ: " + JSON.stringify(r));
    if ((await records(s)).length !== before || !/три/.test(await s.file("note.txt"))) throw new Failed("показ тронул разговор или файл");
    return `уйдёт ходов ${r.gone}, файлов ${r.files.length}, текст «${r.text.slice(0, 30)}…»`;
  });

  // откат отвечает после дела: файлы возвращены, сессия поднята на обрезанном разговоре, в разговоре — отметка «открыт до записи перед сообщением»
  await t.step("откат «разговор и файлы» к третьему сообщению: файл вернулся, лента обрезана, сессия та же", async () => {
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

  await t.step("второй откат подряд с файлами — к более раннему сообщению: файл вернулся 2 раза из 2", async () => {
    const r = await t.must("session.rewind", { to: s.callsign, upto: u2, files: true });
    const text = await s.file("note.txt");
    if (/два|три/.test(text) || !/один/.test(text)) throw new Failed("файл не вернулся: " + JSON.stringify(text));
    const after = await humans(s);
    if (after.length !== 1) throw new Failed(`людских сообщений ${after.length}, ждали 1`);
    return `ушло ${r.gone}, файл: ${flat(text)}`;
  });

  await t.step("обрезка переживает остановку и запуск сессии до первого нового хода", async () => {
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
  await t.step("ход после отката принят и кончен; за двойником модели — она помнит оставшееся и не помнит ушедшее", async () => {
    // в разговоре после отката остался один вызов Write из трёх
    const reply = await s.turn(script(say("вызовов Write в разговоре: {вызовов Write}")));
    if (reply.end.stop !== "done") throw new Failed("конец хода после отката: " + JSON.stringify(reply.end).slice(0, 160));
    if (!t.lacks("mind")) return `ход кончен на месте ${reply.end.seq}`;
    if (!/разговоре: 1(?!\d)/.test(reply.scripted.toLowerCase())) throw new Failed("ответ: " + reply.scripted.slice(0, 160));
    return "вызовов Write в разговоре: 1";
  });

  await t.step("откат «только разговор»: файл на диске прежний", async () => {
    const u = await write("четыре\n", "четыре");
    await t.wait("ход записал файл на диск машины", async () => /четыре/.test(await s.file("note.txt")));
    const r = await t.must("session.rewind", { to: s.callsign, upto: u });
    if (!/четыре/.test(await s.file("note.txt"))) throw new Failed("файл изменился при откате без файлов");
    if ((await humans(s)).some((e) => e.id === u)) throw new Failed("сообщение осталось в разговоре");
    return `ушло ${r.gone}, файл прежний`;
  });

  await t.step("сообщения с таким номером нет — отказ not_found, сессия работает", async () => {
    const r = await t.call("session.rewind", { to: s.callsign, upto: "00000000-0000-4000-8000-000000000000" });
    if (r.ok || r.error !== "not_found") throw new Failed("ответ: " + (r.ok ? "ok" : r.error));
    await s.idle();
    return "idle";
  });

  await t.step("очистка: история пуста, сессия та же", async () => {
    await t.must("session.rewind", { to: s.callsign });
    await cleared(s);
    if ((await humans(s)).length) throw new Failed("в очищенном разговоре остались сообщения человека");
    await s.idle();
    return `записей ${(await records(s)).length}`;
  });

  // чьё: стык дизайнов — инструмент session_call держали только пары, которых больше нет: другую сессию сжимают и очищают им
  await t.step("одна сессия инструментами сжимает и очищает другую — видно в записях той", async () => {
    const lead = await t.session({ name: "rw-lead" }), other = await t.session({ name: "rw-other" });
    await other.turn(script(say("ready-" + t.tag)));
    await lead.turn(script(tool("mcp__fleet__session_call", { to: other.callsign, method: "compact" }), say("сжата")));
    await t.wait(`${other.callsign} сжата`, async () => (await records(other)).some((r) => r.kind === "mark" && r.what === "compact"));
    await other.idle();
    await lead.turn(script(tool("mcp__fleet__session_rewind", { to: other.callsign }), say("очищена")));
    await cleared(other);
    const back = (await records(lead)).filter((r) => r.kind === "in" && r.from === other.callsign).length;
    if (back) throw new Failed(`просившей пришло входящих от другой сессии: ${back}`);
    return "сжатие и очистка — отметками; просившей ничего не пришло";
  });
});
