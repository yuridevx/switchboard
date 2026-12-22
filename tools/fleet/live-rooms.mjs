// Живая проверка «переписка с человеком»: node tools/fleet/live-rooms.mjs [флот] [устройство] [машина]
// Личный чат человека с ботом флота: чат привязывается кодом; вопрос сессии приходит кнопками; нажатие отвечает и ход продолжается;
// итог хода приходит в чат; ответ текстом на него уходит сессии. Группа с темами: сообщение о сессии приходит в её тему, постороннему
// отказано, ответ привязанного из темы уходит сессии. Второй человек общего проекта: вопрос его сессии приходит кнопками ему, а не
// первому, и отвечает он сам. Людей играет двойник Telegram коробки (SB2_TG_HUMAN — его адрес).
// Идёт одна: бот — общий для флота. Человек проверки не должен быть на связи страницей — иначе вопрос в чат не уходит:
// список запускает её с SB2_AWAY=1 — обвязка не открывает соединение картины и читает строки запросом.
// Настоящий Telegram вживую не проверяет никто: смену его API эта проверка не увидит.
import { httpTransport, newId } from "@sb/protocol";
import { answerOf, check, Failed, Refused } from "./harness.mjs";
import { say, tool, turn } from "./turn.mjs";

await check(async (t) => {
  const HUMAN = process.env.SB2_TG_HUMAN;
  if (!HUMAN) throw new Failed("нужен SB2_TG_HUMAN — адрес двойника Telegram: его ставит флот в коробке");
  /** Личный чат: номер чата — номер человека, положительный; свой у каждого прогона — от метки проверки. */
  const CHAT = 700_000 + (parseInt(t.tag, 16) % 99_999);
  const human = async (path, body) => {
    const r = await t.fetch(HUMAN + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
    const j = await r.json();
    if (!r.ok) throw new Failed(`двойник Telegram: ${j.error ?? r.status}`);
    return j;
  };
  /** Сколько вызовов бот уже сделал: отметка «после этого». */
  const mark = async () => (await human("/human/calls")).calls.length;
  /** Что бот сделал в чате проверки после n-го вызова. */
  const botDid = async (after = 0, chat = CHAT) => (await human("/human/calls")).calls.filter((c) => c.n > after && (c.body.chat_id === chat || c.method === "answerCallbackQuery"));
  /** Чат привязан кодом: код — человека, чьим пропуском спросили (must); пишет его в чат from. */
  const linked = async (must, chat, from) => {
    const { code } = await must("reach.telegram", {}), after = await mark();
    t.defer(`чат tg${chat}`, () => must("reach.remove", { device: `tg${chat}` }));
    await human("/human/message", { chat, from, text: chat > 0 ? `/start ${code}` : code });
    await t.wait("ответ бота «Привязано»", async () => (await botDid(after, chat)).some((c) => c.method === "sendMessage" && String(c.body.text).startsWith("Привязано")));
  };
  /** Сообщение бота с кнопками в чате. */
  const buttons = (after, chat) => t.wait("сообщение бота с кнопками", async () => (await botDid(after, chat)).find((c) => c.method === "sendMessage" && c.body.reply_markup?.inline_keyboard?.length));
  /** От чьего имени сообщение с этими словами дошло до сессии: адрес из записи входящего. */
  const fromOf = async (x, words) => (await x.records()).findLast((r) => r.kind === "in" && String(r.text).includes(words))?.from;
  const COLOR = tool("AskUserQuestion", { questions: [{ question: "Какой цвет?", header: "Цвет", multiSelect: false, options: [{ label: "Красный", description: "красный цвет" }, { label: "Синий", description: "синий цвет" }] }] });

  await t.step("чат привязан кодом: бот подтвердил, чат — устройство человека", async () => {
    const { code, bot } = await t.must("reach.telegram", {});
    // привязанный чат — устройство человека на флоте: убрать при любом исходе
    t.defer(`чат tg${CHAT}`, (go) => go("reach.remove", { device: `tg${CHAT}` }));
    await human("/human/message", { chat: CHAT, from: CHAT, text: `/start ${code}` });
    const said = await t.wait("ответ бота «Привязано»", async () => (await botDid()).find((c) => c.method === "sendMessage" && String(c.body.text).startsWith("Привязано")));
    await t.wait("чат среди устройств человека", async () => (await t.must("reach.devices", {})).devices.some((d) => d.id === `tg${CHAT}`));
    return `@${bot}: ${said.body.text}`;
  });

  let s, asked, uuid;
  await t.step("вопрос сессии приходит в чат кнопками", async () => {
    s = await t.session({ name: "tg" });
    const before = await mark();
    // ход встаёт на вопросе: его итог придёт после ответа человека — здесь ждём не итог, а сообщение бота
    uuid = await s.send(turn(COLOR, say("выбрано")));
    asked = await buttons(before, CHAT);
    const labels = asked.body.reply_markup.inline_keyboard.flat().map((b) => b.text);
    if (labels.join() !== "Красный,Синий") throw new Failed("кнопки: " + labels.join());
    return `${s.callsign}: «${String(asked.body.text).split("\n")[0]}», кнопки ${labels.join(" · ")}`;
  });

  await t.step("нажатие кнопки отвечает на вопрос: ход продолжается, кнопки сняты", async () => {
    const before = await mark();
    await human("/human/press", { chat: CHAT, from: CHAT, message: asked.message, label: "Синий" });
    // итог именно того хода, который стоял на вопросе
    const reply = await s.ended(uuid);
    // что выбрал человек, вернул инструмент вопроса: запись его результата в ленте
    const picked = answerOf(reply.records, "AskUserQuestion");
    if (picked.refused || !picked.text.includes("Синий")) throw new Failed(`вопрос вернул не выбранный вариант: ${picked.text.slice(0, 80)}`);
    let did = [];
    await t.wait("бот подтвердил нажатие и снял кнопки", async () => {
      did = (await botDid(before)).map((c) => c.method);
      return did.includes("answerCallbackQuery") && did.includes("editMessageReplyMarkup");
    }, () => `бот сделал: ${did.join(", ") || "ничего"}`);
    return `ответ на вопрос: ${picked.text.replace(/\s+/g, " ").slice(0, 60)}`;
  });

  await t.step("итог хода приходит в чат; ответ текстом на него уходит сессии", async () => {
    const done = await t.wait("сообщение бота об итоге", async () => (await botDid()).find((c) => c.method === "sendMessage" && String(c.body.text).includes("закончила") && String(c.body.text).includes(s.callsign)));
    const before = await mark();
    await human("/human/message", { chat: CHAT, from: CHAT, text: turn(say("получено из чата " + t.tag)), reply_to: done.message });
    // сообщение ушло сессии из чата, мимо обвязки: итог хода — за записью человека с этим текстом
    const reply = await s.after("получено из чата");
    if (!reply.has()) throw new Failed(`в ответе сессии нет метки проверки ${t.tag}`);
    // отметку «дошло до машины» бот ставит реакцией на сообщение человека
    const seen = await t.wait("реакция бота на сообщение человека", async () => (await botDid(before)).find((c) => c.method === "setMessageReaction"));
    return `реакция ${seen.body.reaction?.[0]?.emoji}; ход кончен на месте ${reply.end.seq}`;
  });

  /* ===== Группа с темами ===== */
  const GROUP = -CHAT, STRANGER = CHAT + 100_000, owner = (await t.must("whoami", {})).person;
  let thread;
  await t.step("группа с темами: сообщение о сессии приходит в её тему, второе — в ту же", async () => {
    await linked(t.must, GROUP, CHAT);
    const before = await mark(), words = ["тема-1-" + t.tag, "тема-2-" + t.tag];
    for (const text of words) await t.must("reach.send", { to: owner, title: "Проверка темы", text, callsign: s.callsign, force: true });
    const did = await botDid(before, GROUP), topics = did.filter((c) => c.method === "createForumTopic");
    const sent = words.map((w) => did.find((c) => c.method === "sendMessage" && String(c.body.text).includes(w))?.body.message_thread_id);
    if (topics.length !== 1 || topics[0].body.name !== s.callsign || sent.some((x) => x !== topics[0].thread)) throw new Failed(`темы: ${JSON.stringify(topics.map((c) => [c.body.name, c.thread]))}, сообщения ушли в: ${JSON.stringify(sent)}`);
    thread = topics[0].thread;
    return `тема ${thread} «${topics[0].body.name}»`;
  });

  await t.step("посторонний в теме: отказ реакцией 👎, до сессии сообщение не дошло", async () => {
    const before = await mark(), word = "чужой-" + t.tag;
    const { message } = await human("/human/message", { chat: GROUP, from: STRANGER, thread, text: word });
    // реакция — слово самого бота: сообщение разобрано и отклонено; после неё до сессии уже ничего не пойдёт
    const did = await t.wait("реакция бота на сообщение постороннего", async () => (await botDid(before, GROUP)).find((c) => c.method === "setMessageReaction" && c.body.message_id === message));
    const emoji = did.body.reaction?.[0]?.emoji;
    if (emoji !== "👎") throw new Failed(`реакция ${emoji}, ждали 👎`);
    if (JSON.stringify(await s.records()).includes(word)) throw new Failed("сообщение постороннего дошло до сессии");
    return emoji;
  });

  await t.step("ответ привязанного человека в теме уходит сессии, ход отвечает", async () => {
    await human("/human/message", { chat: GROUP, from: CHAT, thread, text: turn(say("получено из темы " + t.tag)) });
    const reply = await s.after("получено из темы");
    if (!reply.has()) throw new Failed(`в ответе сессии нет метки проверки ${t.tag}`);
    const from = await fromOf(s, "получено из темы " + t.tag);
    if (from !== "telegram" + owner) throw new Failed(`сообщение дошло от ${from}, ждали telegram${owner}`);
    return `ход кончен на месте ${reply.end.seq}`;
  });

  /* ===== Второй человек общего проекта ===== */
  const MATE = `~mate${t.tag}@fleet.test`, MATE_CHAT = CHAT + 200_000, PROJECT = `tg${t.tag}`;
  let mate, theirs;
  await t.step("второй человек в общем проекте: вопрос его сессии приходит кнопками ему, а первому — нет", async () => {
    const inv = await t.must("invite", { addr: "cli" + MATE });
    t.defer(`пропуск ${inv.kid}`, (go) => go("revoke", { kid: inv.kid }));
    const wire = httpTransport({ base: t.base, key: (await t.must("redeem", { invite: inv.invite })).key });
    mate = async (type, fields = {}) => {
      const r = await wire.call({ ...fields, type, id: newId("r"), trace: newId("t") });
      if (!r.ok) throw new Refused(type, r.error, r.why);
      return r.result;
    };
    await t.must("project.set", { project: PROJECT, name: PROJECT, members: [owner, MATE] });
    t.defer(`проект ${PROJECT}`, (go) => go("project.remove", { project: PROJECT }));
    await linked(mate, MATE_CHAT, MATE_CHAT);
    const before = await mark(), doc = (await s.row()).spec, name = `mate-${t.tag}`;
    // задачу дал второй человек: вопрос и итог хода идут ему
    const { callsign } = await mate("session.open", { to: "@" + t.machine, spec: { name, cwd: doc.cwd, key: doc.key, model: doc.model, project: PROJECT }, prompt: turn(COLOR, say("выбрано")) });
    theirs = { s: t.own(callsign, doc.cwd), asked: await buttons(before, MATE_CHAT) };
    // барьер: первому человеку следом уходит сообщение, которое доходит всегда; вопрос, уйди он ему, был бы отправлен раньше
    await t.must("reach.send", { to: owner, title: "Проверка", text: "барьер-" + t.tag, force: true });
    const first = [...(await botDid(before)), ...(await botDid(before, GROUP))].filter((c) => c.method === "sendMessage");
    if (!first.some((c) => String(c.body.text).includes("барьер-" + t.tag))) throw new Failed("барьер первому человеку не дошёл");
    if (first.some((c) => c.body.reply_markup)) throw new Failed("вопрос чужой сессии пришёл и первому человеку");
    return `${callsign} → чат второго человека`;
  });

  await t.step("второй человек отвечает кнопкой и текстом: ход идёт, ответ доходит его сессии", async () => {
    const before = await mark();
    await human("/human/press", { chat: MATE_CHAT, from: MATE_CHAT, message: theirs.asked.message, label: "Синий" });
    const picked = answerOf((await theirs.s.ended()).records, "AskUserQuestion");
    if (picked.refused || !picked.text.includes("Синий")) throw new Failed(`вопрос вернул не выбранный вариант: ${picked.text.slice(0, 80)}`);
    const done = await t.wait("итог хода в чате второго человека", async () => (await botDid(before, MATE_CHAT)).find((c) => c.method === "sendMessage" && String(c.body.text).includes(theirs.s.callsign)));
    await human("/human/message", { chat: MATE_CHAT, from: MATE_CHAT, text: turn(say("получено от второго " + t.tag)), reply_to: done.message });
    const reply = await theirs.s.after("получено от второго");
    if (!reply.has()) throw new Failed(`в ответе сессии нет метки проверки ${t.tag}`);
    const from = await fromOf(theirs.s, "получено от второго " + t.tag);
    if (from !== "telegram" + MATE) throw new Failed(`сообщение дошло от ${from}, ждали telegram${MATE}`);
    return `ход кончен на месте ${reply.end.seq}`;
  });
});
