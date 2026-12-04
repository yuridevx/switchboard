// Живая проверка очереди поста во флоте в коробке: node tools/fleet/live-queue.ts [флот] [устройство]
// Определение второго проекта коробки лежит в папке кусочка её репозитория (tools/box/queue.mjs): пост на две сессии, пост на одну, вход с адресом.
// 1. Очередь: три тикета посту на две сессии — два идут сразу, третий ждёт; первый вердикт освобождает сессию — третий берёт она.
// 2. Отсрочка: тикет, отложенный при создании, заметка не будит — будит resume; сессия заводит вопрос, усыпляет свой тикет и берёт
//    следующий; итог вопроса ложится заметкой в спящий тикет, не будя его; resume возвращает его той же сессии.
// 3. Заметки: событие входа ложится заметкой в тикет в работе; «сдал» сессии, которая заметки не видела, не закрывает тикет — отказ unread
//    в записи результата вызова; повторный «сдал» — следующим ходом той же сессии — принят.
// 4. Ожидание тикета: сессия усыпляет свой тикет до итога тикета другого поста и берёт следующий; итог будит спящий — он идёт той же сессии.
// 5. Срочный впереди: у занятого поста срочный тикет идёт раньше старших.
// 6. Конец хода: ход с тикетом в работе кончился без вердикта — напоминание, кончился снова — «стоп»; тикет идёт надзирателю; после возврата
//    он у той же сессии, а встав второй раз, ждёт человека.
// 7. Предмет: у поста «по предмету» тикет того же предмета идёт в тот же разговор, перед тикетом другого предмета разговор начинается заново.
// 8. Уборка сессии: определение без второй сессии поста (соседняя папка кусочка) останавливает её; её тикет в работе возвращается в очередь и уходит первой.
// 9. Слияние PR: пост сдаёт работу PR — «сдал» с открытым PR в заметке отказан (not_merged), тикет в работе; со слитым — принят.
// Шаги сессий — сценарии хода (tools/fleet/turn.mjs). Проверка ждёт состояние тикета, а не время: что сессия занята, держит её же шаг без вердикта.
import { PR_MERGED, PR_OPEN, REPO } from "../box/github.mjs";
import { DESK, FOLDER, FOLDER_ONE, GATE, LANE, PAIR, PAIR_SIZE, POSTS, PROJECT, WATCH } from "../box/queue.mjs";
import { answerOf, check, dropTicket, Failed } from "./harness.mjs";
import { say, tool, turn } from "./turn.mjs";

type Note = { at: number; verdict?: string; by: string; text: string };
type Ticket = { id: string; state: string; why?: string; to?: string; session?: string; parent?: string; after?: string[]; first?: boolean; start?: number; on?: string; key?: string; human?: boolean; text?: string; since: number; notes?: Note[] };
type Reply = { ok: boolean; error?: string; result?: any };
type Go = (type: string, fields: unknown) => Promise<Reply>;

const SET = "mcp__fleet__ticket_set", NEW = "mcp__fleet__ticket_new";
/** Шаги сессии: сдать тикет — свой ({id} — его номер) или названный. */
const done = (note: string, ticket = "{id}") => turn(tool(SET, { ticket, verdict: "done", note }), say("шаг сдан"));
/** Шаги сессии: держать тикет, не сдавая. «В работе» значит, что сессия работает: ход с тикетом без вердикта кончается напоминанием и «стопом»,
 *  кроме хода, за которым осталась фоновая работа, — её сессия и оставляет. */
const hold = (word: string) => turn(tool("Bash", { command: "sleep 600", run_in_background: true }), say(word));
/** Шаги сессии: кончить ход без вердикта и без фоновой работы. Что тикет после этого встал, говорит его состояние — заметки «стоп» платформы. */
const quit = (word: string) => turn(say(word));
/** Текст тикета без сценария: шаги придут заметкой — текст повторяется при каждой выдаче, заметка — нет. */
const LATER = "Живая проверка: шаги придут заметками.";

