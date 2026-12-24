// Контроллер машин: заказывает компьютер у провайдера, держит его, усыпляет и убирает, считает деньги. Свои машины флота он не трогает: их ставят
// приглашением. О сессиях знает одно — есть ли на компьютере работа. Всё решает такт: раз в минуту, пока есть хоть один заказ, и сразу, когда спящему
// написали. Запись заказа всегда раньше компьютера, поэтому компьютер без записи — лишний. Список провайдера не ответил — в этот такт ничего не решено.
import { env as bound } from "cloudflare:workers";
import {
  awake, canReach, contract, errFields, fail, type Frame, HIRE, type HireDriver, type HireKeep, type HireOrder, hireGet, hireOrder, hireRelease, hireSet, invite, keeperState, kindOf, machineOf,
  machineSleep, message, messageCancel, type MachineRow, newId, notice, ok, passes, personOf, Refusal, type RefusalWord, type Reply, revoke, roleWake, type RequestDef, sessionOpen, sessionRemove, type SessionRow, type Who,
} from "@sb/protocol";
import { type Ctx, type Env, type Module, type Outside, changed, handle, log, outbound } from "../../env.ts";
import { ask, asleep, knock, onAsleep } from "../../machine.ts";
import { projectFor } from "../../project.ts";
import { type Op, records } from "../../records.ts";
import { keeperLink } from "../builds/contract.ts";
import { drop, on, set } from "../clock/contract.ts";
import { onRepos } from "../github/contract.ts";
import { record } from "../ledger/contract.ts";
import { sendTo } from "../reach/contract.ts";
import * as driver from "./driver.ts";

const NAME = "hire", NOW = `${NAME}.now`, MINUTE = 60_000, HOUR = 60 * MINUTE;
/** Провайдер говорит «нет такого» и связи нет — компьютер умер; жив, а связи нет — ждём дольше: он встаёт или меняет сборку. */
const DEAD_MS = 2 * MINUTE, LATE_MS = 10 * MINUTE;
/** За сколько до конца часа свободный компьютер усыпляют: следующий час провайдер ещё не посчитал. */
const LEAD_MS = 3 * MINUTE;
/** Такт, пока компьютер встаёт, а его ждут. */
const SOON_MS = 10_000;
/** Дольше этого ответа на отданный кадр не ждут: предел самой просьбы уже вышел. */
const SENT_MS = 5 * MINUTE;
/** Часов в самом длинном месяце. */
const MONTH_H = 31 * 24;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS drivers (name TEXT PRIMARY KEY, def TEXT NOT NULL)",
  // предел месяца, доллары; пустой проект — весь флот
  "CREATE TABLE IF NOT EXISTS limits (project TEXT PRIMARY KEY, month REAL NOT NULL)",
  // base — адрес флота для нового компьютера; born, price, paid — о нынешнем компьютере: создан, цена часа, до какого часа посчитан; tries — сколько раз
  // просили уснуть; met — был на связи; used — были ли сессии: 1 — Host открыл, 2 — строка стояла в картине; named — имя назвали, а не место на одну работу; dead — не встал: до нового заказа попыток нет; why — почему не встал, не поднят или не уснул
  "CREATE TABLE IF NOT EXISTS orders (name TEXT PRIMARY KEY, driver TEXT NOT NULL, size TEXT NOT NULL, keep TEXT NOT NULL, repos TEXT, project TEXT, owner TEXT NOT NULL, by TEXT NOT NULL, base TEXT NOT NULL, state TEXT NOT NULL, since INTEGER NOT NULL, born INTEGER NOT NULL DEFAULT 0, price REAL NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, met INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, named INTEGER NOT NULL DEFAULT 0, dead INTEGER NOT NULL DEFAULT 0, why TEXT)",
  // кадры, которые ждут, пока компьютер встанет, — по порядку; sent — когда кадр отдан, а ответа на него ещё нет
  "CREATE TABLE IF NOT EXISTS waiting (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, frame TEXT NOT NULL, sent INTEGER)",
  "CREATE TABLE IF NOT EXISTS spent (month TEXT NOT NULL, name TEXT NOT NULL, project TEXT NOT NULL, sum REAL NOT NULL, PRIMARY KEY (month, name, project))",
];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);
type Order = { name: string; driver: string; size: string; keep: HireKeep; repos: string | null; project: string | null; owner: string; by: string; base: string; state: "up" | "asleep"; since: number; born: number; price: number; paid: number; tries: number; met: number; used: number; named: number; dead: number; why: string | null };
type Spent = { name: string; project: string; sum: number };
/** Чем работает модуль — у запроса и у такта одно. */
type World = Outside & { env: Env; fleet: string };

const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7);
const dollars = (n: number) => `$${Number(n.toFixed(2))}`;
const orderOf = (c: Pick<World, "env" | "fleet">, name: string) => db(c.env, c.fleet).first<Order>("SELECT * FROM orders WHERE name = ?", name);
async function driversOf(c: Pick<World, "env" | "fleet">): Promise<Map<string, HireDriver>> {
  return new Map((await db(c.env, c.fleet).all<{ name: string; def: string }>("SELECT * FROM drivers ORDER BY name")).map((d) => [d.name, JSON.parse(d.def) as HireDriver]));
}
/** Запись флота — и строка журнала, и страницам «изменилось». */
async function told(c: World, o: Order, what: "hire.up" | "hire.asleep" | "hire.failed" | "hire.gone", text: string): Promise<void> {
  c.log[what === "hire.failed" ? "error" : "info"](what, { module: NAME, fleet: c.fleet, machine: o.name, why: text });
  await Promise.all([record(c.env, c.fleet, { what, who: HIRE, machine: o.name, text }), changed(c, NAME)]);
}
/** Слово отправителю или заказавшему: сессии — вестью, человеку — уведомлением, службе — строкой журнала. */
async function tell(c: World, to: string, title: string, text: string): Promise<void> {
  const person = personOf(to);
  if (kindOf(to) === "session") {
    const r = await ask(c, c.fleet, newId("t"), HIRE, { type: notice.name, to, kind: "news", text: `${title}: ${text}` });
    if (!r.ok) c.log.warn("hire.tell", { module: NAME, fleet: c.fleet, to, why: r.why });
  } else if (person) await sendTo(c, { to: person, title, text });
  else c.log.warn("hire.tell", { module: NAME, fleet: c.fleet, to, why: `${title}: ${text}` });
}

