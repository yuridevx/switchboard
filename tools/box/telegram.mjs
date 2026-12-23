// Telegram для флота в коробке: двойник играет обе стороны. Настоящего Telegram на раннере не получить — нужны аккаунты людей.
//   сторона бота: POST /bot<токен>/<метод> — то, чем службы пользуются в личном чате. Каждый вызов записан.
//   сторона человека — для проверки: POST /human/message {chat, text} — написал; POST /human/press {chat, message, label} — нажал кнопку под
//     сообщением бота; GET /human/calls — что бот сделал, по порядку. Написанное и нажатое уходит службам вебхуком, как от Telegram: с
//     секретом, который службы назвали в setWebhook.
import http from "node:http";
import { listen } from "./double.mjs";

/** Токен бота коробки: его принимает двойник. */
export const TOKEN = "100200300:box-bot-token";

export function serve(port, log = () => {}) {
  let hook = null; // { url, secret }
  let ids = 100; // номера сообщений и вебхуков
  const calls = []; // вызовы бота по порядку
  const update = async (body) => {
    if (!hook) throw new Error("вебхук не поставлен");
    return { status: (await fetch(hook.url, { method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": hook.secret }, body: JSON.stringify({ update_id: ++ids, ...body }), signal: AbortSignal.timeout(30_000) })).status };
  };
  const methods = {
    getMe: () => ({ id: 100200300, is_bot: true, first_name: "Switchboard", username: "switchboard_box_bot" }),
    setWebhook: (b) => ((hook = { url: b.url, secret: b.secret_token }), true),
    sendMessage: (b) => ({ message_id: ++ids, chat: { id: b.chat_id, type: "private" }, text: b.text }),
    answerCallbackQuery: () => true,
    editMessageReplyMarkup: () => true,
  };
  const people = {
    message: (b) => update({ message: { message_id: ++ids, chat: { id: b.chat, type: "private" }, from: { id: b.chat, first_name: "Человек" }, text: b.text } }),
    press(b) {
      const { message, body } = calls.find((c) => c.message === b.message), data = body.reply_markup.inline_keyboard.flat().find((x) => x.text === b.label).callback_data;
      return update({ callback_query: { id: String(++ids), from: { id: b.chat }, message: { message_id: message, chat: { id: b.chat, type: "private" }, reply_markup: body.reply_markup }, data } });
    },
  };
  const server = http.createServer((req, res) => {
    let raw = "";
    // поток — текстом: буква на стыке кусков тела не рвётся
    req.setEncoding("utf8");
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const send = (status, value) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const body = raw ? JSON.parse(raw) : {}, [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(req.url) ?? [], act = /^\/human\/(\w+)$/.exec(req.url)?.[1];
      try {
        if (act === "calls") return send(200, { calls });
        if (act) return send(200, await people[act](body));
      } catch (e) {
        return send(502, { error: String(e.message ?? e) });
      }
      if (token !== TOKEN) return send(401, { ok: false, error_code: 401, description: "Unauthorized" });
      if (!methods[method]) return send(404, { ok: false, error_code: 404, description: `Not Found: method ${method}` });
      const result = methods[method](body);
      calls.push({ method, body, ...(result.message_id ? { message: result.message_id } : {}) });
      log(`бот: ${method} ${JSON.stringify(body).slice(0, 120)}`);
      send(200, { ok: true, result });
    });
  });
  return listen(server, port);
}
