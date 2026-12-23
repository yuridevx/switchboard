// Ссылки тикета и факты о них: что можно положить в ссылки, где они замыкают кольцо, чем кончился запрос на слияние и что ответила проверка —
// и факт, с которым сессия закрывает тикет «сделано». О записи тикета модуль не знает.
import { type CheckDef, checkOutcome, checkRun, fill, linkOf, prOf, Refusal, WORKSHOP, WorkshopDef } from "@sb/protocol";
import type { Ctx, Outside } from "../../env.ts";
import { ask } from "../../machine.ts";
import type { Db, Op } from "../../records.ts";
import { prOutcome } from "../github/contract.ts";
import { checksOf, cut, holding, idOf, numberOf, OUTCOME, ownOf, type Shop, type Stored, waiting } from "./base.ts";
import { loop } from "./standing.ts";

/** Запуск проверки проекта о тикете: команда определения на своей машине, с номером тикета и позывным держателя. Один запуск и «сделано»
 *  держателя, и проходу по расписанию. Ответ — итог запуска и непустые строки вывода; машина не ответила — why. */
export async function ran(w: Pick<Outside, "platform">, fleet: string, trace: string, project: string, c: CheckDef, n: number, holder: string): Promise<{ why: string } | { got: { state: string; code?: number }; word: "pass" | "early" | "fail"; out: string[] }> {
  const cmd = { ...c, run: fill(c.run, { id: idOf(project, n), holder }) };
  const r = await ask(w, fleet, trace, WORKSHOP, { type: "shell.run", ...checkRun(cmd) });
  if (!r.ok) return { why: r.why };
  const got = r.result as { state: string; code?: number; out?: string };
  return { got, word: checkOutcome(cmd, got).word, out: (got.out ?? "").trim().split("\n").map((l) => l.trim()).filter(Boolean) };
}

/** Кольцо ожиданий, которое замкнула бы ссылка тикета self: путь по ссылкам открытых тикетов от него и обратно; кольца нет — null. Ссылка
 *  на себя — тоже кольцо. gone — тикет, который этим же действием закрывается (дубль при слиянии): через него путь не идёт. holds — тикет этим
 *  действием начинает держать: вопрос человеку взяли или унесли с его доски. */
export async function ring({ d, project, def }: Pick<Shop, "d" | "project" | "def">, self: number, links: string[], { gone, holds }: { gone?: number; holds?: boolean } = {}): Promise<string[] | null> {
  if (!links.length) return null;
  const me = idOf(project, self);
  // вопрос человеку никого не держит: через него путь не идёт
  const open = await holding(d, project, def);
  if (gone !== undefined) open.delete(idOf(project, gone));
  if (!open.has(me) && !holds) return null;
  return loop(open, me, links);
}

/** Ссылка, замыкающая кольцо, — отказ: тикеты ждали бы друг друга вечно. Он называет путь и оба выхода. */
export async function ringless(sh: Pick<Shop, "d" | "project" | "def">, self: number, links: string[], gone?: number): Promise<void> {
  const path = await ring(sh, self, links, { gone });
  if (path) throw new Refusal("bad_input", `ссылка ${path[1]} замыкает кольцо ожиданий: ${path.join(" → ")} — тикеты ждали бы друг друга вечно. Справку о тикете пиши в часть для машин (machine), а не в ссылки; нужно именно это ожидание — сними встречную ссылку: do "add", ticket "${path[path.length - 2]}", unlink ["${path[0]}"]`);
}

/** Исход запроса на слияние — один на все тикеты с этой ссылкой: лёг — запроса они больше не ждут; запрос открыт снова (null) — ждут опять.
 *  Час исхода — первый: запрос спрашивают и после. Слитый открытым не бывает: «открыт» о нём — прежний ответ GitHub в первые секунды, и исход остаётся. */
export const decide = (link: string, word: "merged" | "closed" | null): Op => !word ? ["DELETE FROM facts WHERE link = ? AND word = 'closed'", link] : ["INSERT INTO facts (n, link, word, at) VALUES (0, ?1, ?2, ?3) ON CONFLICT (n, link) DO UPDATE SET at = iif(word = ?2, at, ?3), word = ?2", link, word, Date.now()];

/** Ссылки при записи: тикет проекта и запрос на слияние должны существовать; кольца ожиданий ссылка не замыкает. Запрос читается у GitHub в
 *  момент записи; у слитого и закрытого исход — ответом: события о нём уже не будет, и тикет ждал бы вечно. Исход ложится сразу и остаётся,
 *  даже когда само действие потом отказано: он о запросе, а не о тикете. GitHub не ответил о репозитории — ссылка принята: это видно в отказе
 *  «сделано». */
