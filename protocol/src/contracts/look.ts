// Договор «глаза»: сессия видит страницу своего проекта картинкой — такой, какой её видит человек.
import { z } from "zod";
import { request } from "../define.ts";

/** Снимок настоящей страницы. Данные она получает с правами того, кто просит, и только чтение: пропуска у браузера нет, на запросы страницы отвечают сами службы.
 *  Об устройстве страницы запрос не знает: её называют адресом, а нажатие — словами, которые на ней написаны. screens — сколько у неё экранов: вниз, а у листа карты, который возят, 1 — как открылся, дальше куски слева направо и сверху вниз; часы на снимке — UTC. */
export const pageLook = request("page.look", {
  owner: "look", target: "service", reads: true, hidden: ["project"],
  tool: "Увидеть страницу своего проекта, как человек: картинкой. path: пусто — карта, «?at=system/sessions», «deeds», «docs/page/имя»; phone, dark — телефон, тёмная тема; press — нажать сперва то, что так названо; screen — который экран. Бери, изменив рисунок или запись: не легло ли одно на другое. unread в ответе — чего страница не дождалась: на снимке этого нет, повтори.",
  example: { path: "?at=system/sessions", phone: true },
  input: z.object({
    project: z.string().optional(), path: z.string().refine((p) => !p.includes(".."), "без «..»").optional(),
    phone: z.boolean().optional(), dark: z.boolean().optional(), press: z.string().optional(), screen: z.number().optional(),
  }),
  output: z.object({ files: z.array(z.object({ name: z.string(), base64: z.string() })), screens: z.number(), unread: z.array(z.string()).optional() }),
});