/** Запрос объекту флота от имени того, кто заказал, а в такте — от имени службы: пропуск и вид компьютера ставит он. */
async function fleetAsk<I, O>(c: World, def: RequestDef<I, O>, input: I, who: Who): Promise<O> {
  const r = await c.platform.fleetCall(c.fleet, who, { ...input, type: def.name, id: newId("r"), trace: newId("t") });
  if (!r.ok) throw new Refusal(r.error ?? "error", r.why);
  return r.result as O;
}
const asService = (owner: string): Who => ({ kid: "", addr: HIRE, person: owner, admin: true, machines: [] });

/* ===== Деньги ===== */

/** Свой ли у компьютера адрес выхода: контейнер выходит с адреса своей машины. */
const foreignOf = (def: HireDriver) => def.kind === "hetzner" || (def.kind === "address" && !!def.foreign);
const stepMs = (def: HireDriver) => (def.kind === "hetzner" || (def.kind === "address" && def.step === "hour") ? HOUR : 1000);
/** До какого часа компьютер оплачен: провайдер считает шагами, и начатый шаг оплачен целиком. */
const paidTo = (o: Order, def: HireDriver, now: number) => (now < o.paid ? o.paid : o.paid + (Math.floor((now - o.paid) / stepMs(def)) + 1) * stepMs(def));
/** Счёт компьютера до этого часа. Посчитает один: второй увидит, что отметка paid уже сдвинута. */
function bill(o: Order, def: HireDriver, now: number): Op[] {
  const paid = paidTo(o, def, now);
  if (o.state !== "up" || !o.price || paid === o.paid) return [];
  return [
    ["INSERT INTO spent (month, name, project, sum) SELECT ?1, name, coalesce(project, ''), ?2 FROM orders WHERE name = ?3 AND state = 'up' AND paid = ?4 ON CONFLICT (month, name, project) DO UPDATE SET sum = sum + excluded.sum", monthOf(now), ((paid - o.paid) / HOUR) * o.price, o.name, o.paid],
    ["UPDATE orders SET paid = ? WHERE name = ? AND state = 'up' AND paid = ?", paid, o.name, o.paid],
  ];
}

/** Пределы, в которые не влезает компьютер по цене price, — запросом: проверка и занятие денег идут одной операцией базы, иначе два заказа разом
 *  прошли бы под один остаток. always и sessions занимают предел до конца месяца, и полный месяц в него должен влезать тоже: первого числа их никто не
 *  остановит. Предел флота не назван — строка без числа: платного компьютера нет. */
const OVER = `SELECT project, month, gone, need FROM (
  SELECT project, month, gone, CASE WHEN ?4 THEN hourly * ?5 + ?6 ELSE max((hourly + ?6) * ?5, (hourly + ?6) * ${MONTH_H} - gone) END + soon AS need FROM (
    SELECT l.project, l.month, (SELECT coalesce(sum(s.sum), 0) FROM spent s WHERE s.month = ?1 AND (l.project = '' OR s.project = l.project)) AS gone,
      (SELECT coalesce(sum(x.price), 0) FROM orders x WHERE x.name <> ?2 AND x.state = 'up' AND x.keep <> 'work' AND (l.project = '' OR x.project = l.project)) AS hourly,
      (SELECT coalesce(sum(x.price), 0) FROM orders x WHERE x.name <> ?2 AND x.state = 'up' AND x.keep = 'work' AND (l.project = '' OR x.project = l.project)) AS soon
    FROM limits l WHERE l.project IN ('', ?3))
  UNION ALL SELECT '', NULL, 0, ?6 WHERE NOT EXISTS (SELECT 1 FROM limits WHERE project = ''))
WHERE ?6 > 0 AND (month IS NULL OR gone + need > month + 1e-6)`;
type Over = { project: string; month: number | null; gone: number; need: number };
const overOf = (o: Order, price: number, now: number) => {
  const at = new Date(now);
  return [monthOf(now), o.name, o.project ?? "", o.keep === "work" ? 1 : 0, Math.ceil((Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1) - now) / HOUR), price] as const;
};
const overWord = ([l]: Over[]): string | null => !l ? null : l.month === null ? "у флота не назван предел денег на месяц: его ставит админ, hire_set {limit: {month}}"
  : `предел ${l.project ? `проекта ${l.project}` : "флота"} — ${dollars(l.month)} в месяц: потрачено ${dollars(l.gone)}, занято и нужно ещё ${dollars(l.need)}`;

/* ===== Компьютер ===== */

/** Первый запуск: скачать Keeper, войти по приглашению, держать его и поднимать после подмены себя. Токен к репозиториям git берёт у флота в момент
 *  вопроса: ключей на компьютере нет. */
async function startOf(c: World, o: Order, input: string): Promise<driver.Start> {
  const k = await keeperLink(c, "linux"), bin = `"$HOME/.switchboard2/${c.fleet}/keeper"`;
  return {
    input,
    script: [
      "set -eu", "d=$(mktemp -d)", `curl -fsSL --retry 5 '${k.url}' -o "$d/keeper"`, `echo "${k.sha256}  $d/keeper" | sha256sum -c - >/dev/null`, 'chmod +x "$d/keeper"',
      `"$d/keeper" install --base '${o.base}' --bare`, 'mkdir -p "$HOME/.config/git"',
      `printf '[credential "https://github.com"]\\n\\thelper = "!\\\\"%s\\\\" git --name ${c.fleet}"\\n\\tuseHttpPath = true\\n' ${bin} > "$HOME/.config/git/config"`,
      `while :; do ${bin} run --name ${c.fleet} || sleep 1; done`,
    ].join("\n"),
  };
}

