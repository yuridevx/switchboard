// Живая проверка «переписка с человеком»: node tools/fleet/live-rooms.mjs [флот] [устройство] [машина]
// Одна цепочка целиком: сессия спросила человека → бот прислал вопрос с кнопками в его чат → человек нажал → ответ дошёл до сессии, ход пошёл
// дальше. Звенья — привязку, темы, группы, отказы, кому уходит вопрос и итог — держат тесты служб (reach.test) и Host (chat.test, plan-chat.test).
// Человека играет двойник Telegram коробки (SB2_TG_HUMAN — его адрес); настоящий Telegram вживую не проверяет никто.
// Идёт одна: бот — общий для флота. Человек проверки не должен быть на связи страницей — иначе вопрос в чат не уходит: список запускает её с
// SB2_AWAY=1 — обвязка не открывает соединение картины и читает строки запросом.
import { answerOf, check, Failed, TOOLS } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

await check(async (t) => {
  const HUMAN = process.env.SB2_TG_HUMAN;
  if (!HUMAN) throw new Failed("нужен SB2_TG_HUMAN — адрес двойника Telegram: его ставит флот в коробке");
  /** Личный чат: номер чата — номер человека; свой у каждого прогона — от метки проверки. */
  const chat = 700_000 + (parseInt(t.tag, 16) % 99_999);
  const human = async (path, body) => {
    const r = await t.fetch(HUMAN + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat, ...body }) } : {}), j = await r.json();
    if (!r.ok) throw new Failed(`двойник Telegram: ${j.error ?? r.status}`);
    return j;
  };
  /** Вызов бота, для которого fits верно. */
  const did = (what, fits) => t.wait(what, async () => (await human("/human/calls")).calls.find(fits));

  await t.step("вопрос сессии пришёл человеку в чат кнопками; он нажал — ответ дошёл до сессии, ход пошёл дальше, кнопки сняты", async () => {
    // привязанный чат — устройство человека на флоте: убрать при любом исходе
    t.defer(`чат tg${chat}`, (go) => go("reach.remove", { device: `tg${chat}` }));
    await human("/human/message", { text: `/start ${(await t.must("reach.telegram", {})).code}` });
    await did("ответ бота «Привязано»", (c) => c.method === "sendMessage" && c.body.chat_id === chat && c.body.text.startsWith("Привязано"));
    const s = await t.session({ name: "tg" }), question = TOOLS.question("Какой цвет?", ["Красный", "Синий"]);
    // ход встаёт на вопросе: его итог придёт после ответа человека
    const uuid = await s.send(turn(question, say("выбрано")));
    const asked = await did("сообщение бота с кнопками", (c) => c.method === "sendMessage" && c.body.chat_id === chat && c.body.reply_markup?.inline_keyboard?.length);
    const labels = asked.body.reply_markup.inline_keyboard.flat().map((b) => b.text).join();
    if (labels !== "Красный,Синий") throw new Failed("кнопки: " + labels);
    await human("/human/press", { message: asked.message, label: "Синий" });
    // что выбрал человек, вернул инструмент вопроса: запись его результата в разговоре
    const picked = answerOf((await s.ended(uuid)).records, question.tool);
    if (picked.refused || !picked.text.includes("Синий")) throw new Failed(`вопрос вернул не выбранный вариант: ${picked.text.slice(0, 80)}`);
    await did("бот снял кнопки", (c) => c.method === "editMessageReplyMarkup" && c.body.message_id === asked.message);
    return `${s.callsign}: ${labels} → ${picked.text.replace(/\s+/g, " ").slice(0, 60)}`;
  });
});
