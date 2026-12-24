// Запись ключа флота: таблицы, что лежит у ключа и что из неё читают — вид, каналы, прокси, версия значения. О сети и правилах выбора не знает.
import { type AccountKind, accountOff, type Bill, changedWhat, type Channel, type ChannelUse, CHATGPT, CLAUDE, CLOUD, DATABASE, GEMINI, isAccount, keyTail, KIND_CHANNELS, type Pool, type Protocol, PROTOCOLS, type Tier } from "@sb/protocol";
import { changed, type Ctx, type Env } from "../../env.ts";
import { type Db, type Op, records } from "../../records.ts";

export const NAME = "keys";
const SCHEMA = [
  // provider — вид API ключа: в договоре он зовётся protocol
  "CREATE TABLE IF NOT EXISTS keys (name TEXT PRIMARY KEY, provider TEXT, value TEXT, base TEXT, at INTEGER)",
  // дополнения ключа одним объектом: настройки и окружение сессии; у аккаунта Claude — режимы каналов и когда записан токен
  "CREATE TABLE IF NOT EXISTS keyopts (name TEXT PRIMARY KEY, opts TEXT NOT NULL)",
  // окна лимитов аккаунта, одни на флот: что последней увидела любая машина; over — окно выбрано, а аккаунт отвечает сверх него (LimitWindow.over).
  "CREATE TABLE IF NOT EXISTS windows (name TEXT NOT NULL, win TEXT NOT NULL, used REAL NOT NULL, resets INTEGER, at INTEGER NOT NULL, over INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (name, win))",
  // час, когда окно стало нетронутым (LimitWindow.zero): от него считается запас Fable
  "CREATE TABLE IF NOT EXISTS zeros (name TEXT NOT NULL, win TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (name, win))",
  // что дано проекту: route — все ресурсы либо имена пулов, JSON; записи нет — ничего
  "CREATE TABLE IF NOT EXISTS projects (project TEXT PRIMARY KEY, route TEXT NOT NULL)",
  // записи подписки ресурса, все по порядку: действующая лежит в настройках ресурса, здесь — и она, и прежние: прошлые платежи на плане
  "CREATE TABLE IF NOT EXISTS subs (name TEXT NOT NULL, start TEXT NOT NULL, at INTEGER NOT NULL, sub TEXT NOT NULL, PRIMARY KEY (name, start, at))",
  // платежи аккаунтов Claude, записанные часом: за день — один, правка часа в тот же день заменяет прежний; суммы у такого платежа нет
  "CREATE TABLE IF NOT EXISTS pays (name TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL, tier TEXT NOT NULL, PRIMARY KEY (name, day))",
  // пул ресурсов: имя и состав — имена аккаунтов, JSON
  "CREATE TABLE IF NOT EXISTS pools (name TEXT PRIMARY KEY, accounts TEXT NOT NULL)",
  // «вход умер»: провайдер не принял значение версии tail; значение сменили — запись о прежней версии аккаунт не закрывает;
  // why — причина словами провайдера, если он её назвал; at — час последнего отказа: по нему машины делят пробы выбывшего
  "CREATE TABLE IF NOT EXISTS refused (name TEXT PRIMARY KEY, tail TEXT NOT NULL, why TEXT, at INTEGER NOT NULL)",
  // обмен одноразового входа версии tail: at — с какого часа его ведёт один запрос, остальные ждут его итога; 0 — сервер входа не ответил tries раз
  // подряд. until — до какого часа другого обмена не начинать
  "CREATE TABLE IF NOT EXISTS swaps (name TEXT PRIMARY KEY, tail TEXT NOT NULL, at INTEGER NOT NULL, until INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0)",
  // остаток кредитов аккаунта сверх подписки, один на флот: что последним назвал ответ провайдера любой машине
  "CREATE TABLE IF NOT EXISTS credits (name TEXT PRIMARY KEY, balance REAL NOT NULL, at INTEGER NOT NULL)",
];
export const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);
/** Таблицы, где строка принадлежит ключу по имени: с ним переименовываются и удаляются. */
export const OWNED = ["keys", "keyopts", "windows", "zeros", "refused", "swaps", "credits", "subs", "pays"];
/** channels — режимы каналов аккаунта (канал не записан — по счёту); paid — до какого часа оплачена подписка аккаунта Claude (пишет план);
 *  keep — метка «беречь Fable»; tier — тариф ресурса; since — когда записано значение, мс; proxy — статический прокси аккаунта: адрес с именем и паролем. */