/** Платного провайдера включает владелец — настройкой выкладки, а не инструментом: до его слова денег не тратит никто, и админ тоже. */
function allowed(env: Env, price: number): void {
  if (price > 0 && env.HIRE_PAID !== "1") throw new Refusal("not_paid", "платных провайдеров владелец флота ещё не разрешил: нужно его слово с числом предела на месяц");
}

/** Новый компьютер под именем заказа. Поднимает его тот, кто снял отметку «спит»: другому такту делать нечего. Предел денег — до провайдера.
 *  Не создан — отказ зовущему: что станет с заказом, решает он. */
async function start(c: World, o: Order, now: number, who: Who): Promise<void> {
  const d = db(c.env, c.fleet), def = (await driversOf(c)).get(o.driver), price = def?.sizes[o.size]?.price;
  if (!def || price === undefined) throw new Refusal("no_driver", `провайдера ${o.driver} с размером ${o.size} больше нет`);
  allowed(c.env, price);
  // предел, отметка «есть» и первый шаг счёта — одной пачкой: следующий заказ видит уже занятое
  const up: Order = { ...o, state: "up", price, paid: now }, [over, mine, left] = (await d.batch([
    [OVER, ...overOf(o, price, now)],
    [`UPDATE orders SET state = 'up', since = ?7, born = ?7, price = ?6, paid = ?7, tries = 0, met = 0, dead = 0, why = NULL WHERE name = ?2 AND state = 'asleep' AND NOT EXISTS (${OVER}) RETURNING name`, ...overOf(o, price, now), now],
    ["SELECT 1 FROM orders WHERE name = ? AND state = 'asleep'", o.name],
    ...bill(up, def, now),
  ])) as unknown as [Over[], unknown[], unknown[]];
  // не спит и не мой — его поднял соседний такт: предел тут ни при чём, и письма ждут его
  if (!mine.length && !left.length) return;
  const why = overWord(over);
  if (why) throw new Refusal("over_limit", why);
  try {
    const got = await fleetAsk(c, invite, { addr: `@${o.name}`, owner: o.owner, kind: "hired", again: true, ...(foreignOf(def) ? { foreign: true } : {}) }, who);
    await driver.create(c, def, { name: o.name, size: o.size, start: await startOf(c, o, got.invite) });
  } catch (e) {
    const no = e instanceof Refusal ? e : new Refusal("provider", errFields(e).why ?? String(e));
    // отказал — компьютера нет, и платить не за что; промолчал — мог и создать: счёт остаётся, компьютер добьёт сверка
    if (no.word !== "timeout") await d.run("UPDATE spent SET sum = sum - ? WHERE month = ? AND name = ? AND project = ?", ((paidTo(up, def, now) - now) / HOUR) * price, monthOf(now), o.name, o.project ?? "");
    throw no;
  }
  await told(c, o, "hire.up", `компьютер ${o.name} заказан: ${o.driver}, ${o.size}${price ? `, ${dollars(price)} в час` : ""}`);
}

/** Компьютера больше нет: посчитать, отметить «спит» и уничтожить. Уничтожить не вышло — его добьёт сверка: у спящего компьютера быть не должно. */
async function putAway(c: World, o: Order, now: number): Promise<boolean> {
  const d = db(c.env, c.fleet), def = (await driversOf(c)).get(o.driver);
  if (def) await d.batch(bill(o, def, now));
  if (!(await d.all("UPDATE orders SET state = 'asleep', since = ?, why = NULL WHERE name = ? AND state = 'up' AND born = ? RETURNING name", now, o.name, o.born)).length) return false;
  if (def) await driver.destroy(c, def, o.name).catch((e: unknown) => c.log.warn("hire.destroy", { module: NAME, fleet: c.fleet, machine: o.name, ...errFields(e) }));
  return true;
}

/** Снять кадры, которые ждали: каждому отправителю — слово, почему его просьба не дошла. */
async function dismiss(c: World, name: string, why: string): Promise<void> {
  for (const x of await db(c.env, c.fleet).all<{ frame: string }>("DELETE FROM waiting WHERE name = ? RETURNING frame", name)) await undelivered(c, JSON.parse(x.frame) as Frame, why);
}
const undelivered = (c: World, f: Frame, why: string) => tell(c, f.from ?? "", `${String(f.to)} не получил ${f.type}`, why);

/** Отпускают: с этого мига его не поднимет ни такт, ни письмо. */
const letGo = (c: World, name: string) => db(c.env, c.fleet).run("UPDATE orders SET dead = 1, why = 'его отпускают' WHERE name = ?", name);
/** Заказа больше нет: запись, ожидание, пропуск и строка машины вместе со строками её сессий. */
async function forget(c: World, o: Order, why: string): Promise<void> {
  await letGo(c, o.name);
  const me = asService(o.owner), got = await fleetAsk(c, passes, { kind: "machine" }, me);
  for (const p of got.passes.filter((x) => x.addr === `@${o.name}`)) await fleetAsk(c, revoke, { kid: p.kid }, me);
  // запись — последней: объект флота не ответил — повтор просьбы доведёт
  await db(c.env, c.fleet).run("DELETE FROM orders WHERE name = ?", o.name);
  await dismiss(c, o.name, `компьютер ${o.name} отпущен`);
  await told(c, o, "hire.gone", `компьютер ${o.name} убран: ${why}`);
}

/* ===== Такт ===== */

