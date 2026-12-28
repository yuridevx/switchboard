// Ключи флота (keys): виды аккаунтов, каналы, ключ, лестница машинам, каталог моделей и уровни усилия.
import { Done, Empty, request, z } from "../define.ts";
import { modelFits } from "./models.ts";

/** Имя провайдера «аккаунты Claude флота» в документе сессии (key) и в keys.models. Ключ флота так назвать нельзя. */
export const CLAUDE = "claude";
/** Имя провайдера «аккаунты Antigravity флота» в документе сессии (key) и в keys.models: одна подписка Google несёт модели Gemini, Claude и GPT. Ключ флота так назвать нельзя. */
export const GEMINI = "gemini";
/** Имя провайдера «аккаунты ChatGPT флота» в документе сессии (key) и в keys.models: подписка ChatGPT несёт модели GPT. Ключ флота так назвать нельзя. */
export const CHATGPT = "chatgpt";
/** Имя провайдера «аккаунты Kimi флота» в документе сессии (key) и в keys.models: подписка Kimi Code. Ключ флота так назвать нельзя. */
export const KIMI = "kimi";
/** Закреплённый выпуск agy: версия и номер его сборки (cl). Программу этой версии качает Host; номер сборки называет user-agent выпуска. */
const AGY_VERSION = "1.6.1", AGY_BUILD = "1048171266";
/** Служебные запросы Antigravity, которые флот шлёт сам (каталог — служба ключей, квота — машина), — как их шлёт agy: адрес API Cloud Code,
 *  проект потребительских аккаунтов (его называет сам agy; аккаунт определяет только токен) и имя клиента в user-agent — дословно как у
 *  закреплённого выпуска. Факты 2 дек. 2026: без слова antigravity Google agy не узнаёт — 403 и «UNSUPPORTED_CLIENT»; по версии и номеру сборки
 *  он отбирает модели каталога — без них моделей агента 6 вместо 20, без одной сборки — 17. */
export const ANTIGRAVITY = {
  base: "https://daily-cloudcode-pa.googleapis.com", project: "aicode-consumers", version: AGY_VERSION,
  agent: `antigravity/cli/${AGY_VERSION} (aidev_client; os_type=linux; arch=amd64; cl=${AGY_BUILD}; auth_method=consumer; datacollection_opt_in=false; host_path=unknown/unknown)`,
} as const;
/** Виды API провайдера: claude — аккаунт Claude (имя — почта, значение — годовой токен claude setup-token); gemini — аккаунт Antigravity (имя — почта,
 *  значение — вход agy: refresh-токен Google и клиент входа, которым он выдан; служба ключей меняет его на токен доступа и обновляет сама); anthropic — Messages API по адресу base;
 *  openai — OpenAI Responses API по адресу base: запрос и поток переводит прокси машины;
 *  chatgpt — аккаунт ChatGPT: его сессии ведёт Codex, вызовы идут проходом; значение — refresh-токен входа, служба ключей меняет его на токен доступа и обновляет сама;
 *  kimi — аккаунт Kimi Code: его сессии ведёт Claude Code, вызовы идут проходом; значение — ключ API, обмена нет. */
export const PROTOCOLS = ["claude", "gemini", "anthropic", "openai", "chatgpt", "kimi", "cloud"] as const;
/** Вид ключа «провайдер компьютеров»: им заказывает машины служба hire; машинам и сессиям он не отдаётся. */
export const CLOUD = "cloud";
export const Protocol = z.enum(PROTOCOLS);
export type Protocol = z.infer<typeof Protocol>;
/** Адрес провайдера с версией API: назван с ней — как есть, без неё — /v1. */
export const versioned = (base: string): string => { const root = base.replace(/\/+$/, ""); return /\/v\d+$/.test(root) ? root : `${root}/v1`; };
/** Дополнение ключа провайдера: env — окружение сессии на этом ключе. */
const KeyOpts = { env: z.record(z.string(), z.string()).optional() };
/** Вид аккаунта (ресурса) — подписка, которую флот делит между сессиями лестницей: аккаунт Claude, ChatGPT, Antigravity и Kimi. Имя вида — оно же вид
 *  его ключа флота и имя провайдера в документе сессии. */
