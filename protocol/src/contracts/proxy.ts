// Канал Host ↔ посредник: одно местное соединение на компьютере флота. Посредник — часть машины: держит ключи моделей и секреты сессий
// и везёт вызовы моделей; Host — сессии и их процессы. Канал открывает только Host; запросы шлёт Host, кадры — посредник.
// Кто чем владеет: состав живых сессий называет Host, место сессии на аккаунте — посредник; каждое открытие канала сверяет обе стороны целиком.
// Нет канала — вызовы известных сессий идут по последнему снимку, новую сессию не запустить.
import { Callsign, Empty, frame, request, z } from "../define.ts";
import { b64url, unb64url, PROTO } from "../frame.ts";
import { Serial } from "../wire.ts";
import { CHATGPT, CLAUDE, GEMINI, Protocol } from "./keys.ts";
import type { Mode } from "./session.ts";

/** Имя разового запуска — пробы аккаунта: один маршрут на один короткий запуск программы модели. */
export const RunId = z.string().regex(/^r-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "имя запуска вида r-<uuid>");
/** Сколько живёт маршрут разового запуска, мс: запуск, не кончившийся к этому сроку, Host снимает, посредник его вызовы больше не пускает. */
export const RUN_MS = 60_000;
/** Имя харнеса Antigravity — программы agy: так его называет каталог харнесов Host и запись разговора. */
export const AGY = "agy";
/** Общий вход сессий Antigravity: только вызовы модели и только сессий этого вида; сессию называет её номер в адресе вызова. */
export const AGY_ENTRY = "agy";
/** Дверь событий Antigravity у Host: подпись даёт посредник — своего корня секретов у Host нет, — проверяет её сам Host. */
export const AGY_HOOK = "agy-hook";
/** Имя харнеса Codex — программы codex: так его называет каталог харнесов Host и запись разговора. */
export const CODEX = "codex";
/** Харнес сессии по провайдеру её документа (key): аккаунты Antigravity ведёт agy, подписку ChatGPT — Codex, остальных — Claude Code. */
export const harnessOf = (key?: string): typeof CLAUDE | typeof AGY | typeof CODEX => (key === GEMINI ? AGY : key === CHATGPT ? CODEX : CLAUDE);
const CODEX_MODES = "у Codex в app-server два режима — «разрешено всё» и «спрашивать»: плана, правок без вопроса и «авто» он не отдаёт";
/** Режимы разрешений у харнеса: true — есть, иначе причина словами. Таблица полная: режим или харнес без ответа не собирается. */
const MODES_OF: Record<ReturnType<typeof harnessOf>, Record<Mode, true | string>> = {
  [CLAUDE]: { all: true, ask: true, plan: true, edits: true, auto: true },
  [AGY]: { all: true, ask: true, plan: true, edits: true, auto: "режима «авто» у agy нет: ему нужна песочница терминала, которой флот не даёт — выберите «спрашивать», «правки» или «план»" },
  [CODEX]: { all: true, ask: true, plan: CODEX_MODES, edits: CODEX_MODES, auto: CODEX_MODES },
};
/** Есть ли режим у сессии на провайдере key: true либо причина, почему нет. */
export const modeOn = (key: string | undefined, mode: Mode): true | string => MODES_OF[harnessOf(key)][mode];
/** Режим после смены провайдера на key: прежний, если он там есть, иначе «спрашивать» — прав у сессии не прибавляется. */
export const modeCarry = (key: string | undefined, mode: Mode): Mode => (modeOn(key, mode) === true ? mode : "ask");
/** Общий вход сессий Codex: только вызовы к подписке ChatGPT и только сессий этого вида; сессию называет её номер в адресе вызова.
 *  Codex шлёт вход токеном вида JWT из своей записи входа: настоящего входа у процесса нет — в записи заглушка (codexStub). */
export const CODEX_ENTRY = "codex";
/** Закреплённый выпуск Codex: пакет @openai/codex этой версии — программу качает сборщик (tools/build/programs.mjs). */
export const CODEX_VERSION = "0.179.0";
/** Версия программы codex на машине: выпуск и номер поставки. Поставка 2 — с исполнителем режима кода (codex-code-mode-host) рядом с
 *  файлом codex: без него у моделей с этим режимом не исполняется ни одна команда. Версию называют план машины и запись о процессе сессии. */
export const CODEX_PROGRAM = `${CODEX_VERSION}-2`;
const b64u = (text: string) => b64url(new TextEncoder().encode(text));
/** Заглушка входа Codex: токен вида JWT, третья часть которого — секрет общего входа. claims — что Codex читает из токена сам (срок, номер
 *  аккаунта): их называет движок. Настоящий токен подписки ставит посредник машины. */