/** Компьютер со связью: отдать ждавшее, усыпить свободный, убрать тот, где сессий не осталось. */
async function live(c: World, o: Order, def: HireDriver, born: number, rows: SessionRow[], waits: number, now: number): Promise<void> {
  const d = db(c.env, c.fleet);
  if (!o.met || (rows.length && o.used < 2)) await d.run("UPDATE orders SET met = 1, used = max(used, ?) WHERE name = ?", rows.length ? 2 : 0, o.name);
  if (!o.met) await changed(c, NAME);
  if (waits) return deliver(c, o, now);
  const tries = Math.floor((now - born + LEAD_MS) / HOUR), hour = tries > o.tries;
  // последнюю сессию убрали — строка её в картине уже стояла — или за час ни одной не открыли: держать нечего
  const empty = o.keep !== "always" && !rows.length && (o.used === 2 || hour);
  // оплаченное кончается, а на следующий шаг предела не хватит — уснуть и посреди хода
  const broke = o.keep === "work" && now + LEAD_MS >= o.paid ? overWord(await d.all<Over>(OVER, ...overOf(o, (o.price * Math.max(stepMs(def), LEAD_MS)) / HOUR, now))) : null;
  if (!empty && !broke && !(o.keep === "work" && hour)) return;
  if (hour && !(await d.all("UPDATE orders SET tries = ? WHERE name = ? AND tries < ? RETURNING name", tries, o.name, tries)).length) return;
  const got = await settle(c, o, !!broke);
  if ("busy" in got) return c.log.info("hire.busy", { module: NAME, fleet: c.fleet, machine: o.name, why: got.busy });
  if ("why" in got) {
    // не сохранился — не уничтожается; админам — один раз, пока не уснёт, а сверх предела денег — на каждый новый час: он стоит и платит
    if (!o.why || (broke && hour)) for (const a of await c.platform.admins(c.fleet)) await sendTo(c, { to: a, title: `Компьютер ${o.name} не уснул`, text: `${got.why}${broke ? `. Он стоит сверх предела: ${broke}. Отпустить — hire_release` : ""}` });
    return d.run("UPDATE orders SET why = ? WHERE name = ?", `не уснул: ${got.why}`, o.name);
  }
  if (!(await putAway(c, o, now))) return;
  // пока он засыпал, могли написать или открыть другую сессию — тогда он просто спит
  if (empty && (await vacant(c, o))) return forget(c, o, "сессий на нём не осталось");
  await told(c, o, "hire.asleep", `компьютер ${o.name} уснул${broke ? `: ${broke}` : ""}`);
}

/** Попросить компьютер уснуть. Скрипты знает только его Keeper, сессии — Host. */
async function settle(c: World, o: Order, force: boolean): Promise<{ saved: true } | { busy: string } | { why: string }> {
  const to = (type: string, input: { to: string; force?: true }) =>
    knock(c, c.fleet, { type, id: newId("r"), trace: newId("t"), from: HIRE, ...input }).catch((e: unknown): Reply => fail("", "timeout", errFields(e).why));
  if (!force) {
    const k = await to(keeperState.name, { to: `.keeper@${o.name}` });
    if (!k?.ok) return { busy: `Keeper не ответил: ${k?.why}` };
    const { runs } = keeperState.output.parse(k.result);
    if (runs) return { busy: `идёт скриптов: ${runs}` };
  }
  const r = await to(machineSleep.name, { to: `@${o.name}`, ...(force ? { force } : {}) });
  if (!r?.ok) return r?.error === "offline" ? { busy: "связь оборвалась" } : { why: `${r?.error} — ${r?.why}` };
  const got = machineSleep.output.parse(r.result);
  return got.saved ? { saved: true } : { busy: got.busy ?? "занят" };
}

/** На компьютере сессий нет и никто не ждёт — по записям и картине флота на этот миг, а не на начало такта; more — ещё условие к заказу. */
async function vacant(c: World, { name }: Order, more = ""): Promise<boolean> {
  const free = await db(c.env, c.fleet).first(`SELECT 1 FROM orders WHERE name = ?1 ${more} AND NOT EXISTS (SELECT 1 FROM waiting WHERE name = ?1)`, name);
  return !!free && !(await c.platform.sessions(c.fleet)).some((s) => machineOf(s.callsign) === name);
}

/** Место на одну работу, и она ещё не началась. */
const UNUSED = "AND named = 0 AND used = 0";

/** Отдать ждавшие кадры по порядку, каждый один раз: отмечен отданным раньше, чем ушёл, а снят с ответом — до него видно, какую сессию открывают. Пока
 *  на отданный ответа нет, следующий ждёт. Связи снова нет — кадр ждёт дальше на своём месте; исход неизвестен — не повторяется, отправитель узнаёт. */
async function deliver(c: World, o: Order, now: number): Promise<void> {
  const d = db(c.env, c.fleet);
  for (;; await changed(c, NAME)) {
    const [x] = await d.all<{ id: number; frame: string }>("UPDATE waiting SET sent = ?1 WHERE id = (SELECT min(id) FROM waiting WHERE name = ?2) AND sent IS NULL RETURNING id, frame", now, o.name);
    if (!x) return;
    const f = JSON.parse(x.frame) as Frame & { to: string };
    const r = await knock(c, c.fleet, f).catch((e: unknown): Reply => fail(f.id!, "timeout", errFields(e).why));
    if (asleep(r)) return d.run("UPDATE waiting SET sent = NULL WHERE id = ?", x.id);
    await d.run("DELETE FROM waiting WHERE id = ?", x.id);
    // сессия открыта, а задача до неё не дошла: открывшая ответ машины не видит — слово о сбое уходит ей
    const unknown = r?.error === "timeout" || !!r?.sent;
    const why = r && (r.ok ? (r.result as { failed?: string } | undefined)?.failed : unknown ? `исход неизвестен: ${r.why}` : `${r.error}${r.why ? ` — ${r.why}` : ""}`);
    if (f.type === sessionOpen.name) {
      // открытая сессия — место занято с этой минуты, а не с ближайшего такта
      if (r?.ok) await d.run("UPDATE orders SET used = max(used, 1) WHERE name = ?", o.name);
      // без ответа неизвестно, открыта ли она: место держится, а решит картина — сессии нет и через час, уйдёт само
      else if (!unknown && (await vacant(c, o, UNUSED))) {
        // пустой компьютер держать незачем — тот же исход, что «не встал». Снять его — только с его слова
        const got = await settle(c, o, false);
        if ("saved" in got && (await vacant(c, o, UNUSED)) && (await putAway(c, o, now))) {
          if (f.from !== o.by) await undelivered(c, f, why!);
          return broken(c, o, `машина отказала: ${why}`);
        }
      }
    }
    if (why) await undelivered(c, f, why);
  }
}

