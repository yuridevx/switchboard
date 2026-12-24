// Сайты (sites).
import { Callsign, request, SiteName, z } from "../define.ts";
import { Note } from "./note.ts";
import { Hash } from "./session.ts";

/** Записать сайт: список «путь → хэш» и настройки. Имя новое — сайту выдаётся адрес (с секретом либо названный в address), имя есть — адрес прежний,
 *  запись заменяется целиком. Зовёт машина после загрузки содержимого; callsign — сессия, которая выкладывает: по ней берётся проект и исполнитель тикетов. */
export const sitesPut = request("sites.put", {
  owner: "sites", target: "service", machineOnly: true,
  input: z.object({
    name: SiteName, address: SiteName.optional(), callsign: Callsign, /** как сайт зовут для человека */ title: z.string().optional(),
    files: z.array(z.object({ path: z.string(), hash: Hash, size: z.number() })),
    commit: z.string().optional(), dirty: z.boolean().optional(), comments: z.boolean().optional(), marks: z.boolean().optional(), feedback: z.string().optional(),
  }),
  /** notes — замечания к страницам сайта глазами человека; выкладка прошла */
  output: z.object({ url: z.string(), notes: z.array(Note) }),
});
/** Сколько страниц читает проверка страниц и какой длины, байты: у операции есть предел, сайт из сотен страниц она не обходит.
 *  Одно правило на выкладку (служба читает страницы из хранилища) и на проверку без выкладки (страницы выбирает машина). */
export const SITE_CHECK = { pages: 10, bytes: 512 * 1024 } as const;
/** Замечания к страницам без выкладки: текст страниц приходит в запросе, служба ничего не записывает. Зовёт машина (site.check).
 *  Длина text — в знаках строки: их не больше, чем байт в файле страницы, и страницу, которую машина взяла по размеру файла, предел не режет. */
export const sitesCheck = request("sites.check", {
  owner: "sites", target: "service", machineOnly: true,
  input: z.object({ callsign: Callsign, pages: z.array(z.object({ path: z.string(), text: z.string().max(SITE_CHECK.bytes) })).max(SITE_CHECK.pages) }),
  output: z.object({ notes: z.array(Note) }),
});
export const siteRemove = request("site.remove", {
  owner: "sites", target: "service",
  tool: "Удалить сайт флота по имени: адрес перестаёт отвечать, база сайта стирается, имя свободно. name — имя, под которым сайт выложен (site_publish). Отказ: no_site — сайта с таким именем во флоте нет.",
  example: { name: "inbox" },
  input: z.object({ name: SiteName }),
  output: z.object({ removed: z.boolean() }),
});
export const siteGet = request("site.get", {
  owner: "sites", target: "service", uses: ["fleet"],
  tool: "Сайт флота по имени: адрес, кто выложил, из какого коммита и кому идут комментарии человека. Бери, чтобы дать человеку ссылку на страницу или узнать, свежая ли она. Сайт из папки проекта в git выкладки не ждёт: docs-<проект> — страницы записей проекта (<место>/<имя>.html — страница записи, тот же путь с .md — её файл текстом), адрес выдаётся этим запросом; сайт из папки sites/<имя> получает адрес с первым коммитом в неё. Отказы: no_site — сайта с таким именем во флоте нет; forbidden — проект не ваш; not_owner — имя docs-<проект> занято сайтом, выложенным папкой.",
  example: { name: "report" }, reads: true,
  input: z.object({ name: SiteName }),
  output: z.object({ url: z.string(), by: z.string(), commit: z.string().optional(), feedback: z.string().optional() }),
});
/** Сайты флота, чьи комментарии человека идут на адрес to (сессии или посту): исполнитель назван сайту (feedback), а не назван —
 *  выложившая сессия. Сайт из папки проекта в git и сайт документов проекта сюда не входят: исполнителя их комментариев выкладка не называет, перевести их нечем.
 *  Спрашивает машина, когда сессия убирает себя: за ушедшей сессией комментарии не дошли бы никому. */
export const siteList = request("site.list", {
  owner: "sites", target: "service", reads: true,
  input: z.object({ to: z.string().min(1) }),
  output: z.object({ sites: z.array(z.object({ name: SiteName })) }),
});
/** Что сессии проекта выложили за последние дни: свежее первым, по строке на сайт. Удалённого сайта здесь нет. */
export const sitesFresh = request("sites.fresh", {
  owner: "sites", target: "service", reads: true,
  input: z.object({ project: z.string() }),
  output: z.object({ sites: z.array(z.object({ name: SiteName, title: z.string().optional(), url: z.string(), by: Callsign, at: z.number() })) }),
});
export const siteDb = request("site.db", {
  owner: "sites", target: "service",
  tool: "Запрос SQL (SQLite) к базе сайта флота. У каждого сайта своя база: её же читает и пишет код страницы функцией sb.db(sql, ...params). Бери, чтобы завести таблицы сайта, наполнить их данными, прочитать то, что записала страница, и комментарии человека: таблица sb_comments (block, el, label, quote, text, ticket, reply — ответ человеку пишешь в reply) и sb_marks (block, seen). name — имя сайта, sql — один запрос, params — значения для знаков «?». Ответ: rows — строки. Отказы: no_site, bad_sql — с текстом ошибки SQLite.",
  example: { name: "inbox", sql: "select id, block, label, quote, text from sb_comments where ticket is null" },
  input: z.object({ name: SiteName, sql: z.string().min(1), params: z.array(z.union([z.string(), z.number(), z.null()])).optional() }),
  output: z.object({ rows: z.array(z.record(z.string(), z.unknown())) }),
});
