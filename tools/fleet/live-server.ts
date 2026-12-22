// Живая проверка серверных функций флота: node tools/fleet/live-server.ts <флот> <устройство> [машина] [машина для переноса]
// Архив проверяется на своей сессии: проверка открывает её, даёт ей один ход со своим словом и убирает за собой.
// Сервер MCP (список инструментов, вызов; путь входа клиента — в live-oauth.mjs), здоровье, точка → архив → поиск → разговор → перенос на другую машину.
// Части (SB2_PART): near — всё на первой машине; far — копия поднята на второй машине (точка и архив — общие шаги обеих частей).
import { check, Ended, Failed } from "./harness.mjs";
import { said, say, tool, turn } from "./turn.mjs";

await check(async (t) => {
  const near = t.only("near"), far = t.only("far");

  await near("MCP: список инструментов", async () => {
    const names = ((await t.mcp("tools/list")) as { tools: { name: string }[] }).tools.map((x) => x.name);
    for (const need of ["session_open", "message", "fleet_list", "points_list", "obs_health", "reach_send"]) if (!names.includes(need)) throw new Failed("нет инструмента " + need);
    return `инструментов ${names.length}`;
  });
  await near("MCP: вызов инструмента fleet_list", async () => {
    const r = (await t.mcp("tools/call", { name: "fleet_list", arguments: {} })) as { content: { text: string }[]; isError?: boolean };
    if (r.isError) throw new Failed(JSON.stringify(r).slice(0, 200));
    return `ответ ${r.content[0]!.text.length} знаков`;
  });
  await near("адрес установки с приглашением: страница зовёт манифест с ним, манифест запускает приложение с ним", async () => {
    // приглашение не принимается: шаг читает только разметку и манифест
    const asked = encodeURIComponent(`${t.fleet}:kshow${t.tag}:${"s".repeat(20)}`);
    const page = await (await t.fetch(`${t.base}/i?invite=${asked}`)).text();
    const link = /<link[^>]*manifest[^>]*>/.exec(page)?.[0] ?? "";
    if (!link.includes("/manifest.webmanifest?invite=" + asked)) throw new Failed("ссылка на манифест в разметке: " + (link || "нет"));
    const plain = (await (await t.fetch(t.base + "/manifest.webmanifest")).json()) as { start_url?: string };
    const m = (await (await t.fetch(t.base + "/manifest.webmanifest?invite=" + asked)).json()) as { start_url?: string; name?: string };
    if (m.start_url !== "/i?invite=" + asked || plain.start_url === m.start_url) throw new Failed(`start_url: ${m.start_url}, без приглашения: ${plain.start_url}`);
    return `${m.name}: запуск с приглашением, без него — ${plain.start_url}`;
  });
  await near("картина флота для модели", async () => {
    const r = await t.must("fleet.list", {});
    return `машин ${r.machines.length}, сессий ${r.sessions.length}`;
  });
  await near("сводка здоровья", async () => JSON.stringify(await t.must("obs.health", {})).slice(0, 160));

  // архив: блоки разговора идут в хранилище по подписанным ссылкам
  if (t.lacks("r2")) return;
  const word = "server" + t.tag;
  let source: Awaited<ReturnType<typeof t.session>>, sid = "";
  await t.step("своя сессия ответила своим словом", async () => {
    // первая задача сессии — ответить словом проверки: обвязка ждёт итог этого хода
    source = await t.session({ name: "srv", prompt: turn(say(word)) });
    if (!source.first.has()) throw new Failed(`в ответе нет метки проверки ${t.tag}`);
    return source.callsign;
  });
  // дизайн «Машины и места», шаг 2: ход, о котором никто не просил, — в архиве не позже двух минут; «waited» строки журнала — сколько он ждал снимка
  await near("ход сохранён сам: точка стоит на его конце, снимка он ждал не дольше двух минут", async () => {
    const last = (await source.records()).at(-1)!;
    const p = await t.wait("точка с местом конца хода", async () => ((await t.must("points.list", { talk: last.talk })).points as { point: string; seq: number }[]).find((x) => x.seq >= last.seq));
    const line = await t.wait("строка журнала о точке", async () => (await t.must("machine.journal", { to: "@" + source.machine, session: source.callsign, limit: 200 })).lines.find((l: { msg: string; point?: string }) => l.msg === "point" && l.point === p.point));
    if (line.waited > 121_000) throw new Failed(`перемена ждала снимка ${line.waited} мс`);
    return `точка ${p.point} — запись ${p.seq}; ждала ${line.waited} мс, снималась ${line.ms} мс`;
  });
  await t.step("точка сохранена", async () => {
    const r = await t.must("points.save", { to: source.callsign, label: "живая проверка" });
    return `точка ${r.point}${r.same ? " (та же)" : ""}`;
  });
  await t.step("сессия видна в архиве", async () => {
    const r = await t.must("points.list", { machine: source.machine });
    const s = r.sessions.find((x: { callsign: string }) => x.callsign === source.callsign);
    if (!s) throw new Failed("сессии нет в каталоге: " + r.sessions.map((x: { callsign: string }) => x.callsign).join(", "));
    sid = s.sid;
    return `sid ${sid.slice(0, 8)}, точек ${s.points}`;
  });
  await near("точка знает своё место: разговор флота сессии и его последняя запись", async () => {
    const last = (await source.records()).at(-1)!;
    const r = await t.must("points.list", { talk: last.talk });
    const p = r.points?.[0];
    if (r.sessions[0]?.sid !== sid || r.sessions[0]?.talk !== last.talk) throw new Failed(`по разговору ${last.talk} архив назвал ${JSON.stringify(r.sessions[0]).slice(0, 160)}`);
    if (!p || p.talk !== last.talk || p.seq !== last.seq) throw new Failed(`место точки: ${p?.talk} · ${p?.seq}; разговор сессии ${last.talk} · ${last.seq}`);
    return `точка ${p.point} — запись ${p.seq} разговора ${p.talk}`;
  });
  // разговор сессии архива читается из истории флота: без ClickHouse читать нечего
  if (!t.lacks("clickhouse")) await near("разговор сессии архива находится поиском по истории и читается из неё по своему разговору", async () => {
    const last = (await source.records()).at(-1)!;
    const h = await source.history(last.seq);
    const found = await t.wait("разговор найден по слову", async () => (await t.must("talk.find", { q: word })).talks.find((x: { talk: string }) => x.talk === last.talk));
    const r = await t.must("session.history", { talk: last.talk, limit: 20 });
    if (r.records.length !== h.records.length) throw new Failed(`по разговору записей ${r.records.length}, по сессии — ${h.records.length}`);
    return `записей ${r.records.length}; найдено в записи ${found.hit?.seq}: ${String(found.hit?.text).slice(0, 60)}`;
  });
  if (t.second) await far("копия открыта на другой машине из точки архива: у неё свой разговор, первой записью — отметка «из разговора»", async () => {
    const cwd = `${await t.tmp(t.second)}/raised-${t.tag}`;
    const r = await t.must("session.open", { to: "@" + t.second, spec: { name: "raised" + t.tag, cwd }, source: { session: source.callsign } });
    if (!r.callsign) throw new Failed("копия не открыта: " + JSON.stringify(r));
    // копия своя, проверочная: уборка — обвязки
    const copy = t.own(r.callsign, cwd);
    const first = await t.wait("отметка открытия в разговоре копии", async () => (await copy.records())[0]);
    const mine = (await source.records())[0]?.talk;
    if (first.kind !== "mark" || first.what !== "open" || first.way !== "memory" || first.from !== mine) throw new Failed(`первая запись копии: ${JSON.stringify(first).slice(0, 200)}; разговор источника ${mine}`);
    if (first.talk === mine) throw new Failed("копия пишет в разговор источника");
    return `${r.callsign} · из разговора ${first.from} до записи ${first.upto}`;
  });
  // дизайн «Gemini во флоте», эталон 8: тот же харнес на другой машине — родной памятью из точки; разговор флота тот же, пишет в него одна машина
  // «помнит сказанное» утверждается за двойником модели; на флоте шаг утверждает состояние: ход после переноса принят и кончен, записи и отметка на месте
  if (t.second) await far("перенос на другую машину: тот же разговор флота продолжается с места, ход после переноса принят и кончен, прежняя машина её убрала", async () => {
    const word = "moved-" + t.tag;
    const mover = await t.session({ name: "mv", prompt: turn(tool("Bash", { command: "echo " + word }), say("запомнил")) });
    // постоянный номер: на него записано, что за сессией числится, — взятые тикеты
    const serial = (await mover.row())!.serial;
    const last = (await mover.records()).at(-1)!;
    // перенос идёт через архив: сессию он знает с первой точки — её машина снимает при открытии
    await t.wait("первая точка сессии в архиве", async () => (await t.must("points.list", { serial })).points.length > 0);
    const cwd = `${await t.tmp(t.second)}/moved-${t.tag}`;
    const r = await t.must("session.open", { to: "@" + t.second, spec: { cwd }, source: { session: mover.callsign, move: true } });
    if (!r.callsign) throw new Failed("сессия не перенесена: " + JSON.stringify(r));
    const moved = t.own(r.callsign, cwd);
    await moved.idle();
    const now = (await moved.row())!.serial;
    if (!serial || now !== serial) throw new Failed(`постоянный номер после переноса: был ${serial}, стал ${now}`);
    const asked = await moved.send(turn(say("слово: {прошлый итог}")));
    // записи новой машины — хвост её файла разговора после места, на котором прежняя остановилась: истории флота для этого не нужно
    const tail = await t.wait("ответ перенесённой сессии", async () => {
      const w = await t.must("session.watch", { to: moved.callsign, after: last.seq });
      await t.must("session.unwatch", { to: moved.callsign });
      const got = ((w.events ?? []) as any[]).filter((e) => "kind" in e);
      const at = got.findIndex((x) => x.kind === "in" && x.id === asked);
      return at >= 0 && got.slice(at).some((x) => x.kind === "end") && got;
    });
    const first = tail[0];
    if (first.talk !== last.talk || first.seq !== last.seq + 1) throw new Failed(`разговор и место: было ${last.talk} · ${last.seq}, первая запись новой машины — ${first.talk} · ${first.seq}`);
    if (first.kind !== "mark" || first.what !== "open" || first.way !== "memory") throw new Failed(`первая запись новой машины: ${JSON.stringify(first).slice(0, 160)}`);
    const end = tail.findLast((x) => x.kind === "end");
    if (end.stop === "refused" || end.stop === "error") throw new Ended(moved.callsign, end);
    if (t.lacks("mind")) {
      const answer = tail.filter((x) => x.kind === "out").flatMap((x) => x.parts).filter((p: any) => p.t === "text").map((p: any) => p.text).join(" ");
      if (!said(answer, word)) throw new Failed(`после переноса слово не названо: ${answer.slice(0, 120)}`);
    }
    await t.wait("прежняя машина убрала сессию", async () => !(await mover.row()));
    return `${mover.callsign} → ${moved.callsign} · разговор ${first.talk}, места ${last.seq} → ${tail.at(-1).seq}`;
  });
});