export const KINDS = [CLAUDE, CHATGPT, GEMINI, KIMI] as const;
export type AccountKind = (typeof KINDS)[number];
export const isAccount = (protocol?: string | null): protocol is AccountKind => (KINDS as readonly string[]).includes(protocol ?? "");
/** Ключ провайдера модели: у него свой каталог моделей, и сессия зовёт его по имени. Не аккаунт и не ключ провайдера компьютеров. */
export const isProvider = (protocol?: string | null): boolean => !isAccount(protocol) && protocol !== CLOUD;
/** Канал аккаунта — группа моделей со своим счётом. У Claude: fable — сессии Fable, other — сессии обычных моделей; оба тратят одну неделю аккаунта,
 *  у Fable в ней свой потолок. У Antigravity: gemini — модели Gemini, 3p — модели Claude и GPT; у каждого канала своя неделя и свои пять часов.
 *  У ChatGPT канал один — codex: все модели подписки тратят одну неделю и одни пять часов. У Kimi — kimi: месяц и пять часов. */
export const CLAUDE_CHANNELS = ["fable", "other"] as const, GEMINI_CHANNELS = ["gemini", "3p"] as const, CHATGPT_CHANNELS = ["codex"] as const, KIMI_CHANNELS = ["kimi"] as const;
export const CHANNELS = [...CLAUDE_CHANNELS, ...GEMINI_CHANNELS, ...CHATGPT_CHANNELS, ...KIMI_CHANNELS] as const;
export const Channel = z.enum(CHANNELS);
export type Channel = z.infer<typeof Channel>;
/** Вид аккаунта — таблица: его каналы. Режимы каналов, «все сюда» и подключение проектов от вида не зависят. */
export const KIND_CHANNELS: Record<AccountKind, readonly Channel[]> = { claude: CLAUDE_CHANNELS, chatgpt: CHATGPT_CHANNELS, gemini: GEMINI_CHANNELS, kimi: KIMI_CHANNELS };
/** Вид аккаунта словами: провайдер подписки — для причин и подписей, одно на флот. Antigravity — не аккаунт, а харнес его сессий. */
export const KIND_WORD: Record<AccountKind, string> = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini", kimi: "Kimi" };
/** Адрес провайдера вида — когда запись ключа своего не назвала. Kimi — только .ai: службам Cloudflare .com отвечает 403, страницей защиты
 *  (проба 24 дек. 2026). */
export const BASE_OF: Record<AccountKind, string> = { claude: "https://api.anthropic.com", chatgpt: "https://chatgpt.com/backend-api/codex", gemini: ANTIGRAVITY.base, kimi: "https://api.kimi.ai/coding" };
/** Значение ключа вида — вход, который служба ключей меняет у сервера входа; иначе — сам секрет, и человек вводит его на странице. */
export const LOGIN = { claude: false, chatgpt: true, gemini: true, kimi: false } as const satisfies Record<AccountKind, boolean>;
/** Пробует ли посредник машины аккаунт вида сам, не тратя лимит: Claude — разовым запуском, Antigravity и Kimi — запросом квоты. ChatGPT называет окна
 *  только в ответе на вызов модели, а вызов тратит лимит: пробы нет. У вида без пробы запись «окно выбрано» поправить некому — её пишет только
 *  отказ 429 (посредник) и снимает слово человека «лимиты сброшены» (служба ключей). */
export const PROBED: Record<AccountKind, boolean> = { claude: true, chatgpt: false, gemini: true, kimi: true };
/** Окна канала, имена — как у провайдера: five — пять часов, long — длинное окно, every — сколько оно идёт: неделя, у Kimi — месяц подписки;
 *  cap — свой потолок канала в длинном окне: его окно и доля (окно Fable — половина недели: заголовок fallback-percentage Claude). */
export const WINDOWS: Record<Channel, { five: string; long: string; every: Every; cap?: { name: string; share: number } }> = {
  fable: { five: "five_hour", long: "seven_day", every: "week", cap: { name: "seven_day_overage_included", share: 0.5 } },
  other: { five: "five_hour", long: "seven_day", every: "week" },
  gemini: { five: "gemini-5h", long: "gemini-weekly", every: "week" },
  "3p": { five: "3p-5h", long: "3p-weekly", every: "week" },
  codex: { five: "codex-5h", long: "codex-weekly", every: "week" },
  kimi: { five: "kimi-5h", long: "kimi-month", every: "month" },
};
/** Длинное окно словом и его длина, мс: месяц — мера давления и темпа, его сбросы идут по числу месяца. */
export const EVERY = { week: { word: "неделя", ms: 7 * 86_400_000 }, month: { word: "месяц", ms: 30 * 86_400_000 } } as const;
export type Every = keyof typeof EVERY;
/** Полоса ресурса — одно окно, которое тратится: name — имя окна; word — подпись; channel — канал, чьи сессии её тратят (его рычаг стоит у полосы);
 *  five — пять часов этой полосы; every — сколько идёт окно. Полосы вида — из таблиц каналов и окон: свой потолок канала (окно Fable) — своя
 *  полоса, длинное окно — своя; у вида, где у каждого канала своя неделя (Antigravity), полоса на канал. Её зовут страница и служба плана. */