/** Не встал: второй попытки нет, пока не закажут снова или не напишут — нет, и письма ждать нечего. */
async function broken(c: World, o: Order, why: string): Promise<void> {
  await db(c.env, c.fleet).run("UPDATE orders SET state = 'asleep', dead = 1, why = ? WHERE name = ?", why, o.name);
  await dismiss(c, o.name, `компьютер ${o.name} не встал: ${why}`);
  await tell(c, o.by, `Компьютер ${o.name} не встал`, `${why}. Второй попытки не будет, пока его не закажут снова`);
  await told(c, o, "hire.failed", `компьютер ${o.name} не встал: ${why}`);
}

/** Поднять в такте: спросить об отказе некого — он уходит тем, кто ждал, а сломанный заказ называет причину. */
async function raise(c: World, o: Order, now: number): Promise<void> {
  try {
    await start(c, o, now, asService(o.owner));
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    // предел назовут новый или кончится месяц — следующее письмо поднимет: причина в записи, а попытки не запрещены
    if (e.word === "over_limit" && o.keep === "work") {
      await db(c.env, c.fleet).run("UPDATE orders SET why = ? WHERE name = ?", e.why ?? e.word, o.name);
      await changed(c, NAME);
      return dismiss(c, o.name, e.why ?? e.word);
    }
    await broken(c, o, e.why ?? e.word);
  }
}

/** Компьютер без связи: ждём, пока встанет; умер — уничтожить. Нужен ли новый под тем же именем, решает ближайший такт — тем же правилом, что о любом спящем. */
async function quiet(c: World, o: Order, m: MachineRow | undefined, alive: boolean, now: number): Promise<void> {
  const ms = now - Math.max(o.born, m?.since ?? 0);
  if (ms < (alive ? LATE_MS : DEAD_MS)) return;
  if (!(await putAway(c, o, now))) return;
  if (!o.met) return broken(c, o, alive ? `за ${LATE_MS / MINUTE} минут не вышел на связь` : "провайдер его не держит");
  await told(c, o, "hire.asleep", `компьютер ${o.name} умер`);
  await set(c.env, c.fleet, { id: NOW, kind: NAME, at: now });
}

/** Ждущее, ради которого компьютер поднимают: письмо «к сведению» уйдёт, когда его поднимет другое. */
const LOUD = "json_extract(frame, '$.priority') IS NOT 'quiet'";
/** Нужен ли спящему компьютер: ему написали, его держат, или он застигнут под работой — ход, сброс лимита, непрерывный режим: будить её больше некому. */
const wanted = (o: Order, rows: SessionRow[], waits: number, now: number) => !o.dead && (!!waits || o.keep !== "work" || rows.some((s) => awake(s, now)));

on(NAME, async (env, fleet, _input, w) => {
  const c: World = { ...w, env, fleet }, { now } = w, d = db(env, fleet), defs = await driversOf(c);
  // сначала списки провайдеров, потом записи: компьютер, заказанный между ними, в списке ещё не стоит и лишним не покажется
  const lists = new Map(await Promise.all([...defs].map(async ([name, def]) => [name, await driver.list(c, def).catch((e: unknown) => (c.log.warn("hire.list", { module: NAME, fleet, driver: name, ...errFields(e) }), null))] as const)));
  const [[orders, waits], machines, sessions] = await Promise.all([
    d.batch([["SELECT * FROM orders"], [`SELECT name, count(*) AS n, count(*) FILTER (WHERE sent IS NULL AND ${LOUD}) AS due FROM waiting GROUP BY name`]]) as unknown as Promise<[Order[], { name: string; n: number; due: number }[]]>, w.platform.machines(fleet), w.platform.sessions(fleet),
  ]);
  // отдававший такт прервался, не дождавшись ответа, — стоит компьютер или уже нет. Списано — сразу сказано: между ними ждать больше некого
  const work: Promise<void>[] = (await d.all<{ frame: string }>("DELETE FROM waiting WHERE sent < ? RETURNING frame", now - SENT_MS)).map((x) => undelivered(c, JSON.parse(x.frame) as Frame, "исход неизвестен: ответа не было"));
  for (const [name, got] of lists)
    for (const x of got ?? [])
      if (!orders.some((o) => o.name === x.name && o.driver === name && o.state === "up")) {
        c.log.warn("hire.stray", { module: NAME, fleet, machine: x.name, driver: name, why: "у провайдера компьютер, которого заказ не держит, — уничтожен" });
        work.push(driver.destroy(c, defs.get(name)!, x.name).then(() => {}));
      }
  for (const o of orders) {
    const m = machines.find((x) => x.name === o.name), rows = sessions.filter((s) => machineOf(s.callsign) === o.name), { n, due } = waits.find((x) => x.name === o.name) ?? { n: 0, due: 0 }, list = lists.get(o.driver);
    work.push((async () => {
      const def = defs.get(o.driver)!, own = list?.find((x) => x.name === o.name);
      // прежний ещё стоит у провайдера — новый после того, как его добьёт сверка: имя у них одно
      if (o.state === "asleep") return wanted(o, rows, due, now) && list && !own ? raise(c, o, now) : undefined;
      await d.batch(bill(o, def, now));
      if (m?.online) return live(c, { ...o, paid: paidTo(o, def, now) }, def, own?.born ?? o.born, rows, n, now);
      if (list) await quiet(c, o, m, !!own?.alive, now);
    })());
  }
  // кто-то ждёт — следующий такт раньше минуты: компьютер ещё встаёт, поднят этим тактом или засыпает
  if (waits.some((x) => x.due)) await set(env, fleet, { id: NOW, kind: NAME, at: now + SOON_MS });
  // сбой одного заказа других не держит: причина — в журнал, следующий такт решает заново
  for (const r of await Promise.allSettled(work)) if (r.status === "rejected") c.log.error("hire.tick", { module: NAME, fleet, ...errFields(r.reason) });
  if (!defs.size) await drop(env, fleet, { id: NAME });
});

