// Связь с людьми (reach): устройства и уведомления.
import { Callsign, Done, Empty, Person, request, z } from "../define.ts";

/** endpoint — адрес подписки браузера у записи пуша: устройство сверяет по нему, что служба пишет на его нынешнюю подписку. */
export const DeviceRow = z.object({ id: z.string(), kind: z.enum(["webpush", "telegram"]), label: z.string().optional(), at: z.number(), kid: z.string().optional(), endpoint: z.string().optional() });
export type DeviceRow = z.infer<typeof DeviceRow>;
/** Позвать человека: служба сама смотрит, на связи ли он; на связи — не шлёт. */
export const reachSend = request("reach.send", {
  owner: "reach", target: "service",
  tool: "Написать человеку флота. Бери, когда нужен человек: вопрос, новость, просьба; обычный ответ он видит в ленте сессии и так. to — человек вида ~a@b.c, title — заголовок, text — сообщение. Уйдёт на его телефон и в Telegram, если страница у него не открыта; force — слать в любом случае. Ответ человека из Telegram придёт в твою сессию. Ответ: devices — устройства, принявшие сообщение (пусто — не ушло никуда), online — открыта ли у него страница.", example: {"to":"~a@b.c","title":"Нужен доступ","text":"Не могу зайти на стенд: какой адрес?"},
  input: z.object({ to: Person, title: z.string(), text: z.string(), callsign: Callsign.optional(), kind: z.enum(["ask", "done", "failed", "message", "alert"]).optional(), force: z.boolean().optional(), /** номер вопроса и подписи вариантов: ответ кнопками */ ask: z.string().optional(), options: z.array(z.string()).optional() }),
  /** devices — устройства, принявшие сообщение: у подписки браузера — её служба пушей приняла пуш */
  output: z.object({ online: z.boolean(), devices: z.array(z.string()) }),
});
export const reachKey = request("reach.key", { owner: "reach", target: "service", input: Empty, output: z.object({ key: z.string() }) });
export const reachSubscribe = request("reach.subscribe", {
  owner: "reach", target: "service",
  input: z.object({ kind: z.literal("webpush"), endpoint: z.string(), p256dh: z.string(), auth: z.string(), label: z.string().optional() }), output: z.object({ id: z.string() }),
});
export const reachDevices = request("reach.devices", { owner: "reach", target: "service", input: Empty, output: z.object({ devices: z.array(DeviceRow) }) });
/** device — номер устройства из reach.devices. Поле id здесь не работает: это имя занято конвертом кадра. */
export const reachRemove = request("reach.remove", { owner: "reach", target: "service", input: z.object({ device: z.string() }), output: Done });
/** Код привязки чата Telegram: человек шлёт его боту, чат становится его устройством. */
export const reachTelegram = request("reach.telegram", { owner: "reach", target: "service", input: Empty, output: z.object({ code: z.string(), bot: z.string() }) });
/** Бот Telegram флота: токен хранится в записях флота, вебхук ставится на адрес этого флота. token null — отключить. Без полей — состояние. */
export const reachBot = request("reach.bot", {
  owner: "reach", target: "service", admin: true,
  input: z.object({ token: z.string().nullable().optional() }),
  output: z.object({ bot: z.string().optional(), on: z.boolean() }),
});