export type Bar = { name: string; word: string; channel: Channel; five?: string; every: Every };
export function barsOf(kind: AccountKind): Bar[] {
  const chans = KIND_CHANNELS[kind], longs = [...new Set(chans.map((ch) => WINDOWS[ch].long))];
  const caps = chans.filter((ch) => WINDOWS[ch].cap).map((ch): Bar => ({ name: WINDOWS[ch].cap!.name, word: CHANNEL_WORD[ch], channel: ch, every: WINDOWS[ch].every }));
  return [...caps, ...longs.map((name): Bar => {
    const mine = chans.filter((ch) => WINDOWS[ch].long === name), ch = mine.find((x) => !WINDOWS[x].cap) ?? mine[0]!, { five, every } = WINDOWS[ch], { word } = EVERY[every];
    return { name, word: longs.length === 1 ? word[0]!.toUpperCase() + word.slice(1) : CHANNEL_WORD[ch], channel: ch, five, every };
  })];
}
/** Имя ресурса — «вид/почта» одной строкой (у Kimi — «вид/имя»: почты его ключ не называет): ключ записи аккаунта (почта бывает общей у двух провайдеров). Формат знают только эти три функции;
 *  вид из имени никто не разбирает — его называет запись. */
export const resourceName = (kind: AccountKind, mail: string): string => `${kind}/${mail}`;
/** Имя построено от этого вида: такое служба ключей принимает у новой записи аккаунта. */
export const isResourceName = (name: string, kind: AccountKind): boolean => name.startsWith(`${kind}/`) && name.length > kind.length + 1;
/** Имя ресурса → его почта: так её называет счёт провайдера. Имя прежнего вида — сама почта. */
export const resourceMail = (name: string): string => name.slice(name.indexOf("/") + 1);
/** Имя ресурса → подпись: почта до @. */
export const resourceLabel = (name: string): string => resourceMail(name).split("@")[0]!;
/** Канал словами — одно на флот. */
export const CHANNEL_WORD: Record<Channel, string> = { fable: "Fable", other: "обычные", gemini: "Gemini", "3p": "Claude и GPT", codex: "GPT", kimi: "Kimi" };
/** Имя окна лимита словами — для строк журнала: строится из таблицы окон. У аккаунта Claude окна общие для его каналов — без имени канала;
 *  свой потолок канала и окна каналов Antigravity называют канал. */
export const LIMIT_WORD: Record<string, string> = Object.fromEntries(KINDS.flatMap((kind) => KIND_CHANNELS[kind].flatMap((ch) => {
  const w = WINDOWS[ch], of = kind === CLAUDE ? "" : ` ${CHANNEL_WORD[ch]}`;
  return [[w.long, `${EVERY[w.every].word}${of}`], [w.five, `пять часов${of}`], ...(w.cap ? [[w.cap.name, `окно ${CHANNEL_WORD[ch]}`]] : [])];
})));
/** Канал, который тратит сессия с такой моделью, — одно правило на флот: им считают и машина, и страница. */
export const channelOf = (model?: string | null, kind: AccountKind = CLAUDE): Channel =>
  KIND_CHANNELS[kind].length === 1 ? KIND_CHANNELS[kind][0]! : kind === GEMINI ? (modelFits("gemini", model ?? "") ? "gemini" : "3p") : modelFits("fable", model ?? "") ? "fable" : "other";
/** Режим канала — ступень аккаунта в выборе сессии этого канала: off — выключен: сессии канала аккаунт не берут, идущий вызов машина обрывает;
 *  auto — по счёту; first — первым. Оба канала выключены — аккаунт выключен: ни одного вызова его токеном. */
export const MODES = ["off", "auto", "first"] as const;
export const ChannelMode = z.enum(MODES);
export type ChannelMode = z.infer<typeof ChannelMode>;
/** Режим словами — одно на флот: строка истории службы ключей и подсказки экрана. */
export const MODE_WORD: Record<ChannelMode, string> = { off: "выключен", auto: "по счёту", first: "первым" };
/** Канал в записи аккаунта. pull — «все сюда», час нажатия, мс (его ставит служба ключей): сессии канала по всему флоту, привязанные раньше этого часа,
 *  переходят на этот аккаунт сразу — идущий вызов обрывается и повторяется здесь; ход, который не возобновился, получает «Продолжай». */
