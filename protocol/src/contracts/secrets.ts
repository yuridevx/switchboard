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

/** Секрет в проекте: чей и под каким именем. */
const Of = z.object({ project: z.string(), name: SecretName });

/** Строка сейфа — одна на все ответы. put — лежит; ask — просят; no — человек не дал. И лежит, и просят — прежний не подошёл (bad). */
export const SecretRow = z.object({
  project: z.string(), name: SecretName,
  /** что это — словами человека: по ним его узнают через месяц */ about: About,
  /** в чём он приходит команде */ vars: Vars,
  /** где его берут и меняют */ where: Where.optional(),
  put: Mark.optional(),
  ask: Mark.extend({ by: Callsign, why: z.string(), without: z.string(), bad: z.string().optional() }).optional(),
  no: Mark.optional(),
  /** ссылка на секрет другого проекта: всё, кроме просьбы и отметок, — его; сменили или убрали там — так и здесь. С put — доступ дан, и put говорит, кто и когда; без
   *  put его просят или не дали */ same: Of.optional(),
  /** человеку: каким его проектам этот секрет открыт, под каким именем, кто и когда дал */ given: z.array(Mark.extend(Of.shape)).optional(),
  /** до какого часа действует, мс — если это знают */ until: z.number().optional(),
  /** последние пять запусков, новые первыми */ used: z.array(Mark.extend({ run: z.string() })).optional(),
});
export type SecretRow = z.infer<typeof SecretRow>;

/** Что можно открыть проекту: лежит у другого, сам не ссылка и не истёк. Служба этим отказывает, страница предлагает. */
export const lendable = (s: SecretRow, project: string, now = Date.now()): boolean => s.project !== project && !!s.put && !s.same && (s.until === undefined || s.until > now);
/** Похож ли лежащий на тот, что просят: берут там же или переменные те же. 15 карточек рабочего флота за 24–31 дек. 2026: место узнало шесть повторов из шести, переменные — три. */
export const alike = (a: Pick<SecretRow, "vars" | "where">, b: Pick<SecretRow, "vars" | "where">): boolean =>
  (!!a.where && !!b.where && new URL(a.where).host === new URL(b.where).host) || Object.keys(a.vars).sort().join() === Object.keys(b.vars).sort().join();

/** Попросить секрет у человека. Не ждёт: просьба лежит карточкой в ленте и в сейфе, положенный секрет придёт сессии новостью. */
export const secretAsk = request("secret.ask", {
  owner: "secrets", target: "service",
  tool: "Попросить у человека секрет: токен, ключ, пароль, файл входа. Бери всегда, когда он нужен: сообщение остаётся в истории, и его читают другие сессии. Значения ты не увидишь: человек вводит его в закрытое поле, а твоя команда получает переменной — `sb secret run имя -- 'curl -H \"Authorization: Bearer $X\" …'` (кавычки одинарные: переменную раскроет запущенная оболочка, а не твоя); в её выводе на месте значения •••. name — имя; about — что это и с какими правами, словами человека; vars — переменные программы и подпись поля для человека: {\"GAME_LOGIN\": \"Логин\", \"GAME_PASSWORD\": \"Пароль\"}; why — зачем; without — что сделаешь без него: ход его не ждёт; where — страница, где его берут. Лежит у другого проекта (others в secret_list) — проси доступ, а не новый: same — его project и name, без about и vars; похожий есть, а ты просишь новый — отказ alike назовёт его. Ответ сразу: put — лежит, бери; ask — человека просят: новость придёт той, кто просила первой (ask.by), а ты делай without; no — человек не дал. Лежащий, свой или чужой, не подошёл или прошёл текстом — та же просьба с bad: чем. Выпустил ключ сам — положи трубой: `… | sb secret put имя --about \"что это\" --var ПЕРЕМЕННАЯ`.",
  example: { name: "cloudflare-dns", about: "Токен Cloudflare: правка DNS зоны example.com", vars: { CLOUDFLARE_API_TOKEN: "Токен" }, why: "завести адрес для проверки выкладки", without: "выложу на служебный адрес", where: "https://dash.cloudflare.com/profile/api-tokens" },
  /** about и vars — новому; same — вместо них, where и bad */
  input: z.object({ name: SecretName, about: About.optional(), vars: Vars.optional(), same: Of.optional(), why: z.string().min(1).max(200), without: z.string().min(1).max(200), where: Where.optional(), bad: z.string().min(1).max(200).optional() }),
  output: SecretRow,
});

/** Что лежит в сейфе и чего просят. Значений нет ни в одном поле. */
export const secretList = request("secret.list", {
  owner: "secrets", target: "service", reads: true,
  tool: "Сейф проекта: какие секреты есть — имя, что это (about), переменные (vars), где берут (where), до какого часа действует (until), кто запускал (used); ask — ждёт человека, no — человек не дал. Значений нет. Бери перед работой с внешней службой. Запуск с секретом: `sb secret run имя -- команда`, в выводе на месте значения •••: прятать его самой не нужно; программе нужен файл — `--file ПЕРЕМЕННАЯ`. others — что лежит у других проектов: нужен такой — secret_ask с same. Нет нужного — secret_ask.",
  example: {},
  /** project не назван: сессии — её проект, человеку — все его проекты */
  input: z.object({ project: z.string().optional() }), output: z.object({
    secrets: z.array(SecretRow),
    /** сессии: что она может попросить у других проектов — тех, до которых и так достаёт каждый участник её проекта */ others: z.array(Of.extend({ about: About })).optional(),
  }),
});

/** Положить, сменить или поправить описание (без values). Не инструмент: значение через модель не идёт. Новому секрету нужны about и vars.
 *  Без name — ключ, пришедший сообщением: только values, vars и about; имя даёт сейф, а то же значение уже лежит — отвечает его именем. Положенное человеком — значение, слова и
 *  адрес — меняет только он, срок — любая сессия проекта. same — открыть проекту лежащий у другого:
 *  только человек, только тому, что ещё не положено, и без остальных полей — они у источника. */
export const secretPut = request("secret.put", {
  owner: "secrets", target: "service", secret: ["values"],
  input: z.object({
    project: z.string().optional(), name: SecretName.optional(), values: z.record(SecretVar, z.string().min(1).max(64_000)).optional(), same: Of.optional(),
    about: About.optional(), vars: Vars.optional(), where: Where.optional(), until: z.number().nullable().optional(),
  }),
  output: z.object({ name: SecretName }),
});

/** «Не дам»: просьба снята, просившей — новость, и второй раз того же не просят, пока значение не положат. */
export const secretDeny = request("secret.deny", {
  owner: "secrets", target: "service", deviceOnly: true,
  input: z.object({ project: z.string(), name: SecretName }), output: Done,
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
