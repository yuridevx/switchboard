// Договор «глаза»: сессия видит страницу своего проекта картинкой — такой, какой её видит человек.
import { z } from "zod";
import { request } from "../define.ts";

/** Снимок настоящей страницы. Данные она получает с правами того, кто просит, и только чтение: пропуска у браузера нет, на запросы страницы отвечают сами службы.
 *  Об устройстве страницы запрос не знает: её называют адресом, а нажатие — словами, которые на ней написаны. screens — сколько экранов у неё по высоте; часы на снимке — UTC. */
export const pageLook = request("page.look", {
  owner: "look", target: "service", reads: true,
  tool: "Увидеть страницу своего проекта глазами, как человек: ответ — картинка. path: пусто — карта, «?at=system/sessions» — её область, «deeds», «boards», «docs/page/имя». phone, dark — телефон, тёмная тема; press — нажать сперва то, что так названо; screen — который экран сверху. Бери, изменив рисунок, запись или место: не легло ли одно на другое.",
  example: { path: "?at=system/sessions", phone: true },
  input: z.object({
    project: z.string().optional(), path: z.string().max(300).refine((p) => !p.includes(".."), "без «..»").optional(),
    phone: z.boolean().optional(), dark: z.boolean().optional(), press: z.string().min(1).optional(), screen: z.number().int().min(1).optional(),
  }),
  output: z.object({ files: z.array(z.object({ name: z.string(), base64: z.string() })), screens: z.number() }),
});