export const ChannelUse = z.object({ mode: ChannelMode, pull: z.number().optional() });
export type ChannelUse = z.infer<typeof ChannelUse>;
/** По каналу — значение одной формы; канал не назван — значения нет. */
const byChannel = <T extends z.ZodType>(use: T) => z.object({ fable: use, other: use, gemini: use, "3p": use, codex: use, kimi: use } satisfies Record<Channel, T>).partial();
const Channels = byChannel(ChannelUse);
/** Правка канала: новый режим и (или) «все сюда». */
const ChannelSet = z.object({ mode: ChannelMode.optional(), pull: z.literal(true).optional() });
/** Пул — именованный набор ресурсов любого вида; ресурс может стоять в нескольких пулах. */
export const Pool = z.object({ name: z.string().min(1), accounts: z.array(z.string()) });
export type Pool = z.infer<typeof Pool>;
/** Что дано проекту: all — все ресурсы флота; иначе pools — пулы поимённо («все» и пулы исключают друг друга). Записи нет (и у сессии без проекта) —
 *  ничего: аккаунта сессия не получает. Ни all, ни пулов — запись снята. */
export const ProjectRoute = z.object({ project: z.string(), all: z.literal(true).optional(), pools: z.array(z.string()).optional() });
export type ProjectRoute = z.infer<typeof ProjectRoute>;
/** Версия значения ключа — его хвост: так её называют список ключей и лестница (tail), и так же её считает машина по значению, которым ушёл вызов. */
export const keyTail = (value: string): string => value.slice(-4);
/** Адрес статического прокси аккаунта по частям: socks5://имя:пароль@хост:порт. Правило одно — его зовут и служба ключей при записи,
 *  и посредник машины перед соединением. Имя и пароль — как их ждёт SOCKS5 (RFC 1929): раскодированные, до 255 байт каждое; хост — имя
 *  или адрес, IPv6 — в скобках. Негодный адрес — ошибка со словами причины; самого адреса в словах нет: в нём пароль. */
export function socksAddress(value: string): { host: string; port: number; user: string; pass: string } {
  const no = (why: string) => new Error(`прокси аккаунта — адрес вида socks5://имя:пароль@хост:порт: ${why}`);
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw no("это не адрес");
  }
  if (u.protocol !== "socks5:") throw no("нужен прокси SOCKS5");
  if (!u.hostname || !Number(u.port)) throw no("нужны хост и порт");
  let user: string, pass: string;
  try {
    [user, pass] = [decodeURIComponent(u.username), decodeURIComponent(u.password)];
  } catch {
    throw no("в имени или пароле знак % стоит не кодом — запишите его как %25");
  }
  if (!user && pass) throw no("пароль записан без имени");
  const host = u.hostname.replace(/^\[(.*)\]$/, "$1");
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  if ([user, pass, host].some((x) => bytes(x) > 255)) throw no("имя, пароль и хост — не длиннее 255 байт");
  return { host, port: Number(u.port), user, pass };
}

/** Прокси словами журнала и отказа: хост и порт, без имени и пароля. */
export const proxyWord = (proxy: string): string => new URL(proxy).host;
/** Окно лимита аккаунта, как его назвал последний ответ провайдера любой машине флота. Доли 0..1; resets и at — мс.
 *  Имена окон и их слова — таблица окон каналов (WINDOWS, LIMIT_WORD).
 *  full — окно выбрано и закрывает канал; ответил аккаунт сверх окна — не закрывает, и поля нет.
 *  У полосы канала — итог правила службы, страница его только рисует: shut — почему канал закрыт, когда по самому окну этого не видно:
 *  «не оплачен», «запас Fable»; opens — час, когда полоса откроется, мс (поля нет — час неизвестен). У недели: due — срок, час, к которому надо потратить лимит, мс;
 *  pace — какая доля должна быть потрачена к этому часу: потрачено меньше — аккаунт недобирает; reserve — запас Fable: доля недели, которую
 *  обычные модели не трогают на аккаунте с меткой «беречь Fable» (поля нет — запаса нет); hotUntil — аккаунт горяч: час, когда остынет, мс
 *  (поля нет — остыл). */
