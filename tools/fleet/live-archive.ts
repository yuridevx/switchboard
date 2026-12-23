// Живая проверка архива на двух машинах: node tools/fleet/live-archive.ts <флот> <устройство> [машина] [машина для переноса]
// Точка своей сессии → копия на другой машине; перенос на другую машину тем же разговором. Блоки разговора идут в хранилище по подписанным
// ссылкам: без него проверка не идёт (строка списка).
import { check, Ended, Failed } from "./harness.mjs";
import { said, say, tool, turn } from "./turn.mjs";

await check(async (t) => {
  const word = "server" + t.tag;
  let source: Awaited<ReturnType<typeof t.session>>;
  await t.step("своя сессия ответила своим словом", async () => {
    // первая задача сессии — ответить словом проверки: обвязка ждёт итог этого хода
    source = await t.session({ name: "srv", prompt: turn(say(word)) });
    if (!source.first.has()) throw new Failed(`в ответе нет метки проверки ${t.tag}`);
    return source.callsign;
  });
  await t.step("точка сохранена", async () => {
    const r = await t.must("points.save", { to: source.callsign, label: "живая проверка" });
    return `точка ${r.point}${r.same ? " (та же)" : ""}`;
  });
  await t.step("копия открыта на другой машине из точки архива: у неё свой разговор, первой записью — отметка «из разговора»", async () => {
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
  await t.step("перенос на другую машину: тот же разговор флота продолжается с места, ход после переноса принят и кончен, прежняя машина её убрала", async () => {
    const word = "moved-" + t.tag;
    const top = await t.session({ name: "mv-top" });
    const mover = await t.session({ name: "mv", place: { under: top.callsign }, prompt: turn(tool("Bash", { command: "echo " + word }), say("запомнил")) });
    // постоянный номер: на него записано, что за сессией числится, — взятые тикеты и те, кто под ней стоит
    const { serial, spec: { under, at } } = (await mover.row())!;
    if (!under || under !== (await top.row())!.serial) throw new Failed(`сессия открыта не под ${top.callsign}: under ${under}`);
    const last = (await mover.records()).at(-1)!;
    // перенос идёт через архив: сессию он знает с первой точки — её машина снимает при открытии
    await t.wait("первая точка сессии в архиве", async () => (await t.must("points.list", { serial })).points.length > 0);
    const cwd = `${await t.tmp(t.second)}/moved-${t.tag}`;
    const r = await t.must("session.open", { to: "@" + t.second, spec: { cwd }, source: { session: mover.callsign, move: true } });
    if (!r.callsign) throw new Failed("сессия не перенесена: " + JSON.stringify(r));
    const moved = t.own(r.callsign, cwd);
    await moved.idle();
    const now = (await moved.row())!;
    if (!serial || now.serial !== serial) throw new Failed(`постоянный номер после переноса: был ${serial}, стал ${now.serial}`);
    if (now.spec.under !== under || now.spec.at !== at) throw new Failed(`место после переноса: было ${under} · ${at}, стало ${now.spec.under} · ${now.spec.at}`);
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
  // сколько раз сообщение принято, видно по истории разговоров: без неё (коробка Windows) шага нет, свойство держат тесты Host
  if (!t.lacks("clickhouse")) await t.step("перенос посреди хода: сообщение из очереди принято один раз и отвечено, на прежней машине или на новой", async () => {
    const mover = await t.session({ name: "mvq" }), word = "queued-" + t.tag;
    // перенос идёт через архив: первую точку машина снимает при открытии, и под нагрузкой она приходит позже хода
    const { serial } = (await mover.row())!;
    await t.wait("первая точка сессии в архиве", async () => (await t.must("points.list", { serial })).points.length > 0);
    await mover.hold();
    const queued = await mover.send(turn(say(word)));
    const cwd = `${await t.tmp(t.second)}/moved-queue-${t.tag}`;
    const r = await t.must("session.open", { to: "@" + t.second, spec: { cwd }, source: { session: mover.callsign, move: true } });
    const moved = t.own(r.callsign, cwd);
    // судим по целому разговору: записи прежней машины идут в историю своей отправкой, и пока их нет, принятое ею не видно
    let seen = "";
    await t.wait("записи прежней машины в истории флота", async () => {
      const all = await moved.records(), hole = all.findIndex((x, i) => x.seq !== i + 1);
      seen = hole < 0 ? `записей — ${all.length}, отметки переноса нет` : `нет записи ${hole + 1}, следующая — ${all[hole].seq}`;
      return hole < 0 && all.some((x) => x.kind === "mark" && x.what === "open");
    }, () => seen);
    const answer = await moved.ended(queued);
    if (!answer.has(word)) throw new Failed(answer.quote);
    // очередь идёт по порядку: ответ на своё сообщение — всё приехавшее раньше него уже взято, и второй приём был бы в записях
    await moved.turn(turn(say("после переноса")));
    const all = await moved.records();
    // по метке, а не по номеру: повтор мог бы прийти и новым сообщением
    const taken = all.filter((x) => x.kind === "in" && x.text.includes(word));
    if (taken.length !== 1) throw new Failed(`сообщение из очереди в разговоре ${taken.length} раз`);
    return `${mover.callsign} → ${moved.callsign} · ход оборван, сообщение взяла ${taken[0].session.split("@")[1]}`;
  });
});