await check(async (t) => {
  const { tag } = t;
  const one = async (id: string): Promise<Ticket> => (await t.must("ticket.list", { ticket: id })).tickets[0];
  const all = async (): Promise<Ticket[]> => (await t.must("ticket.list", { project: PROJECT })).tickets;
  const factory = async () => (await t.must("factory.get", { project: PROJECT })).factory;
  const verdict = (x: Ticket) => x.notes!.find((n) => n.verdict === "done");
  /** Тикет проверки: при любом её исходе снимается; закрытый снимать нечего. Ответ — его номер. */
  const tickets: string[] = [];
  const mine = (id: string) => {
    if (tickets.includes(id)) return id;
    tickets.push(id);
    t.defer(`тикет ${id}`, (go: Go) => dropTicket(go, id));
    return id;
  };
  const make = async (to: string, title: string, fields: Record<string, unknown>) => mine((await t.must("ticket.new", { project: PROJECT, to, title: `${title} ${tag}`, ...fields })).id);
  const human = (ticket: string, note = "сдан человеком") => t.must("ticket.set", { ticket, verdict: "done", note });
  /** Сессии постов открывает фабрика, а не запрос open: они свои — уборка обвязки. Картина называет их по позывному. */
  const owned = new Map<string, any>();
  const adopt = () => {
    for (const [cs, row] of Object.entries(t.picture.sessions) as [string, { cwd: string }][])
      if (!owned.has(cs) && [PAIR + "@", PAIR + "-2@", DESK + "@", LANE + "@", WATCH + "@"].some((p) => cs.startsWith(p))) owned.set(cs, t.own(cs, row.cwd));
  };
  /** Тикет дошёл до нужного состояния; встал — отказ сразу, ждать нечего. */
  const reach = (id: string, what: string, ok: (x: Ticket) => boolean): Promise<Ticket> => {
    let last: Ticket | undefined;
    return t.wait(what, async () => {
      adopt();
      const x = (last = await one(id));
      if (x.state === "stop") throw new Failed(`${what}: тикет ${id} встал${x.why ? `: ${x.why}` : ""}`);
      return ok(x) && x;
    }, () => (last ? `тикет ${last.state}${last.session ? ` у ${last.session}` : ""}` : "тикета нет"));
  };
  const busy = (id: string) => reach(id, `тикет ${id} в работе`, (x) => x.state === "work" && !!x.session);

  let desk = "", machine = "";
  await t.step("определение проекта применено из папки кусочка: пост на две сессии, пост на одну, пост «по предмету» и надзиратель", async () => {
    const r = await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    const f = await factory();
    if (f.commit !== r.commit || r.posts !== POSTS || f.def.posts[PAIR]?.size !== PAIR_SIZE || f.def.posts[LANE]?.context !== "thread" || !f.def.on.some((x: { name: string; to: string }) => x.name === "stop" && x.to === WATCH) || r.failed.length || r.closed.length) throw new Failed(`применено не то: ${JSON.stringify({ posts: r.posts, pair: f.def.posts[PAIR], failed: r.failed, closed: r.closed })}`);
    machine = f.def.posts[DESK].at.slice(1);
    desk = `${DESK}@${machine}`;
    // прошлый прогон мог оставить фабрику на паузе
    await t.must("factory.pause", { project: PROJECT, on: false });
    return `коммит ${r.commit.slice(0, 7)}: постов ${r.posts}, «${PAIR}» на ${f.def.posts[PAIR].size} сессии; открыто сессий ${r.opened.length}`;
  });

  await t.step("очередь поста на две сессии: три тикета — два идут сразу, третий ждёт; первый вердикт — третий берёт освободившаяся сессия", async () => {
    const p1 = await make(PAIR, "Очередь поста · 1", { text: hold("занята") }), p2 = await make(PAIR, "Очередь поста · 2", { text: hold("занята") });
    const [a, b] = await Promise.all([p1, p2].map(busy));
    if (a!.session === b!.session || ![a!.session, b!.session].every((s) => s!.startsWith(PAIR))) throw new Failed(`два тикета ведут не две сессии поста: ${a!.session}, ${b!.session}`);
    // обе сессии держат шаг — третьему тикету взяться некому
    const p3 = await make(PAIR, "Очередь поста · 3", { text: done("третий сдан") });
    const queued = await one(p3);
    if (queued.state !== "ready") throw new Failed(`третий тикет при двух занятых сессиях — ${queued.state}`);
    await human(p1);
    const third = await reach(p3, "третий тикет сдан", (x) => x.state === "done");
    if (verdict(third)?.by !== a!.session) throw new Failed(`третий тикет сдала ${verdict(third)?.by}, а освободилась ${a!.session}`);
    await human(p2);
    return `в работе разом 2 из 3 (${a!.session}, ${b!.session}); третий взяла освободившаяся ${a!.session}`;
  });

  await t.step("отсрочка: заметка не будит, будит resume; сессия усыпляет свой тикет и берёт следующий; итог её вопроса — заметкой в спящий", async () => {
    const a = await make(DESK, "Отсрочка", { text: LATER, in: "1h" });
    const parked = await one(a);
    if (parked.state !== "wait" || !(parked.start! > parked.since)) throw new Failed(`отложенный при создании тикет: ${parked.state}, start ${parked.start}`);
    // шаги сессии — заметкой: вопрос тикету другого поста (он держит шаг, пока не ответит человек) и сон своего тикета
    const ask = turn(tool(NEW, { to: PAIR, title: `Вопрос ${tag}`, text: hold("думаю") }), tool(SET, { ticket: a, in: "10m", note: "жду ответа" }), say("отложено"));
    await t.must("ticket.set", { ticket: a, note: ask });
    if ((await one(a)).state !== "wait") throw new Failed("заметка разбудила спящий тикет");
    await t.must("ticket.set", { ticket: a, resume: true });
    const c = await make(DESK, "Следующий", { text: done("следующий сдан") });
    await reach(a, "сессия усыпила свой тикет", (x) => x.state === "wait" && !!x.start && (x.notes ?? []).some((n) => n.by === desk && n.text === "жду ответа"));
    const q = (await all()).find((x) => x.parent === a);
    if (!q) throw new Failed(`тикета, заведённого с шага ${a}, нет`);
    mine(q.id);
    // место свободно: следующий тикет очереди сдан той же сессией, пока первый спит
    const next = await reach(c, "следующий тикет сдан", (x) => x.state === "done");
    if (verdict(next)?.by !== desk) throw new Failed(`следующий сдала ${verdict(next)?.by}`);
    // ответ на вопрос: итог ложится заметкой в спящий тикет и его не будит; шаги сессии — в заметке ответа
    await reach(q.id, "вопрос в работе", (x) => x.state === "work");
    await human(q.id, done("итог получен", a));
    const told = (x: Ticket) => (x.notes ?? []).some((n) => n.by === ".factory" && n.text.startsWith(`${q.id} сдан:`));
    await reach(a, "итог вопроса — заметкой в спящий тикет", (x) => x.state === "wait" && told(x));
    await t.must("ticket.set", { ticket: a, resume: true });
    const back = await reach(a, "разбуженный тикет сдан своей сессией", (x) => x.state === "done");
    if (verdict(back)?.by !== desk || verdict(back)?.text !== "итог получен") throw new Failed(`тикет вернулся не так: ${JSON.stringify(back.notes!.map((n) => [n.by, n.verdict, n.text.slice(0, 40)]))}`);
    return `${a}: заметка не разбудила, resume — да; ${desk} завела ${q.id}, усыпила свой тикет и сдала ${c}; итог ${q.id} лёг в спящий, resume вернул его ей же`;
  });

  await t.step("заметки: «сдал» с непрочитанной заметкой не закрывает тикет; повторный «сдал» принят", async () => {
    const { url } = await t.must("hook.url", { project: PROJECT, name: GATE });
    const key = "queue-" + tag;
    // второе событие с тем же ключом сессия шлёт сама, посреди своего хода: оно ложится заметкой в её тикет в работе — от имени входа, не её
    const again = `node -e "fetch(process.argv[1],{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:process.argv[2],text:'second'})}).then(r=>process.exit(r.status===202?0:1))" ${url} ${key}`;
    // «сдал» с отказом — последний вызов хода; фоновая работа до него держит тикет в работе без напоминания: ход кончается, тикет у сессии
    const steps = turn(tool("Bash", { command: "sleep 600", run_in_background: true }), tool("Bash", { command: again }), tool(SET, { ticket: "{id}", verdict: "done", note: "первый" }), say("отказано"));
    const res = await t.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, text: steps }) });
    const got = (await res.json()) as { id?: string; error?: string; why?: string };
    if (res.status !== 202 || !got.id) throw new Failed(`событие не принято: ${res.status} ${got.error ?? ""} ${got.why ?? ""}`);
    const e = mine(got.id);
    // первый «сдал» отклонён: отказ unread с текстом заметки входа — в записи результата вызова; тикет остался в работе у той же сессии
    await busy(e);
    const post = owned.get(desk);
    const first = answerOf((await post.after(e)).records, "ticket_set");
    if (!first.refused || !first.text.includes("unread") || !first.text.includes("second")) throw new Failed(`первый «сдал» не отказан заметкой входа: ${first.text.slice(0, 300)}`);
    const kept = await one(e);
    if (kept.state !== "work" || kept.session !== desk || (kept.notes ?? []).some((n) => n.verdict)) throw new Failed(`после отказа тикет — ${kept.state}${kept.session ? ` у ${kept.session}` : ""}, вердиктов ${(kept.notes ?? []).filter((n) => n.verdict).length}`);
    // повторный «сдал» — следующим ходом той же сессии: заметку она уже видела
    const second = answerOf((await post.turn(done("второй", e))).records, "ticket_set");
    if (second.refused) throw new Failed(`повторный «сдал» не принят: ${second.text.slice(0, 300)}`);
    const closed = await reach(e, "повторный «сдал» принят", (x) => x.state === "done");
    const notes = closed.notes ?? [];
    // отказ вердикта не записал: вердикт у тикета один — принятый
    if (verdict(closed)?.by !== desk || verdict(closed)?.text !== "второй" || notes.filter((n) => n.verdict).length !== 1 || !notes.some((n) => n.by === ".hooks" && n.text === "second")) throw new Failed(`вердикт не тот: ${JSON.stringify(notes.map((n) => [n.by, n.verdict, n.text.slice(0, 30)]))}`);
    return `${e}: первый «сдал» — отказ unread с заметкой входа, тикет в работе; «сдал» следующим ходом принят`;
  });

  await t.step("слияние PR: «сдал» поста, который сдаёт работу PR, с открытым PR в заметке отказан; со слитым — принят", async () => {
    // «сдал» с отказом — последний вызов хода; фоновая работа до него держит тикет в работе без напоминания
    const e = await make(DESK, "Работа с PR", { text: turn(tool("Bash", { command: "sleep 600", run_in_background: true }), tool(SET, { ticket: "{id}", verdict: "done", note: `PR #${PR_OPEN} открыт` }), say("отказано")) });
    await busy(e);
    const post = owned.get(desk);
    const first = answerOf((await post.after(e)).records, "ticket_set");
    if (!first.refused || !first.text.includes("not_merged") || !first.text.includes(`PR #${PR_OPEN} не слит`)) throw new Failed(`«сдал» с открытым PR не отказан: ${first.text.slice(0, 300)}`);
    const kept = await one(e);
    if (kept.state !== "work" || kept.session !== desk || (kept.notes ?? []).some((n) => n.verdict)) throw new Failed(`после отказа тикет — ${kept.state}${kept.session ? ` у ${kept.session}` : ""}`);
    const second = answerOf((await post.turn(done(`PR #${PR_MERGED} слит`, e))).records, "ticket_set");
    if (second.refused) throw new Failed(`«сдал» со слитым PR не принят: ${second.text.slice(0, 300)}`);
    await reach(e, "«сдал» со слитым PR принят", (x) => x.state === "done");
    return `${e}: PR #${PR_OPEN} открыт — отказ not_merged, тикет в работе; PR #${PR_MERGED} слит — сдан`;
  });

  await t.step("ожидание тикета: сессия усыпляет свой тикет до итога чужого и берёт следующий; итог будит спящий — он идёт той же сессии", async () => {
    // B ведёт «Стол», не сдавая; одна сессия «Двоих» занята — тикеты поста берёт только вторая
    const b = await make(DESK, "Ожидаемый", { text: hold("занята") });
    await reach(b, `тикет ${b} у стола`, (x) => x.state === "work" && x.session === desk);
    const f = await make(PAIR, "Занятая", { text: hold("занята") });
    const filler = await busy(f);
    const a = await make(PAIR, "Ждёт", { text: LATER, in: "1h" });
    await t.must("ticket.set", { ticket: a, resume: true, note: turn(tool(SET, { ticket: a, after: [b], note: "жду " + b }), say("уснул")) });
    const slept = await reach(a, `тикет ${a} спит до итога ${b}`, (x) => x.state === "wait" && !x.session && !!x.after?.includes(b) && (x.notes ?? []).some((n) => n.text === "жду " + b));
    const y = slept.notes!.find((n) => n.text === "жду " + b)!.by;
    if (y === filler.session || !y.startsWith(PAIR)) throw new Failed(`усыпила ${y}, а свободна была не занятая ${filler.session}`);
    // место свободно: следующий тикет поста берёт та же сессия
    const c = await make(PAIR, "После сна", { text: done("следующий сдан") });
    const next = await reach(c, "следующий тикет сдан", (x) => x.state === "done");
    if (verdict(next)?.by !== y) throw new Failed(`следующий сдала ${verdict(next)?.by}, а свободна ${y}`);
    // «Стол» сдаёт B: итог B ложится заметкой в спящий тикет и будит его; шаги сессии — в итоге B, другого пути к ним у неё нет
    await t.must("message", { to: desk, text: done(done("A сдан", a), b) });
    const woke = await reach(a, "проснувшийся тикет сдан", (x) => x.state === "done");
    const told = woke.notes!.some((n) => n.by === ".factory" && n.text.startsWith(`${b} сдан:`));
    if (verdict(woke)?.by !== y || verdict(woke)?.text !== "A сдан" || !told) throw new Failed(`проснулся не так: ${JSON.stringify(woke.notes!.map((n) => [n.by, n.verdict, n.text.slice(0, 40)]))}`);
    await human(f);
    return `${y} усыпила ${a} до итога ${b} и сдала ${c}; «${DESK}» сдал ${b} — ${a} вернулся ${y} с итогом и сдан`;
  });

  await t.step("срочный впереди: у занятого поста срочный тикет идёт раньше двух старших", async () => {
    const d0 = await make(DESK, "Занят стол", { text: hold("занята") });
    await busy(d0);
    const n1 = await make(DESK, "Обычный · 1", { text: done("обычный 1") }), n2 = await make(DESK, "Обычный · 2", { text: done("обычный 2") });
    const u = await make(DESK, "Срочный", { text: done("срочный"), first: true });
    let seen = "";
    await t.wait("очередь стола: в работе 1, ждут 3, срочный — первым", async () => {
      const row = (await all()).find((x) => x.id === u);
      const load = (await factory()).load[DESK];
      seen = JSON.stringify({ first: row?.first, state: row?.state, load });
      return !!row?.first && row.state === "ready" && load.work === 1 && load.ready === 3 && load.first === 1 && load.oldest >= 0;
    }, () => seen);
    await human(d0);
    const got = await Promise.all([u, n1, n2].map((id) => reach(id, `тикет ${id} сдан`, (x) => x.state === "done")));
    const at = got.map((x) => verdict(x)!);
    if (at.some((v) => v.by !== desk) || !(at[0]!.at < at[1]!.at && at[1]!.at < at[2]!.at)) throw new Failed(`порядок сдачи: ${JSON.stringify(got.map((x, i) => [x.id, at[i]!.by, at[i]!.at]))}`);
    return `очередь стола: в работе 1, ждут 3, срочных 1; сдано по порядку ${u} (срочный), ${n1}, ${n2}`;
  });

  const lane = () => `${LANE}@${machine}`;
  /** Строки журнала машины о тикетах сессии: «дан», «напомнила», «встал». */
  const workLines = async (callsign: string): Promise<{ kind?: string; why?: string }[]> =>
    ((await t.must("machine.journal", { to: "@" + machine, part: "host", limit: 400 })).lines as { msg: string; kind?: string; callsign?: string; why?: string }[]).filter((l) => l.msg === "work" && l.callsign === callsign);

  await t.step("конец хода: ход без вердикта — напоминание, снова — «стоп»; тикет идёт надзирателю; после возврата он у той же сессии, второй «стоп» ждёт человека", async () => {
    const x = await make(LANE, "Ход без вердикта", { key: "turn-" + tag, text: quit("жду") });
    /** Тикет встал от платформы n раз: столько заметок «стоп» с её причиной. */
    const fallen = (n: number) => {
      let last: Ticket | undefined;
      return t.wait(`тикет ${x} встал от платформы, раз ${n}`, async () => {
        adopt();
        last = await one(x);
        return last.state === "stop" && (last.notes ?? []).filter((m) => m.verdict === "stop" && m.text.startsWith("ход кончился без вердикта")).length === n && last;
      }, () => (last ? `тикет ${last.state}${last.why ? `: ${last.why}` : ""}` : "тикета нет")) as Promise<Ticket>;
    };
    const first = await fallen(1);
    const who = first.session;
    if (who !== lane() || !String(first.why).startsWith("ход кончился без вердикта")) throw new Failed(`встал не так: ${JSON.stringify({ session: first.session, why: first.why })}`);
    // машина сначала напомнила, потом поставила «стоп»
    let kinds: (string | undefined)[] = [];
    await t.wait(`строки машины о тикете ${x}: напомнила и поставила «стоп»`, async () => {
      kinds = (await workLines(lane())).filter((l) => String(l.why).includes(x)).map((l) => l.kind);
      return kinds.includes("reminded") && kinds.includes("stopped");
    }, () => `строки машины о тикете: ${kinds.join(", ") || "нет"}`);
    // надзирателю — тикет правила stop с номером вставшего в ключе; пока он открыт, вставший человека не ждёт.
    // Служба заводит его следом за записью «стопа», в том же запросе: «стоп» уже виден, а тикета надзирателя ещё может не быть — ждём его
    let watch: Ticket[] = [];
    await t.wait(`тикет надзирателю о ${x}`, async () => (watch = (await all()).filter((o) => o.on === "stop" && o.key === x)).length > 0, () => "тикетов надзирателю нет");
    if (watch.length !== 1 || watch[0]!.to !== WATCH) throw new Failed(`тикетов надзирателю о ${x}: ${JSON.stringify(watch.map((o) => [o.id, o.to, o.state]))}`);
    const o = mine(watch[0]!.id);
    await reach(o, "надзиратель разобрал свой тикет", (y) => y.state === "done");
    // возврат: тикет идёт той же сессии; ход снова без вердикта — второй «стоп» надзирателю не идёт, тикет ждёт человека
    await t.must("ticket.set", { ticket: x, resume: true, note: "возвращён проверкой" });
    const second = await fallen(2);
    await t.wait(`тикет ${x} ждёт человека`, async () => (await all()).find((y) => y.id === x)?.human === true, () => "отметки «ждёт человека» в строке тикета нет");
    const again = (await all()).filter((y) => y.on === "stop" && y.key === x);
    if (second.session !== who || again.length !== 1) throw new Failed(`второй «стоп»: ${JSON.stringify({ session: second.session, watch: again.length })}`);
    return `${x}: напоминание и «стоп» у ${who}; надзирателю ${o}; после возврата — та же сессия, второй «стоп» ждёт человека`;
  });

  await t.step("предмет: тикет того же предмета — в тот же разговор, перед тикетом другого предмета разговор начинается заново", async () => {
    const a = "place-a-" + tag, b = "place-b-" + tag;
    const ids: string[] = [];
    // по одному: следующий заводится, когда прошлый сдан, — порядок выдачи задан
    for (const [title, key] of [["Предмет А · 1", a], ["Предмет А · 2", a], ["Предмет Б · 1", b]] as const) {
      const id = await make(LANE, title, { key, text: done("срез сдан") });
      const closed = await reach(id, `тикет ${id} сдан`, (y) => y.state === "done");
      if (verdict(closed)?.by !== lane()) throw new Failed(`${id} сдала ${verdict(closed)?.by}`);
      ids.push(id);
    }
    // что сделала машина на границе, говорит её строка «дан»: «разговор заново» — была очистка
    let given: { kind?: string; why?: string }[] = [];
    await t.wait("строки «дан» машины о трёх тикетах", async () => {
      given = (await workLines(lane())).filter((l) => l.kind === "given");
      return ids.every((id) => given.some((g) => String(g.why).includes(id)));
    }, () => `строк «дан»: ${given.length}`);
    const fresh = ids.map((id) => String(given.find((g) => String(g.why).includes(id))!.why).includes("разговор заново"));
    if (fresh.join() !== "true,false,true") throw new Failed(`очистка перед тикетами: ${fresh.join(", ")} — ждали да, нет, да`);
    // все тикеты предмета — одним списком
    const same = ((await t.must("ticket.list", { project: PROJECT, key: a })).tickets as Ticket[]).map((y) => y.id).sort();
    if (same.join() !== [ids[0], ids[1]].sort().join()) throw new Failed(`тикеты предмета ${a}: ${same.join(", ")}`);
    return `${ids[0]} — разговор заново, ${ids[1]} того же предмета — продолжен, ${ids[2]} другого предмета — заново; по ключу отдано ${same.length}`;
  });

  await t.step("уборка сессии: определение без второй сессии поста — она остановлена, её тикет в очереди поста и уходит первой", async () => {
    const first = `${PAIR}@${machine}`, second = `${PAIR}-2@${machine}`;
    const g1 = await make(PAIR, "Уборка · 1", { text: hold("занята") }), g2 = await make(PAIR, "Уборка · 2", { text: hold("занята") });
    const held = await Promise.all([g1, g2].map(busy));
    const gone = held.find((x) => x.session === second), stays = held.find((x) => x.session === first);
    if (!gone || !stays) throw new Failed(`тикеты ведут не обе сессии поста: ${held.map((x) => x.session).join(", ")}`);
    // определение с постом на одну сессию лежит в соседней папке кусочка: проверка в репозиторий не пишет — его в это время правят соседи
    const r = await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER_ONE}` });
    if (r.closed.length !== 1 || r.closed[0] !== second || r.failed.length || (await factory()).def.posts[PAIR].size !== 1) throw new Failed(`применено не то: ${JSON.stringify({ commit: r.commit, closed: r.closed, failed: r.failed })}`);
    // первая сессия занята — тикет ушедшей ждёт в очереди поста
    await reach(gone.id, `тикет ${gone.id} ушедшей сессии — в очереди поста`, (y) => y.state === "ready" && !y.session);
    await human(stays.id);
    await reach(gone.id, `тикет ${gone.id} взяла ${first}`, (x) => x.state === "work" && x.session === first);
    await human(gone.id);
    // определение — как было: повторный прогон начинается с поста на две сессии
    const r2 = await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    const back = (await factory()).def.posts[PAIR].size;
    if (r2.closed.length || r2.failed.length || back !== PAIR_SIZE) throw new Failed(`определение не вернулось: ${JSON.stringify({ commit: r2.commit, size: back, closed: r2.closed, failed: r2.failed })}`);
    return `определение на одну сессию: закрыта ${second}, её ${gone.id} — в очереди, взяла ${first}; прежнее определение — снова ${PAIR_SIZE} сессии`;
  });
});