export const Limit = z.object({
  name: z.string(), used: z.number(), resets: z.number().optional(), at: z.number().optional(),
  full: z.literal(true).optional(), shut: z.string().optional(), opens: z.number().optional(),
  due: z.number().optional(), pace: z.number().optional(), reserve: z.number().optional(), hotUntil: z.number().optional(),
});
export type Limit = z.infer<typeof Limit>;
/** Тариф ресурса: 5x — половина недели и пяти часов тарифа 10x. */
export const Tier = z.enum(["5x", "10x"]);
export type Tier = z.infer<typeof Tier>;
/** Ключ флота — провайдер: один ключ открывает весь каталог его моделей. protocol — вид его API: им говорят с моделями, о которых провайдер не сказал иного. */
export const KeyRow = z.object({
  name: z.string(), protocol: Protocol, base: z.string().optional(), at: z.number(), tail: z.string(), ...KeyOpts,
  /** у аккаунта: режимы каналов его вида; канал не назван — по счёту */
  channels: Channels.optional(),
  /** метка «беречь Fable»: обычные модели не трогают остаток недели, который нужен окну Fable */
  keep: z.literal(true).optional(),
  /** тариф ресурса из счёта или ручной записи: от него ёмкость недели (10x — 10 единиц, 5x — 5) */
  tier: Tier.optional(),
  /** у аккаунта Claude: до какого часа оплачена подписка, мс (пишет план подписок). Кенсел нажат сразу после платежа — в этот час она кончается:
   *  к нему машины тратят лимит последней недели, после него аккаунт не берут, пока не записан новый платёж */
  paid: z.number().optional(),
  /** у аккаунта Claude: до какого времени действует токен, мс — год от записи значения */
  expires: z.number().optional(),
  /** у аккаунта: адрес его статического прокси без имени и пароля (хост:порт); прокси не задан — поля нет */
  proxy: z.string().optional(),
  /** сколько сессий флота сейчас идёт на этом ключе */
  sessions: z.number().optional(),
  /** у аккаунта: вход принят; нет — why называет причину */
  ok: z.boolean().optional(), why: z.string().optional(),
  /** у аккаунта: окна лимитов, одни на флот — как их последней назвала любая машина; у недели канала — итог правила службы */
  limits: z.array(Limit).optional(),
  /** остаток кредитов сверх подписки, как его назвал последний ответ провайдера (ChatGPT): ими аккаунт отвечает при выбранной неделе */
  credits: z.number().optional(),
});
export type KeyRow = z.infer<typeof KeyRow>;
/** Канал аккаунта в лестнице — итог правила службы: mode — режим; pressure — давление: остаток канала на оставшиеся до срока часы, в неделях своего потолка; until — канал
 *  сессиям закрыт: час, когда откроется, мс; 0 — час неизвестен (окно без часа сброса, вход не принят, подписка не оплачена); поля нет — открыт;
 *  kept — закрыт только запасом Fable: окна не выбраны, остаток сохранён; hotUntil — аккаунт горяч: час, когда остынет, мс (поля нет — остыл):
 *  остывает он ходом времени, и машина сверяет час со своими часами, как «закрыт до»; pull — час «все сюда», мс. */
export const LadderChannel = z.object({
  mode: ChannelMode, pressure: z.number().nonnegative(),
  until: z.number().nonnegative().optional(), kept: z.literal(true).optional(), hotUntil: z.number().nonnegative().optional(), pull: z.number().optional(),
});
export type LadderChannel = z.infer<typeof LadderChannel>;
/** Аккаунт в лестнице: tail — версия значения его ключа («вход умер» относится к версии: отказ старой не закрывает новую); ok — вход принят, why — почему нет;
 *  refusedAt — когда провайдер последний раз не принял вход нынешней версии, мс: есть только у выбывшего;
 *  seenAt — свежесть окон: когда флот последний раз видел ответ аккаунта, мс (0 — не видел);
 *  channels — каналы его вида. */
export const LadderAccount = z.object({
  name: z.string(), kind: z.enum(KINDS), tail: z.string(), ok: z.boolean(), why: z.string().optional(), refusedAt: z.number().optional(), seenAt: z.number().nonnegative(),
  channels: byChannel(LadderChannel),
});
export type LadderAccount = z.infer<typeof LadderAccount>;
/** Лестница аккаунтов флота — одним ответом по всем каналам и проектам: факты, из которых машина рассаживает сессии. Считает служба ключей из окон лимитов,
 *  режимов и сроков оплаты; сырых окон в ней нет. routes — что дано проектам; pools — пулы ресурсов; at — час, на который она посчитана, мс. */