export type Opts = { proxy?: string; settings?: Record<string, unknown>; env?: Record<string, string>; cache?: number; channels?: Partial<Record<Channel, ChannelUse>>; paid?: number; keep?: true; tier?: Tier; since?: number; sub?: Sub; /** у пароля базы: проект, которому он принадлежит */ project?: string };
/** Действующая запись подписки ресурса любого вида: её пишет план подписок (счёт или границы руками); at — когда записана. */
export type Sub = Omit<Bill, "account"> & { at: number };
/** Что дано проекту — как лежит в записи: all — все ресурсы; pools — пулы поимённо. */
export type Route = { all?: true; pools?: string[] };
export type PoolRow = { name: string; accounts: string };
export const poolOf = (p: PoolRow): Pool => ({ name: p.name, accounts: JSON.parse(p.accounts) as string[] });
/** Имя аккаунта в пулах: переезжает на новое; нового нет — уходит. */
export const inPools = (name: string, to?: string): Op => ["UPDATE pools SET accounts = (SELECT json_group_array(iif(value = ?1, ?2, value)) FROM json_each(accounts) WHERE value <> ?1 OR ?2 IS NOT NULL) WHERE EXISTS (SELECT 1 FROM json_each(accounts) WHERE value = ?1)", name, to ?? null];
export type Stored = { name: string; provider: Protocol; value: string; base: string | null; at: number; opts: string | null };
export type Seen = { name: string; win: string; used: number; resets: number | null; at: number; over: number };
export type Zero = Pick<Seen, "name" | "win" | "at">;
export const WINDOWS_OF = "SELECT name, win, used, resets, at, over FROM windows";
/** Записи ключей — только видов, которые есть в договоре: запись убранного вида лежит, но её нет ни для кого; снимает её keys.remove по имени. */
export const SELECT = `SELECT keys.name, keys.provider, keys.value, keys.base, keys.at, keyopts.opts AS opts FROM (SELECT * FROM keys WHERE provider IN (${PROTOCOLS.map((p) => `'${p}'`).join()})) AS keys LEFT JOIN keyopts ON keyopts.name = keys.name`;
/** Вход аккаунта — значение его ключа: токен доступа для вызовов и refresh-токен для обмена. У входа Google срок токена называет ответ обмена (until, мс),
 *  клиент входа — client и secret. */
export type Login = { access: string; refresh: string; until?: number; client?: string; secret?: string };
export const loginOf = (s: Stored): Login => JSON.parse(s.value) as Login;
/** Виды ключей, у которых значение — вход, а не сам секрет. */
export const hasLogin = (provider: string) => provider === CHATGPT || provider === GEMINI;
/** Ключ по имени; provider — и только этого вида. */
export const keyOf = (d: Db, name: string, provider?: Protocol): Promise<Stored | null> => d.first<Stored>(`${SELECT} WHERE keys.name = ?1 AND (?2 IS NULL OR keys.provider = ?2)`, name, provider ?? null);
/** Записать дополнения ключа целиком. */
export const putOpts = (name: string, opts: Opts): Op => ["INSERT OR REPLACE INTO keyopts (name, opts) VALUES (?, ?)", name, JSON.stringify(opts)];
export const optsOf = (s: Stored): Opts => (s.opts ? (JSON.parse(s.opts) as Opts) : {});
/** Вид аккаунта ключа; у ключа провайдера вида нет. */
export const kindOf = (provider: string): AccountKind | undefined => (isAccount(provider) ? provider : undefined);
/** Каналы аккаунта — по его виду: не записан — по счёту. */
export const channelsOf = (s: Stored): Partial<Record<Channel, ChannelUse>> => Object.fromEntries(KIND_CHANNELS[kindOf(s.provider) ?? CLAUDE].map((ch) => [ch, optsOf(s).channels?.[ch] ?? { mode: "auto" as const }]));
export const isOff = (s: Stored) => accountOff({ kind: kindOf(s.provider), channels: optsOf(s).channels });
/** Ключ — не провайдер модели: чем он назван в отказе. */
export const NOT_MODEL: Partial<Record<Protocol, string>> = { [DATABASE]: "пароль базы", [CLOUD]: "ключ провайдера компьютеров" };
/** Прокси аккаунта — машине вместе со значением: с именем и паролем. */
export const egress = (s: Stored) => { const proxy = kindOf(s.provider) && optsOf(s).proxy; return proxy ? { proxy } : {}; };
/** Версия значения ключа — его хвост: у ключа со входом — хвост токена доступа. */
export const tailOf = (s: Stored) => keyTail(hasLogin(s.provider) ? loginOf(s).access : s.value);
/** Отметка «вход не принят»: провайдер отказал этой версии входа. */
export type Mark = { name: string; tail: string; why: string | null; at: number };
export const marksOf = (d: Db): Promise<Mark[]> => d.all<Mark>("SELECT name, tail, why, at FROM refused");
/** Отметка о нынешнем входе аккаунта; отметка прежнего входа о нём ничего не говорит. */
export const markOf = (marks: Mark[], s: Stored): Mark | undefined => marks.find((m) => m.name === s.name && m.tail === tailOf(s));
/** Записи ключей сменились: машины перечитывают ключи, страницы — свои чтения. */
export const told = (c: { platform: Ctx["platform"]; fleet: string; trace?: string }) => changed(c, NAME, changedWhat("keys"));