export const codexStub = (secret: string, claims: Record<string, unknown>): string => `${b64u('{"alg":"none","typ":"JWT"}')}.${b64u(JSON.stringify(claims))}.${b64u(secret)}`;
/** Секрет из заглушки входа Codex; токен другой формы — ничего. */
export function codexSecret(token: string): string | undefined {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[2]) return undefined;
  try {
    return new TextDecoder().decode(unb64url(parts[2]));
  } catch {
    return undefined;
  }
}
/** Чей секрет: сессии — её постоянный номер (не меняется при переименовании и переносе); общий вход Antigravity и общий вход Codex; дверь событий
 *  Antigravity; разовый запуск. К инструментам флота пускает только секрет самой сессии. */
export const SecretId = z.union([Serial, z.literal(AGY_ENTRY), z.literal(CODEX_ENTRY), z.literal(AGY_HOOK), RunId]);
export type SecretId = z.infer<typeof SecretId>;

/** Готовые факты модели сессии — их называет Host, каталог моделей посредник не читает: key — имя ключа флота либо вид аккаунта (claude, gemini);
 *  model — имя модели для провайдера; protocol — каким API с ним говорить; window — окно модели, токены. */
export const ProxyPair = z.object({ key: z.string().min(1), model: z.string().min(1), protocol: Protocol, window: z.number().positive().optional() });
export type ProxyPair = z.infer<typeof ProxyPair>;
/** Живая сессия в снимке. callsign — под ним посредник везёт её вызовы инструментов флота: позывной называет Host, а не сама сессия.
 *  seat — место, которое помнит Host: аккаунт, час привязки и touched — час последнего ответа модели, если он позже: по нему сессия тёплая. Посредник берёт его только для сессии, о которой сам
 *  ничего не знает: после своего перезапуска или когда разговор приехал копией либо переносом. Текущим местом владеет посредник. */
export const ProxySession = z.object({
  serial: Serial, callsign: Callsign, project: z.string().optional(), harness: z.string().min(1), pair: ProxyPair,
  seat: z.object({ account: z.string(), at: z.number(), touched: z.number().optional() }).optional(),
  /** сессия ждёт сброса: годных аккаунтов не было до этого часа, мс (0 — час не назван). Посредник, который о сессии не знает, ставит её
   *  ждать так же: без этого он счёл бы её посаженной на прежний аккаунт и ожидание кончилось бы раньше сброса */
  wait: z.number().nonnegative().optional(),
});
export type ProxySession = z.infer<typeof ProxySession>;
/** Место сессии на аккаунте: account — посажена или переведена; wait — годных аккаунтов нет до этого часа, мс; broken — её вызов оборван при переводе;
 *  why — причина словами для строки сессии и ленты. Ничего не названо — места ещё нет: сессия не делала вызова.
 *  Будит только посредник: ожидание кончилось или вызов оборван переводом — он шлёт место, Host пишет сессии «Продолжай». Условие совета (Astra):
 *  «Продолжай» ровно один раз и только прерванному ходу — после broken и после ожидания, которое застало ход; простаивающей сессии — нет. */
export const ProxySeat = z.object({ serial: Serial, account: z.string().optional(), wait: z.number().optional(), broken: z.literal(true).optional(), why: z.string().optional() });
export type ProxySeat = z.infer<typeof ProxySeat>;

/* ===== Запросы Host → посредник ===== */

/** Полный снимок живых сессий машины. Шлётся при открытии канала и при каждой перемене — запуск, снятие, переименование, перенос, смена модели;
 *  процесс сессии Host запускает только после ответа. Открытие канала значит ещё «изменилось всё»: посредник перечитывает ключи, лестницу и правила замены.
 *  Ответ — места всех сессий снимка: так Host узнаёт, что случилось, пока он лежал.
 *  Условия совета: переименование, снятие и перенос не завершены, пока посредник не применил снимок (Astra) — до ответа Host считает перемену
 *  незаконченной; до первого снимка сессия с верной подписью получает у двери временный отказ, а не окончательный (Neon, Fable) — программа модели
 *  повторяет вызов сама. Секрет сессии, которой в снимке нет, не пускает никого. */
export const proxySessions = request("proxy.sessions", {
  owner: "proxy", target: "proxy",
  input: z.object({ sessions: z.array(ProxySession) }), output: z.object({ seats: z.array(ProxySeat) }),
});
/** Секрет перед запуском процесса. Чей — поле who: имя id в кадре занято конвертом запроса.  Секрет сессии — строка «<serial>.<подпись>»: подпись посредника над номером; у остальных — «<id>.<подпись>».
 *  Ответ для одного id на одной машине всегда один и тот же — Host его не хранит; на другой машине секрет другой: корень у каждого посредника свой. */
export const proxySecret = request("proxy.secret", {
  owner: "proxy", target: "proxy",
  input: z.object({ who: SecretId }), output: z.object({ secret: z.string().min(1) }),
});
/** Слово службы «изменилось», которое Host передаёт посреднику: keys — ключи и лестница, rewrite — правила замены, limits — человек нажал
 *  «обновить лимиты»: at — час нажатия, мс; посредник перечитывает лестницу и пробует только аккаунты, чьи окна старше него.
 *  Слово могло потеряться, пока связь Host с флотом лежала, поэтому Host шлёт keys и rewrite ещё и на каждое hello.ok этой связи (условие Neon). */