export const Ladder = z.object({ at: z.number(), accounts: z.array(LadderAccount), routes: z.array(ProjectRoute), pools: z.array(Pool).optional() });
export type Ladder = z.infer<typeof Ladder>;
/** Лестница — только машине: её читает посредник при открытии канала с Host, по слову «изменилось» и в час ближайшего «закрыт до». */
export const keysLadder = request("keys.ladder", {
  owner: "keys", target: "service", machineOnly: true, reads: true,
  input: Empty, output: Ladder,
});
/** Слова отказа 403, которым провайдер закрывает сам аккаунт, а не вход: у Anthropic кончилась подписка (прод, 5–6 дек.), Google ждёт подтверждения
 *  владельца (прод, 28 дек.). Новый токен не помогает: аккаунт выбыл, пока снова не ответит, — посредник пробует его сам. */
export const ACCOUNT_SHUT = /OAuth authentication is currently not allowed|Verify your account|do not have a valid license of this product/i;
/** Окна аккаунта от машины — из ответа Claude или из ответа Antigravity о квоте: машина сообщает их, когда числа изменились, и не реже порога свежести, пока аккаунт отвечает.
 *  Служба хранит по окну последнее по времени at; так машины не пробуют аккаунт, о котором флот уже знает свежее. Только машине.
 *  ok — окна пришли в успешном ответе аккаунта: пять часов, записанные выбранными, но в таком ответе не названные, уже не выбраны.
 *  credits — остаток кредитов сверх подписки, как его назвал этот ответ (ChatGPT): число ресурса, службе идёт вместе с окнами.
 *  dead — «вход умер»: провайдер не принял значение версии tail (отказ старой версии новую не закрывает); project — проект сессии, чей это был вызов;
 *  why — причина словами провайдера: текст его отказа, если он его назвал.
 *  Ответ — свежая лестница: закрытие аккаунта машина узнаёт из ответа на своё же сообщение об отказе. */