/* ===== Дорога к спящему ===== */

/** Позывной, под которым кадр поднимет сессию: открытие и побудка роли зовут машину, остальное — саму сессию, и открыть её не могут. */
function opensAs(f: Frame): string | undefined {
  const named = f.type === sessionOpen.name ? (f.spec as { name?: string }).name : f.type === roleWake.name ? String(f.name) : undefined;
  return named && `${named}@${machineOf(String(f.to))}`;
}

// кадр машине без связи: у заказанной — в ожидание, и такт встаёт сразу. Запрос без пометки wakes ждать некому: он спрашивает о живом
onAsleep(async (w, fleet, f) => {
  const env = bound as unknown as Env, name = machineOf(f.to)!, d = db(env, fleet), o = await d.first<Order>("SELECT * FROM orders WHERE name = ?", name);
  if (!o) return null;
  const id = f.id ?? "", no = (word: RefusalWord, why: string) => fail(id, word, why), def = contract.request(f.type);
  const c: World = { env, fleet, platform: w.platform, fetch: outbound, log };
  const rows = (await w.platform.sessions(fleet)).filter((s) => machineOf(s.callsign) === name);
  const queued = (await d.all<{ frame: string }>("SELECT frame FROM waiting WHERE name = ?", name)).map((x) => JSON.parse(x.frame) as Frame);
  if (def?.name === sessionRemove.name && o.state === "asleep" && queued.every((q) => q.priority === "quiet") && rows.length === 1 && rows[0]!.callsign === f.to) {
    await forget(c, o, `последняя сессия ${f.to} убрана`);
    return ok(id, {});
  }
  if (o.state === "asleep" && o.dead) return no("asleep", `компьютер ${name} не встал: ${o.why}. Закажите его снова — hire_order {driver: "${o.driver}", name: "${name}"}`);
  // спящего из-за денег не поднять — просящий узнаёт сразу, и просьба в очередь не ложится
  if (def?.wakes && o.state === "asleep" && f.priority !== "quiet") {
    const price = (await driversOf(c)).get(o.driver)?.sizes[o.size]?.price ?? 0, now = Date.now(), over = overWord(await d.all<Over>(OVER, ...overOf(o, price, now)));
    if (over) return no("over_limit", over);
  }
  // письмо ждёт подъёма здесь, здесь его и снимают — правилом Host: отменяет автор, тот же человек с любого устройства или та же сессия
  if (def?.name === messageCancel.name) {
    const all = (await d.all<{ id: number; frame: string }>("SELECT id, frame FROM waiting WHERE name = ? AND sent IS NULL", name)).map((x) => ({ id: x.id, frame: JSON.parse(x.frame) as Frame }));
    const letter = all.find((x) => x.frame.type === message.name && x.frame.to === f.to && x.frame.uuid === f.uuid), who = (a = "") => personOf(a) ?? a;
    if (letter && who(letter.frame.from) !== who(f.from)) return no("not_owner", `${f.to}: сообщение ${f.uuid} отправил ${letter.frame.from} — отменяет он`);
    const gone = !!letter && (await d.all("DELETE FROM waiting WHERE id = ? AND sent IS NULL RETURNING id", letter.id)).length > 0;
    if (gone) await changed(c, NAME);
    return ok(id, { cancelled: gone });
  }
  if (!def?.wakes) return no("asleep", `компьютер ${name} ${o.state === "up" ? "ещё встаёт" : "спит"}: его поднимет сообщение сессии или session_open`);
  const open = def.name === sessionOpen.name, callsign = def.target === "machine" ? opensAs(f) : f.to, known = queued.some((q) => opensAs(q) === callsign) || rows.some((s) => s.callsign === callsign);
  if (open && (f.number || !callsign)) return no("asleep", `компьютер ${name} ещё не встал: назовите имя сессии сами, spec.name без number, — свободный номер знает только он`);
  if (open && known) return no("name_taken", `имя ${callsign} занято`);
  if (def.target === "session" && !known) return no("not_found", `${f.type}: сессии ${f.to} нет на ${name}`);
  // папок на новом диске нет ни одной, а открывшему узнать это неоткуда: bad_dir пришёл бы, когда компьютер уже поднят и час оплачен
  const [put] = await d.all("INSERT INTO waiting (name, frame) SELECT name, ? FROM orders WHERE name = ? AND dead = 0 RETURNING id", JSON.stringify(open ? { ...f, mkdir: true } : f), name);
  if (!put) return no("asleep", `компьютер ${name} только что отпущен или не встал`);
  if (f.priority !== "quiet") await set(env, fleet, { id: NOW, kind: NAME, at: Date.now() });
  await changed(c, NAME);
  return ok(id, def.target === "machine" ? { callsign, queued: true } : { queued: true });
});

// к репозиториям заказа GitHub даёт токен этому компьютеру сверх списка флота
onRepos(async (env, fleet, machine) => {
  const o = await orderOf({ env, fleet }, machine);
  return o?.repos ? (JSON.parse(o.repos) as string[]) : [];
});