export async function vetted(ctx: Pick<Ctx, "env" | "fleet" | "fetch" | "platform" | "trace">, sh: Pick<Shop, "d" | "project" | "def">, self: number | null, links: string[], gone?: number): Promise<void> {
  const bad = (why: string) => new Refusal("bad_input", why), { d, project } = sh;
  for (const l of links) {
    if (l.startsWith("wait:")) throw bad(`ссылка ${l}: такое событие никто не пришлёт. Срок — in и or; чужая работа — её тикет в links; условие снаружи — check:имя с расписанием; слово человека — вопрос на его доску`);
    const n = ownOf(project, l), link = prOf(l), pr = link?.split("#");
    if (n !== undefined && !(await d.first("SELECT n FROM tickets WHERE n = ?", n))) throw bad(`тикета ${l} нет`);
    const word = pr ? await prOutcome(ctx, pr[0]!, Number(pr[1])).catch((e: unknown) => { if (!(e instanceof Refusal)) throw e; if (e.word === "no_pr") throw bad(`ссылка ${l}: ${e.why}`); return undefined; }) : undefined;
    if (word !== undefined) await d.batch([decide(link!, word)]);
  }
  if (self !== null) await ringless(sh, self, links, gone);
}

/** Чего тикету не хватает до «сделано»: число книги, ожидание (waiting) или проверка без «да». */
export type Lack = { kind: "number" | "wait" | "check"; link: string; text: string };
/** Условие «сделано» — одно держателю, книге, проверке и строке о ссылке: у каждого из тикетов названо, чего не хватает. met — что зовущий уже
 *  выполнил или спросит сам. Проверку без расписания спрашивают в миг «сделано», до него её «да» нет ни у кого. */
export async function lacks({ d, project, def }: Pick<Shop, "d" | "project" | "def">, tickets: { n: number; links: string }[], met: (link: string, n: number) => boolean): Promise<Map<number, Lack[]>> {
  const waits = await waiting(d, project, def, tickets), WORD: Record<string, string> = { no: "нет", failed: "не запущена", lost: "не запущена" };
  const said = new Map((tickets.length ? await d.all<{ n: number; name: string; word: string; text: string }>("SELECT n, name, word, text FROM answers WHERE n IN (SELECT value FROM json_each(?))", JSON.stringify(tickets.map((t) => t.n))) : []).map((a) => [`${a.n} ${a.name}`, a]));
  return new Map(tickets.map((t) => {
    const held = waits.get(t.n)!.waits.map((text): Lack => ({ kind: "wait", link: text.split(" ")[0]!, text })), of = new Map(held.map((x) => [x.link, x]));
    return [t.n, (JSON.parse(t.links) as string[]).flatMap((link): Lack[] => {
      const { kind, name } = linkOf(link), a = said.get(`${t.n} ${name}`), wait = of.get(link);
      if (met(link, t.n)) return [];
      if (wait) return [wait];
      if (kind === "number") return def.numbers[name] ? [{ kind, link, text: link }] : [];
      return kind === "check" && a?.word !== "yes" ? [{ kind, link, text: a ? `${link} — ${WORD[a.word]}${a.text ? `: ${a.text}` : ""}` : link }] : [];
    })];
  }));
}
/** Число закрывает книга, а проверку без расписания спрашивает держатель своим «сделано»: вместе тикет не закрыл бы никто. */
export function closable(def: WorkshopDef, links: string[]): void {
  const number = numberOf(def, links), check = checksOf(links).find((c) => def.checks[c] && !def.checks[c].every);
  if (number && check) throw new Refusal("bad_input", `${number} и check:${check} вместе тикет не закроют: число закрывает книга метрик, а проверку без расписания спрашивает держатель. Оставь одну ссылку либо дай проверке расписание (every) в определении`);
}

/** Факт, с которым сессия закрывает тикет «сделано», — только держателю: слитый запрос на слияние из ссылок либо закрытые тикеты из
 *  ссылок, хотя бы один — «сделано»; исход читается у самих тикетов, копии его нет. Пока тикет чего-то ждёт (waiting — запроса без исхода,
 *  открытого тикета), факта нет — и при слитом запросе. Слово сессии фактом не бывает: не держателю — отказ при любой роли. Тикет числа
 *  закрывает книга, слитый запрос его не закрывает. Запрос из ссылок без исхода спрашивается у GitHub в момент вопроса: событие о слиянии
 *  приходит только тикетам, у которых ссылка уже была, — слитый до ссылки ложится фактом здесь.
 *  Тикет со ссылками на проверки проекта (check:имя) закрывает только «да» каждой: команда определения идёт на своей машине в момент
 *  вопроса, когда тикет больше ничего не ждёт; код 0 — факт, иначе отказ с её выводом. Слитый запрос и закрытые тикеты из ссылок такой
 *  тикет без «да» проверки не закрывают: проверка — названное условие. Повторов команды нет.
 *  Факта нет — отказ называет, чего не хватило, и все пути. */