export const keysLimits = request("keys.limits", {
  owner: "keys", target: "service", machineOnly: true,
  input: z.object({
    name: z.string(), limits: z.array(z.object({ name: z.string(), used: z.number(), resets: z.number().optional(), at: z.number(), over: z.literal(true).optional() })),
    ok: z.literal(true).optional(), credits: z.number().optional(), dead: z.object({ tail: z.string(), project: z.string().optional(), why: z.string().optional() }).optional(),
  }),
  output: Ladder,
});
export const keysList = request("keys.list", {
  owner: "keys", target: "service", tool: "Ключи флота — провайдеры моделей: аккаунты Claude, ChatGPT, Gemini и Kimi (имя — «вид/почта», у Kimi — kimi/имя) и ключи API с адресом; сколько сессий на ключе. Значений в ответе нет. Аккаунты — в порядке траты: сверху тот, кого возьмёт новая сессия. ok: false — вход не принят, why — причина. channels — режим каналов (Claude — fable и other, ChatGPT — codex, Gemini — gemini и 3p, Kimi — kimi): off — выключен, auto — по счёту, first — первым; keep — метка «беречь Fable»; tier — тариф; proxy — адрес прокси без пароля; credits — остаток кредитов сверх подписки (ChatGPT). limits — окна лимитов по последним ответам провайдера: full — выбрано; shut — закрыто по другой причине (не оплачен, запас Fable); opens — когда откроется, мс; у недели (у Kimi — месяца) due — срок, к которому лимит надо потратить, pace — сколько должно быть потрачено к этому часу (меньше — недобирает), reserve — доля недели, которую на аккаунте с keep обычные модели не трогают, hotUntil — до какого часа аккаунт горяч. pools — пулы ресурсов; routes — что дано проектам: all — все ресурсы, pools — пулы поимённо. Лимиты сбросил человек — keys_fresh; модели провайдера — keys_models.", example: {}, reads: true,
  input: Empty, output: z.object({ keys: z.array(KeyRow), /** что дано проектам */ routes: z.array(ProjectRoute).optional(), /** пулы ресурсов */ pools: z.array(Pool).optional() }),
});
export const keysRoute = request("keys.route", {
  owner: "keys", target: "service", admin: true, tool: "Что дано проекту: all: true — все ресурсы флота; иначе pools — имена пулов (сессия выбирает ресурс своего вида из всех пулов проекта разом). Ничего не названо — запись снята: сессии проекта аккаунта не получают, как и сессии без проекта. Сессии проекта переходят со следующего вызова модели.", example: {"project":"site","pools":["main"]},
  input: ProjectRoute, output: Done,
});
/** Пул ресурсов одной записью: имя и состав. drop — пул удалён и снят у проектов; проект, у которого пулов не осталось, остаётся без записи. */
export const keysPool = request("keys.pool", {
  owner: "keys", target: "service", admin: true, tool: "Записать пул ресурсов: name — имя пула, accounts — имена его ресурсов (аккаунтов любого вида; ресурс может стоять в нескольких пулах). drop: true — удалить пул: он снимается у проектов. Проектам пулы даёт keys_route.", example: {"name":"main","accounts":["claude/a@b.c"]},
  input: z.object({ name: z.string().trim().min(1), accounts: z.array(z.string()).default([]), drop: z.literal(true).optional() }), output: Done,
});
/** value не задан — правятся только свойства уже записанного ключа. */
export const keysSet = request("keys.set", {
  owner: "keys", target: "service", admin: true,
  // значение ключа и адрес прокси с паролем — секреты: в записи разговора о вызове инструмента их нет
  secret: ["value", "proxy"],
  tool: "Записать ключ флота. name — имя (у аккаунта — «вид/почта»: claude/a@b.c; у Kimi — kimi/имя). protocol: claude — аккаунт Claude, value — токен claude setup-token; chatgpt — аккаунт ChatGPT, value — refresh-токен входа; gemini — аккаунт Gemini, его записывает tools/fleet/key-gemini.ts; kimi — аккаунт Kimi Code, value — ключ API с kimi.ai/code/console, адрес не нужен; anthropic — Messages API; openai — Responses API; cloud — ключ провайдера компьютеров для hire_set. value — значение, base — адрес API, env — окружение его сессий. Не названное остаётся; пустое (\"\", {}) у base и env снимает прежнее. У аккаунта: channels — режим канала off, auto или first (Claude — fable и other, ChatGPT — codex, Gemini — gemini и 3p, Kimi — kimi; назван один — остальные не меняются); pull: true в канале — «все сюда»: сессии канала всего флота переходят на этот аккаунт сразу, идущие вызовы обрываются и повторяются на нём; keep — «беречь Fable»; tier — тариф; proxy — socks5://имя:пароль@хост:порт, через него идут все вызовы аккаунта с машин; tier и proxy снимает null. rename — новое имя записи: настройки, окна, пулы и маршруты переезжают с ней.", example: {"name":"router","protocol":"anthropic","base":"https://api.example.com"},
  input: z.object({ name: z.string(), protocol: Protocol, value: z.string().min(1).optional(), base: z.string().optional(), /** режим канала и «все сюда»: час нажатия ставит служба */ channels: byChannel(ChannelSet).optional(), /** метка «беречь Fable» */ keep: z.boolean().optional(), /** тариф ресурса; null — снять */ tier: Tier.nullable().optional(), /** статический прокси аккаунта: адрес SOCKS5 с именем и паролем; null — снять */ proxy: z.string().nullable().optional(), /** новое имя записи */ rename: z.string().trim().min(1).optional(), ...KeyOpts }), output: Done,
});
/** Модель каталога провайдера, как её отдал сам провайдер: id — точное имя для документа сессии; window — окно контекста, токены;
 *  protocol — каким API с ней говорить: что объявил о модели провайдер, иначе — вид ключа. */
/** efforts — уровни усилия, которые модель берёт параметром, в порядке провайдера (Claude — capabilities.effort, Codex —
 *  supported_reasoning_levels); нет — параметра усилия у модели нет. effortDefault — на каком из них модель идёт, когда уровень не выбран: слово провайдера
 *  (Codex — default_reasoning_level); Anthropic его не называет — поля нет. line — у Antigravity уровень — сама модель: строка — уровень level линии name,
 *  соседи по линии — её остальные уровни; main — уровень линии по умолчанию (defaultThinkingSuffix каталога; не назван — первая модель линии в списке агента). */
export const Model = z.object({ id: z.string(), name: z.string().optional(), window: z.number().optional(), protocol: Protocol.optional(),
  efforts: z.array(z.string()).optional(), effortDefault: z.string().optional(), line: z.object({ name: z.string(), level: z.string(), main: z.boolean().optional() }).optional() });
export type Model = z.infer<typeof Model>;
/* Правило уровня усилия — одно для страницы и машины: какие уровни у модели, что пишется в документ при выборе уровня и что станет
   с уровнем при смене модели. Списка уровней у флота нет: их называет каталог провайдера. */
