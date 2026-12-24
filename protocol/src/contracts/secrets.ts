// Сейф (secrets): секреты проекта — токены, ключи, пароли, файлы входа. Значение кладёт человек со страницы либо команда на машине из ввода;
// отдаётся оно только пропуску машины и только под один запуск команды (secret.value). Модель видит описание: в инструментах и в записях
// разговора значений нет.
import { Callsign, Done, request, z } from "../define.ts";

/** Имя секрета в проекте: им его называют инструмент, команда и страница. */
export const SecretName = z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/, "имя секрета — строчные латинские буквы, цифры и дефис: cloudflare-dns");
/** Переменная окружения, в которой секрет приходит команде. */
export const SecretVar = z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, "переменная — заглавные латинские буквы, цифры и подчёркивание: CLOUDFLARE_API_TOKEN");
/** Адрес страницы, где секрет берут: человек нажмёт его, поэтому только https и целиком на виду. */
const Where = z.url({ protocol: /^https$/ });
/** Переменные секрета и слово поля для человека: {"GAME_LOGIN": "Логин", "GAME_PASSWORD": "Пароль"}. */
const Vars = z.record(SecretVar, z.string().min(1).max(40)).refine((v) => { const n = Object.keys(v).length; return n > 0 && n < 7; }, "переменных — от одной до шести");
const About = z.string().min(1).max(120);
/** Кто и когда. */
const Mark = z.object({ by: z.string(), at: z.number() });

/** Строка сейфа — одна на все ответы. put — лежит; ask — просят; no — человек не дал. И лежит, и просят — прежний не подошёл (bad). */
export const SecretRow = z.object({
  project: z.string(), name: SecretName,
  /** что это — словами человека: по ним его узнают через месяц */ about: About,
  /** в чём он приходит команде */ vars: Vars,
  /** где его берут и меняют */ where: Where.optional(),
  put: Mark.optional(),
  ask: Mark.extend({ by: Callsign, why: z.string(), without: z.string(), bad: z.string().optional() }).optional(),
  no: Mark.extend({ why: z.string().optional() }).optional(),
  /** ссылка на секрет другого проекта этого человека: значение и срок — его; сменили или убрали там — так и здесь */ same: z.object({ project: z.string(), name: SecretName }).optional(),
  /** до какого часа действует, мс — если это знают */ until: z.number().optional(),
  /** последние пять запусков, новые первыми */ used: z.array(Mark.extend({ run: z.string() })).optional(),
});
export type SecretRow = z.infer<typeof SecretRow>;

/** Попросить секрет у человека. Не ждёт: просьба лежит карточкой в ленте и в сейфе, положенный секрет придёт сессии новостью. */
export const secretAsk = request("secret.ask", {
  owner: "secrets", target: "service",
  tool: "Попросить у человека секрет: токен, ключ, пароль, файл входа. Бери всегда, когда нужен секрет: сообщение остаётся в истории, и его читают другие сессии. Значения ты не увидишь: человек вводит его в закрытое поле, а твоя команда получает его переменной — `sb secret run имя -- 'curl -H \"Authorization: Bearer $X\" …'` (кавычки одинарные: переменную раскроет запущенная оболочка, а не твоя). В выводе команды на месте значения стоит •••: прятать его самой не нужно. " +
    "name — имя; about — что это и с какими правами, словами человека; vars — переменные, которые ждёт программа, и слово поля для человека; у входа их две: {\"GAME_LOGIN\": \"Логин\", \"GAME_PASSWORD\": \"Пароль\"}; why — зачем; without — что сделаешь без него: ход его не ждёт; where — адрес страницы, где его берут. " +
    "Ответ сразу, строкой сейфа: put — лежит, бери; ask — просьба у человека: новость придёт той, кто просила первой (ask.by), а ты делай without; no — человек не дал, вот его слова. Лежащий не подошёл (сервис ответил 401) или прошёл текстом — та же просьба с bad: что случилось. Выпустил ключ сам — положи трубой: `… | sb secret put имя --about \"что это\" --var ПЕРЕМЕННАЯ`.",
  example: { name: "cloudflare-dns", about: "Токен Cloudflare: правка DNS зоны example.com", vars: { CLOUDFLARE_API_TOKEN: "Токен" }, why: "завести адрес для проверки выкладки", without: "выложу на служебный адрес", where: "https://dash.cloudflare.com/profile/api-tokens" },
  input: z.object({ name: SecretName, about: About, vars: Vars, why: z.string().min(1).max(200), without: z.string().min(1).max(200), where: Where.optional(), bad: z.string().min(1).max(200).optional() }),
  output: SecretRow,
});

/** Что лежит в сейфе и чего просят. Значений нет ни в одном поле. */
export const secretList = request("secret.list", {
  owner: "secrets", target: "service", reads: true,
  tool: "Сейф проекта: какие секреты есть — имя, что это (about), переменные (vars), где берут (where), до какого часа действует (until), кто запускал (used); ask — ждёт человека, no — человек не дал. Значений нет. Бери перед работой с внешней службой. Запуск с секретом: `sb secret run имя -- команда`, в выводе на месте значения •••: прятать его самой не нужно; программе нужен файл — `--file ПЕРЕМЕННАЯ`. Нет нужного — secret_ask.",
  example: {},
  /** project не назван: сессии — её проект, человеку — все его проекты */
  input: z.object({ project: z.string().optional() }), output: z.object({ secrets: z.array(SecretRow) }),
});

/** Положить, сменить или поправить описание (без values). Не инструмент: значение через модель не идёт. Новому секрету нужны about и vars.
 *  Без name — ключ, пришедший сообщением: имя даёт сейф, а не названные about и vars — тоже; то же значение уже лежит — отвечает его именем. Положенное человеком — значение, слова и
 *  адрес — меняет только он, срок — любая сессия проекта; same ставит только человек. */
export const secretPut = request("secret.put", {
  owner: "secrets", target: "service", secret: ["values"],
  input: z.object({
    project: z.string().optional(), name: SecretName.optional(), values: z.record(SecretVar, z.string().min(1).max(64_000)).optional(), same: SecretRow.shape.same,
    about: About.optional(), vars: Vars.optional(), where: Where.optional(), until: z.number().nullable().optional(),
  }),
  output: z.object({ name: SecretName }),
});

/** «Не дам»: просьба снята, просившей — новость со словами человека, и второй раз того же не просят, пока значение не положат. */
export const secretDeny = request("secret.deny", {
  owner: "secrets", target: "service", deviceOnly: true,
  input: z.object({ project: z.string(), name: SecretName, why: z.string().min(1).max(200).optional() }), output: Done,
});

/** Убрать секрет вместе с просьбой о нём. Сессия — положенный сессиями, человек — любой. */
export const secretRemove = request("secret.remove", {
  owner: "secrets", target: "service",
  input: z.object({ project: z.string().optional(), name: SecretName }), output: Done,
});

/** Значения — под один запуск. Спросил пропуск машины с позывным — секреты проекта этой сессии; без позывного — названного проекта, чья сессия стоит на
 *  машине. run — что запускают: первое слово команды и её подкоманда, без аргументов. Устройству человека служба отказывает. Пометки machineOnly нет:
 *  с позывным спросивший — сессия, и вход её бы не пустил, — вид пропуска сверяет сама служба. */
export const secretValue = request("secret.value", {
  owner: "secrets", target: "service",
  input: z.object({ project: z.string().optional(), names: z.array(SecretName).min(1), run: z.string().max(80) }),
  output: z.object({ secrets: z.array(z.object({ name: SecretName, values: z.record(SecretVar, z.string()) })) }),
});