/** Заказ правит и отпускает заказавший человек или админ — как пропуск. */
async function mine(ctx: Ctx, name: string): Promise<Order | null> {
  const o = await orderOf(ctx, name);
  if (o && o.owner !== ctx.who.person && !ctx.who.admin) throw new Refusal("forbidden", `компьютер ${name} заказал другой человек: правит и отпускает заказ он или админ флота`);
  return o;
}
const world = (ctx: Ctx): World => ({ env: ctx.env, fleet: ctx.fleet, platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });

export const hire: Module = {
  name: NAME,
  handlers: [
    handle(hireSet, async (i, ctx) => {
      const d = db(ctx.env, ctx.fleet), ops: Op[] = [];
      if (i.driver) {
        const { name, def } = i.driver, used = await d.all<{ name: string; size: string }>("SELECT name, size FROM orders WHERE driver = ?", name), lost = used.filter((o) => !def?.sizes[o.size]);
        if (lost.length) throw new Refusal("in_use", `провайдером ${name} держатся компьютеры: ${lost.map((o) => `${o.name} (${o.size})`).join(", ")} — сначала отпустите их`);
        for (const x of Object.values(def?.sizes ?? {})) allowed(ctx.env, x.price);
        // провайдер отвечает и пускает — видно сразу, а не на первом заказе. Убирают или меняют его настройку — компьютеров, которых новая не увидит, у
        // прежней нет: добивать их стало бы некому
        const old = (await driversOf(ctx)).get(name), seen = def ? await driver.list(world(ctx), def) : [];
        const left = (old ? await driver.list(world(ctx), old).catch((e: unknown) => {
          if (def) { // прежняя не отвечает — её и чинят; что стояло у неё, служба уже не снимет
            ctx.log.warn("hire.set", { module: NAME, fleet: ctx.fleet, driver: name, ...errFields(e), left: used.map((o) => o.name) });
            return [];
          }
          throw new Refusal("in_use", `стоят ли у провайдера ${name} компьютеры, неизвестно: ${errFields(e).why}. Убрать его — после настройки, которая отвечает: hire_set с driver.def`);
        }) : []).filter((x) => !seen.some((y) => y.name === x.name));
        if (left.length) throw new Refusal("in_use", `у провайдера ${name} ещё стоят компьютеры: ${left.map((x) => x.name).join(", ")}. Отпущенные служба снимает раз в минуту, остальные — hire_release`);
        ops.push(def ? ["INSERT OR REPLACE INTO drivers (name, def) VALUES (?, ?)", name, JSON.stringify(def)] : ["DELETE FROM drivers WHERE name = ?", name]);
      }
      if (i.limit && (i.limit.month !== null || !i.limit.project)) {
        const held = await d.all<{ name: string; price: number }>("SELECT name, price FROM orders WHERE state = 'up' AND keep <> 'work' AND price > 0 AND (?1 = '' OR project = ?1)", i.limit.project ?? "");
        if (held.reduce((n, o) => n + o.price * MONTH_H, 0) > (i.limit.month ?? 0) + 1e-6) throw new Refusal("in_use", `предел меньше занятого: ${held.map((o) => `${o.name} — ${dollars(o.price * MONTH_H)} в месяц`).join(", ")} — сначала отпустите их`);
      }
      if (i.limit) ops.push(i.limit.month === null ? ["DELETE FROM limits WHERE project = ?", i.limit.project ?? ""] : ["INSERT OR REPLACE INTO limits (project, month) VALUES (?, ?)", i.limit.project ?? "", i.limit.month]);
      await d.batch(ops);
      if (i.driver?.def) await set(ctx.env, ctx.fleet, { id: NAME, kind: NAME, every: MINUTE });
      await changed(ctx, NAME);
      return {};
    }),

    handle(hireOrder, async (i, ctx) => {
      const c = world(ctx), d = db(ctx.env, ctx.fleet), now = Date.now(), defs = await driversOf(c), def = defs.get(i.driver);
      if (!def) throw new Refusal("no_driver", `провайдера ${i.driver} нет: ${[...defs.keys()].join(", ") || "ни одного не настроено — hire_set, только админ"}`);
      const size = i.size ?? Object.keys(def.sizes)[0]!;
      if (!def.sizes[size]) throw new Refusal("bad_input", `размера ${size} у ${i.driver} нет: ${Object.keys(def.sizes).join(", ")}`);
      // репозитории флота компьютер получает и так; открыть сверх них — то же право, что у списка флота
      if (i.repos?.length && !ctx.who.admin) throw new Refusal("forbidden", "repos открывает компьютеру репозитории сверх списка флота — это делает админ");
      if (i.keep === "always" && !i.name) throw new Refusal("bad_input", "keep: always — только с именем: повтор просьбы без имени поставил бы второй такой компьютер");
      const project = await projectFor(ctx, i.project).then((p) => p.id, (e: unknown) => {
        if (i.project === undefined && e instanceof Refusal && e.word === "no_project") return null;
        throw e;
      });
      const name = i.name ?? `p-${newId().slice(0, 4)}`, had = await mine(ctx, name);
      // общий предел — деньги владельца флота: участник заказывает там, где админ назвал предел проекту
      const pays = had && !i.project ? had.project : project;
      if (!ctx.who.admin && !(pays && (await d.first("SELECT 1 FROM limits WHERE project = ?", pays)))) throw new Refusal("forbidden", "компьютер заказывает админ, а участник — в проекте, которому админ назвал предел денег");
      if (had) {
        if (had.state === "up" && had.driver !== i.driver) throw new Refusal("in_use", `компьютер ${name} сейчас у ${had.driver}: другой провайдер — когда он уснёт или после hire_release`);
        const next: Order = { ...had, driver: i.driver, size: i.size || had.driver !== i.driver ? size : had.size, keep: i.keep ?? had.keep, repos: i.repos ? JSON.stringify(i.repos) : had.repos, project: i.project ? project : had.project };
        // спящего поднимает такт, как и по письму; предел — сразу: держать до конца месяца — занять его на все часы
        const rise = had.state === "asleep" && (!!had.why || next.keep !== "work"), price = rise || (next.keep !== "work" && had.keep === "work") ? def.sizes[next.size]!.price : 0, [over] = (await d.batch([
          [OVER, ...overOf(next, price, now)],
          [`UPDATE orders SET driver = ?7, size = ?8, keep = ?9, repos = ?10, project = ?11, by = ?12, base = ?13, dead = 0, why = CASE state WHEN 'up' THEN why END WHERE name = ?2 AND NOT EXISTS (${OVER})`, ...overOf(next, price, now), next.driver, next.size, next.keep, next.repos, next.project, ctx.who.addr, ctx.origin],
        ])) as unknown as [Over[]];
        const why = overWord(over);
        if (why) throw new Refusal("over_limit", why);
        await changed(ctx, NAME);
        if (rise) await set(ctx.env, ctx.fleet, { id: NOW, kind: NAME, at: now });
        return { name };
      }
      const there = (await ctx.platform.machines(ctx.fleet)).find((m) => m.name === name);
      if (there?.online) throw new Refusal("name_taken", `машина ${name} на связи: заказ ставит новый компьютер под этим именем, только когда её нет`);
      const o: Order = { name, driver: i.driver, size, keep: i.keep ?? "work", repos: i.repos ? JSON.stringify(i.repos) : null, project, owner: there?.owner ?? ctx.who.person, by: ctx.who.addr, base: ctx.origin, state: "asleep", since: now, born: 0, price: 0, paid: 0, tries: 0, met: 0, used: 0, named: i.name ? 1 : 0, dead: 0, why: null };
      if (there && there.owner !== ctx.who.person && !ctx.who.admin) throw new Refusal("name_taken", `имя ${name} носит машина другого человека`);
      const [fresh] = await d.all("INSERT OR IGNORE INTO orders (name, named, driver, size, keep, repos, project, owner, by, base, state, since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING name", o.name, o.named, o.driver, o.size, o.keep, o.repos, o.project, o.owner, o.by, o.base, o.state, o.since);
      if (!fresh) throw new Refusal("name_taken", `компьютер ${name} уже заказан другой просьбой: правит его следующий hire_order с этим именем`);
      try {
        await start(c, o, now, ctx.who);
      } catch (e) {
        // не заказан — записи нет: спросивший узнаёт сразу. Своя машина под этим именем остаётся; а отказал уже провайдер — остаётся и заказ: имя за ним
        if (!there) await forget(c, o, "заказ не вышел");
        else if ((await orderOf(c, name))?.state === "up") await broken(c, o, (e as Refusal).why ?? String(e));
        else {
          await d.run("DELETE FROM orders WHERE name = ?", name);
          await dismiss(c, name, "заказ не вышел");
        }
        throw e;
      }
      return { name };
    }),

    handle(hireRelease, async ({ name }, ctx) => {
      const c = world(ctx), o = await mine(ctx, name);
      if (!o) throw new Refusal("no_order", `заказа ${name} нет`);
      await letGo(c, name);
      if (o.state === "up") await putAway(c, o, Date.now());
      await forget(c, o, `отпустил ${ctx.who.addr}`);
      return {};
    }),

    handle(hireGet, async (_i, ctx) => {
      const [orders, waits, spent, limits] = (await db(ctx.env, ctx.fleet).batch([
        ["SELECT * FROM orders ORDER BY name"], ["SELECT name, frame FROM waiting ORDER BY id"], ["SELECT name, project, sum FROM spent WHERE month = ?", monthOf(Date.now())], ["SELECT * FROM limits ORDER BY project"],
      ])) as unknown as [Order[], { name: string; frame: string }[], Spent[], { project: string; month: number }[]];
      const { who } = ctx, sum = (list: Spent[]) => Number(list.reduce((n, s) => n + s.sum, 0).toFixed(4)), mineOnly = new Set(who.admin ? [] : (await ctx.platform.projects(ctx.fleet)).filter((p) => p.members.includes(who.person)).map((p) => p.id));
      const projects = [...new Set([...limits.map((l) => l.project), ...spent.map((s) => s.project)])].filter((p) => p && (who.admin || mineOnly.has(p))).sort();
      const fleet = limits.find((l) => !l.project)?.month;
      return {
        orders: orders.filter((o) => who.admin || o.owner === who.person || canReach(who, o.name)).map((o): HireOrder => {
          const frames = waits.filter((x) => x.name === o.name).map((x) => JSON.parse(x.frame) as Frame), opens = [...new Set(frames.flatMap((f) => opensAs(f) ?? []))];
          return {
            name: o.name, driver: o.driver, size: o.size, keep: o.keep, owner: o.owner, by: o.by, state: o.state === "up" && !o.met ? "rising" : o.state, since: o.since, spent: sum(spent.filter((s) => s.name === o.name)),
            ...(o.repos ? { repos: JSON.parse(o.repos) as string[] } : {}), ...(o.project ? { project: o.project } : {}), ...(o.state === "up" ? { born: o.born } : {}), ...(frames.length ? { waits: frames.length } : {}), ...(opens.length ? { opens } : {}), ...(o.why ? { why: o.why } : {}),
          };
        }),
        drivers: [...(await driversOf(ctx))].map(([name, d]) => ({ name, ...(foreignOf(d) ? { foreign: true } : {}), sizes: d.sizes })),
        spent: sum(spent), ...(fleet === undefined ? {} : { limit: fleet }),
        projects: projects.map((project) => { const limit = limits.find((l) => l.project === project)?.month; return { project, spent: sum(spent.filter((s) => s.project === project)), ...(limit === undefined ? {} : { limit }) }; }),
      };
    }),
  ],
  // предел убранного проекта — запись о нём; заказы остаются людям, которые их сделали, и тратят предел флота
  async gone(env, _w, fleet, project) {
    await db(env, fleet).batch([["DELETE FROM limits WHERE project = ?", project], ["UPDATE orders SET project = NULL WHERE project = ?", project]]);
  },
};