/** Уровни модели id в её каталоге: level — слово уровня, model — модель, на которой он идёт. У модели с параметром model — она сама
 *  (уровень встаёт в effort документа); у линии Antigravity — соседняя строка линии (уровень — смена модели). Уровней нет — пустой список. */
export function effortsOf(models: Model[], id: string): Array<{ level: string; model: string }> {
  const m = models.find((x) => x.id === id);
  if (!m) return [];
  if (m.line) return models.filter((x) => x.line?.name === m.line!.name).map((x) => ({ level: x.line!.level, model: x.id }));
  return (m.efforts ?? []).map((level) => ({ level, model: id }));
}
/** Что пишется в документ сессии на модели id при выборе уровня level: { effort } у модели с параметром, { model } соседа у линии.
 *  Уровня у модели нет — undefined: отказ bad_effort со списком её уровней. */
export function effortPick(models: Model[], id: string, level: string): { effort: string } | { model: string } | undefined {
  const at = effortsOf(models, id).find((l) => l.level === level);
  return !at ? undefined : at.model === id && !models.find((x) => x.id === id)!.line ? { effort: level } : { model: at.model };
}
/** Уровень новой сессии на модели m, когда его не выбрали: названный провайдером, а не назвал — высокий, если он у модели есть. Слово code-chief
 *  24 дек.: уровень, на котором модель идёт сама, меняется с выпуском программы и нигде не виден. */
export const effortFresh = (m: Model | undefined): string | undefined => m?.effortDefault ?? m?.efforts?.find((level) => level === "high");
/** Уровень при смене модели на to: was — уровень прежней модели (её effort или уровень её линии). Линия — модель того же уровня, нет такого —
 *  уровень линии по умолчанию, его нет — первая модель линии; модель с параметром — тот же уровень, если он у неё есть, иначе снят (effort: null). */
export function effortCarry(models: Model[], to: string, was: string | undefined): { model: string; effort: string | null } {
  const m = models.find((x) => x.id === to);
  if (m?.line) {
    const line = models.filter((x) => x.line?.name === m.line!.name);
    return { model: (line.find((x) => x.line!.level === was) ?? line.find((x) => x.line!.main) ?? line[0]!).id, effort: null };
  }
  return { model: to, effort: was !== undefined && m?.efforts?.includes(was) ? was : null };
}
/** Каталог моделей провайдера: служба спрашивает провайдера на каждый запрос и копии не держит. name — имя ключа; claude — каталог Claude по токену любого аккаунта. */
export const keysModels = request("keys.models", {
  owner: "keys", target: "service", tool: "Каталог моделей провайдера: name — имя ключа флота либо вид аккаунтов: claude, chatgpt, gemini или kimi. В ответе точные имена моделей для документа сессии (key и model), окно контекста, протокол и уровни усилия: efforts — уровни параметром effort, effortDefault — уровень без него, если провайдер его назвал; line — у Antigravity уровень — модель линии.", example: {"name":"claude"}, reads: true,
  input: z.object({ name: z.string() }), output: z.object({ models: z.array(Model) }),
});
/** Человек сбросил лимиты у провайдера: служба говорит машинам «изменилось: limits», их посредники пробуют аккаунты заново. */
export const keysFresh = request("keys.fresh", {
  owner: "keys", target: "service", admin: true, tool: "Слово «лимиты сброшены у провайдера»: машины пробуют аккаунты заново, у аккаунта без пробы (ChatGPT) записи «окно выбрано» сняты — он снова в выборе и при кредитах сверх подписки тратит их, пока провайдер не откажет 429; выбывшему аккаунту без пробы служба меняет вход у провайдера. Новые числа — в следующем keys_list.", example: {},
  input: Empty, output: Done,
});

/** probe — проба: ничего не удаляет, отвечает, какие сессии сейчас идут на ключе. */
export const keysRemove = request("keys.remove", {
  owner: "keys", target: "service", admin: true,
  input: z.object({ name: z.string(), probe: z.boolean().optional() }), output: z.object({ sessions: z.array(z.string()).optional() }).loose(),
});
/** Значение ключа — только машине. until — когда спросить значение снова, мс: есть у ключа, чьё значение стареет (токен доступа аккаунта ChatGPT).
 *  proxy — статический прокси аккаунта, адрес с именем и паролем: всё, что машина шлёт провайдеру токеном этого аккаунта, идёт через него. */
export const keysValue = request("keys.value", {
  owner: "keys", target: "service", machineOnly: true,
  input: z.object({ name: z.string() }), output: z.object({ value: z.string(), base: z.string().optional(), until: z.number().optional(), proxy: z.string().optional() }),
});