export const proxyChanged = request("proxy.changed", {
  owner: "proxy", target: "proxy",
  input: z.union([z.object({ what: z.enum(["keys", "rewrite"]) }), z.object({ what: z.literal("limits"), at: z.number() })]), output: Empty,
});

/** Сколько посредник ждёт провайдера, исполняя proxy.fetch, — на всё вместе с прокси и телом ответа. Меньше срока запроса канала (READ_MS):
 *  спросивший слышит причину, а не «посредник не ответил». */
export const FETCH_MS = 8_000;
/** Просьба службы ключей сходить к провайдеру через прокси аккаунта: сама она через прокси не ходит — среда Cloudflare не даёт назвать провайдеру
 *  его имя (опыт 22 дек. 2026). Прокси назван всегда: пути напрямую у запроса нет. В headers и body — вход аккаунта: посредник держит их на один
 *  запрос, в журнал и в слова отказа они не идут. Ответ провайдера, какой бы ни был его статус, — успех запроса; отказ — до провайдера не дошли. */
export const proxyFetch = request("proxy.fetch", {
  owner: "proxy", target: "proxy",
  input: z.object({ url: z.string(), method: z.string(), headers: z.record(z.string(), z.string()), body: z.string().optional(), proxy: z.string() }),
  output: z.object({ status: z.number().int(), body: z.string() }),
});

/* ===== Кадры посредник → Host ===== */

/** Итог вызова модели: чей — serial сессии (адресуется по номеру, не по позывному) либо run разового запуска; каким аккаунтом (account) или ключом (key);
 *  status — статус ответа провайдера; ms — сколько шёл; model — какая модель ответила; why — причина отказа.
 *  Условие совета (Astra): итог, который нельзя доказуемо связать с ответом сессии, аккаунта ответа не называет — между двумя ответами пришли итоги
 *  с разными аккаунтами или итог потерян при обрыве канала: Host оставляет аккаунт ответа неназванным, а не приписывает последний.
 *  Условие совета (Fable): служба молчит после отказа 429 — ожидаемая ветка: вызов уходит на следующий аккаунт, у посредника строка журнала. */
export const proxyCalled = frame("proxy.called", {
  owner: "proxy",
  payload: z.object({
    serial: Serial.optional(), run: RunId.optional(), account: z.string().optional(), key: z.string().optional(),
    status: z.number().int(), ms: z.number().nonnegative(), model: z.string().optional(), why: z.string().optional(),
  }).refine((p) => !p.serial !== !p.run, "итог — либо сессии (serial), либо запуска (run)").refine((p) => !(p.account && p.key), "вызов идёт аккаунтом либо ключом"),
});
/** Место сессии изменилось: посадили, перевели, оборвали вызов при переводе или годных аккаунтов нет до названного часа. */
export const proxySeat = frame("proxy.seat", { owner: "proxy", payload: ProxySeat });
/** Запусти пробу аккаунта Claude: посредник давно не слышал его окон. Короткий запуск делает Host — программа модели у него, модель он выбирает сам, —
 *  а вызов идёт через посредника названным аккаунтом, не дольше RUN_MS. Квоту Antigravity посредник спрашивает сам: кадра нет. */
export const proxyProbe = frame("proxy.probe", {
  owner: "proxy",
  // run — имя запуска, как в proxy.called: id в кадре — номер запроса конверта
  payload: z.object({ run: RunId, secret: z.string().min(1), account: z.string().min(1) }),
});

/* ===== Как Host находит посредника и открывает канал ===== */

/** Файл двери — в папке данных посредника, доступ только владельцу; посредник кладёт его заново на каждом своём старте.
 *  door — адрес двери вызовов на 127.0.0.1: порт свой и тот же после перезапуска, его Host отдаёт процессам сессий;
 *  channel — порт канала на 127.0.0.1 и ключ канала: оба новые на каждом старте посредника; pid — процесс, который файл положил. */
export const PROXY_DOOR = "door.json";
export const ProxyDoor = z.object({ door: z.string().min(1), channel: z.object({ port: z.int().positive(), key: z.string().min(32) }), pid: z.int() });
export type ProxyDoor = z.infer<typeof ProxyDoor>;
/** Канал — строки JSON, кадр на строку, не длиннее MAX_FRAME. Первая строка Host — эта: ключ из файла двери. Ключ не тот или строки нет
 *  за READ_MS — посредник закрывает соединение. Дальше Host шлёт запросы {type, id, …поля}, посредник отвечает reply с тем же id и шлёт свои кадры.
 *  Канал один: новое соединение с верным ключом закрывает прежнее. Перед своей остановкой посредник шлёт строку {type: "bye", why}. */
export const ProxyHello = z.object({ type: z.literal("hello"), proto: z.literal(PROTO), key: z.string() });