export async function proof(ctx: Pick<Ctx, "env" | "fleet" | "fetch" | "platform" | "trace">, d: Db, project: string, def: WorkshopDef, t: Stored, mine: boolean, holder: string): Promise<{ fact: string; way: string }> {
  const no = (why: string) => new Refusal("no_fact", `${why}. «Сделано» принимается только с фактом: слитый запрос на слияние из links (строку «слит» напишет система) — когда тикет больше ничего не ждёт и не несёт числа; закрытые тикеты из links — все закрыты и хотя бы один «сделано»; число книги в цели (links: number:имя — закроет книга метрик); проверка проекта ответила «да» (links: check:имя из определения); человек. Свяжи тикет с запросом, тикетом, числом книги или проверкой (links)`);
  const links = JSON.parse(t.links) as string[];
  const number = numberOf(def, links);
  const book = () => no(`тикет числа ${number} закрывает книга метрик, когда число в цели`);
  if (!mine) throw number ? book() : no(`тикет ${idOf(project, t.n)} ты не держишь: «сделано» от сессии — только его держателю`);
  if (number) throw book();
  const waits: string[] = [];
  // ответа проверки «сделано» не ждёт: держатель спрашивает её сам, этим же действием
  for (const { link: l } of (await lacks({ d, project, def }, [t], (l) => linkOf(l).kind === "check")).get(t.n)!) {
    const pr = prOf(l), at = pr?.split("#");
    // GitHub не ответил о запросе (приложение не допущено к репозиторию, запроса нет) — тикет ждёт его дальше, причина — в отказе
    const is = at ? await prOutcome(ctx, at[0]!, Number(at[1])).catch((e: unknown) => { if (e instanceof Refusal) return { why: e.why ?? e.word }; throw e; }) : null;
    if (typeof is === "string") await d.batch([decide(pr!, is)]);
    else waits.push(is ? `${l} (${is.why})` : l);
  }
  if (waits.length) throw no(`тикет ждёт ${waits.join(", ")}: запрос на слияние без исхода и открытый тикет «сделано» держат`);
  // каждая проверка из ссылок — названное условие: идут по порядку ссылок, первое «нет» — отказ
  const passed: string[] = [];
  for (const check of new Set(checksOf(links))) {
    const c = def.checks[check];
    if (!c) throw no(`проверки ${check} в определении мастерской нет${Object.keys(def.checks).length ? `: есть ${Object.keys(def.checks).join(", ")}` : ""}`);
    const r = await ran(ctx, ctx.fleet, ctx.trace, project, c, t.n, holder);
    if ("why" in r) throw no(`проверка «${c.title}» не запущена: ${r.why}`);
    const { got, word, out } = r;
    if (word !== "pass")
      throw no(`проверка «${c.title}» ответила ${word === "early" ? "«рано»" : `«нет» — ${got.state === "timeout" ? `не уложилась в ${c.for}` : got.state === "failed" || got.state === "done" ? `код ${got.code}` : got.state}`}${out.length ? `: ${out.slice(0, CHECK_LINES).map((l) => cut(l)).join(" · ")}` : ""}`);
    passed.push(`проверка «${c.title}» прошла${out.length ? `: ${cut(out[0]!)}` : ""}`);
  }
  if (passed.length) return { fact: passed.join("; "), way: "check" };
  const pr = await d.first<{ link: string }>("SELECT link FROM facts WHERE word = 'merged' AND link IN (SELECT value FROM json_each(?)) ORDER BY at DESC", JSON.stringify(links.map(prOf).filter(Boolean)));
  if (pr) return { fact: `запрос ${pr.link} слит`, way: "pr" };
  const ns = [...new Set(links.flatMap((l) => ownOf(project, l) ?? []))].filter((n) => n !== t.n);
  // открытым среди них бывает только вопрос человеку: он не держит и куском не считается
  const refs = ns.length ? await d.all<Pick<Stored, "n" | "outcome">>("SELECT n, outcome FROM tickets WHERE n IN (SELECT value FROM json_each(?)) AND state = 'closed' ORDER BY n", JSON.stringify(ns)) : [];
  if (refs.some((r) => r.outcome === "done")) return { fact: `тикеты из ссылок закрыты: ${refs.map((r) => `${idOf(project, r.n)} — ${OUTCOME[r.outcome!]}`).join(", ")}`, way: "tickets" };
  throw no(refs.length ? `среди тикетов из ссылок (${refs.map((r) => idOf(project, r.n)).join(", ")}) нет закрытого «сделано»` : "факта у тикета нет");
}

/** Сколько первых строк вывода проверки, ответившей «нет», идёт в отказ. */
const CHECK_LINES = 5;
