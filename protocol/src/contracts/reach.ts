// Связь с людьми (reach): устройства и уведомления.
import { Callsign, Done, Empty, Person, request, z } from "../define.ts";

/** endpoint — адрес подписки браузера у записи пуша: устройство сверяет по нему, что служба пишет на его нынешнюю подписку. */
export const DeviceRow = z.object({ id: z.string(), kind: z.enum(["webpush", "telegram"]), label: z.string().optional(), at: z.number(), kid: z.string().optional(), endpoint: z.string().optional() });
export type DeviceRow = z.infer<typeof DeviceRow>;
/** Позвать человека. Зов машины — «закончила», вопрос — человеку с открытой страницей не уходит: он видит ленту. Сессия пишет человеку запросом message: вход служб ведёт его сюда.
 *  title не назван — имя сессии, которая пишет. */
export const reachSend = request("reach.send", {
  owner: "reach", target: "service",
  input: z.object({ to: Person, title: z.string().optional(), text: z.string(), callsign: Callsign.optional(), kind: z.enum(["ask", "done", "failed", "message", "alert"]).optional(), /** номер вопроса и подписи вариантов: ответ кнопками */ ask: z.string().optional(), options: z.array(z.string()).optional() }),
  /** devices — устройства, принявшие сообщение: у подписки браузера — её служба пушей приняла пуш */
  output: z.object({ online: z.boolean(), devices: z.array(z.string()) }),
});
export const reachKey = request("reach.key", { owner: "reach", target: "service", input: Empty, output: z.object({ key: z.string() }) });
export const reachSubscribe = request("reach.subscribe", {
  owner: "reach", target: "service",
  input: z.object({ endpoint: z.string(), p256dh: z.string(), auth: z.string(), label: z.string().optional() }), output: z.object({ id: z.string() }),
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
