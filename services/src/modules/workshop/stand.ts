// О том, что стоит, говорят по очереди: на ком тикет → кто поручил → хозяин его доски → человек. Кто стоит, с какого часа и кого держит, решает
// standing.ts; здесь — кому и когда сказать. Каждому — один раз, пока тикет не тронут, человеку — раз в сутки. Кончается очередь человеком,
// когда за тикетом ждут или сказать больше некому; тикет, за которым никто не ждёт, — очередь, а не остановка: её видно на досках. Кто
// услышать не может — остановлен, без связи, — пропущен сразу, и строка ждать его не кладётся: она копилась бы каждый проход.
import { bySerial, errFields, HUMAN, shopPath } from "@sb/protocol";
import type { Op } from "../../records.ts";
import { sendTo } from "../reach/contract.ts";
import { history, holderName, idOf, NAME, peopleOf, said, type Shop, type Stored } from "./base.ts";
import type { Step } from "./standing.ts";
import { letter, poke, readyOf, withHuman, type Worker, workerOf } from "./wake.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Сколько тикетов называет одна побудка и одно уведомление: об остальных скажет следующий проход. */
const LINES_MAX = 20;
/** Стоящий корень: с какого часа и каков его предел, чего ждёт сам (запрос, проверка), кто стоит за ним и чья о нём очередь. */
export type Root = { t: Pick<Stored, "n" | "board" | "title" | "holder" | "moved">; stands: number; limit: number; waits: string[]; chain: number[]; steps: Step[]; asker?: string };
/** Номер ступени очереди — он же лежит в said; человек — последний. */
const STEP: Record<Step["to"], number> = { holder: 1, asker: 2, owner: 3 }, PERSON = 4;

const span = (ms: number) => (ms < 2 * DAY ? `${Math.floor(ms / HOUR)} ч` : `${Math.floor(ms / DAY)} дн`);
const behind = (project: string, chain: number[]) => (chain.length ? `; за ним ${chain.length}: ${chain.slice(0, 5).map((n) => idOf(project, n)).join(", ")}${chain.length > 5 ? " и ещё" : ""}` : "");
const onWhat = (waits: string[]) => (waits.length ? `, ждёт ${waits.join(", ")}` : "");
/** Строка о стоящем: держателю — о его тикете, поручившей и хозяину доски — кто держит и что можно сделать. */
function lineOf(sh: Shop, r: Root, step: number, who: string | undefined, why: string, now: number): string {
  const head = `${idOf(sh.project, r.t.n)} «${r.t.title}»`, stood = span(now - r.stands);
  return step === STEP.holder
    ? `— держишь ${head}, и он стоит ${stood}${onWhat(r.waits)}${behind(sh.project, r.chain)}. Продолжи, отдай на доску (give) или назови час — board_do {do: "add", ticket, in, or}`
    : `— стоит ${stood}: ${head}, ${step === STEP.asker ? "поручила ты, " : ""}${who ? `держит ${who}${why ? ` — ${why}` : ""}` : "свободен"}${onWhat(r.waits)}${behind(sh.project, r.chain)}. ${step === STEP.asker ? "Спроси держателя, передай другой (give с to), отдай на доску (give) или закрой" : `Возьми, позови роль, разрежь, сними или назови час — board_do {do: "add", ticket, in, or}`}`;
}

/** Сказать о стоящих тем, чья очередь. Первому — сразу, как тикет встал; следующему — через предел, человеку после хозяина доски — через
 *  сутки. Хозяину доски, занятому с человеком, — письмом, которое хода не начинает. Одному адресату — одна побудка: сверху то, за чем ждут больше. Адресаты слышат разом: молчащая машина держит запрос две минуты —
 *  весь предел прохода. Не принял — в этот же проход следующему. */
export async function nudge(sh: Shop, roots: Root[], now: number): Promise<void> {
  if (!roots.length) return;
  const sessions = await sh.sessions(), deaf = new Set<string>();
  const told = new Map((await sh.d.all<{ n: number; step: number; at: number }>("SELECT n, step, at FROM said")).map((x) => [x.n, x]));
  const mark = (n: number, step: number): Op => ["INSERT INTO said (n, step, at) VALUES (?1, ?2, ?3) ON CONFLICT (n) DO UPDATE SET step = ?2, at = ?3", n, step, now];
  const log = (r: Root, word: string, who: string, text: string) =>
    history(sh, { msg: "stand", kind: word, who, text, data: { ticket: idOf(sh.project, r.t.n), board: r.t.board, behind: r.chain.length, stood: now - r.stands, to: who } });
  /** Кого зовут на ступени: держателя, поручившую либо работника роли-хозяина. Самого держателя вторым не зовут, поручившую — если ей
   *  на её ступени уже сказано; кто в этот проход побудку не принял, — не зовут снова. */
  const earOf = async (r: Root, to: Step["to"], step = 0): Promise<Worker | undefined> => {
    if (to === "owner") return readyOf(sh, sh.def.boards[r.t.board]!.owner, (x) => deaf.has(x.callsign) || (!!x.row && (x.row.serial === r.t.holder || (step === STEP.asker && x.row.serial === r.asker))));
    const me = workerOf(sh, bySerial(sessions, to === "asker" ? r.asker : r.t.holder));
    return me && !deaf.has(me.callsign) ? me : undefined;
  };
  /** Чья очередь сейчас: ступень и работник, человек (без ear) или никто — ещё рано. Тикет двигался после сказанного — счёт заново. */
  const next = async (r: Root) => {
    const last = told.get(r.t.n), was = last && last.at >= r.t.moved ? last : undefined;
    if (was && now - was.at < r.limit) return null;
    let why = "";
    for (const { to, why: no } of r.steps) {
      if (STEP[to] <= (was?.step ?? 0)) continue;
      const ear = no ? undefined : await earOf(r, to, was?.step);
      if (ear) return { r, step: STEP[to], word: to as string, ear, quiet: to === "owner" && withHuman(ear), why };
      why ||= no ?? "";
    }
    if (was && was.step >= STEP.owner && now - was.at < DAY) return null;
    // никто не ждёт, а хозяин доски слышал или на месте — человеку знать не о чем
    if (!r.chain.length && (was?.step === STEP.owner || r.steps.some((x) => x.to === "owner" && !x.why) && await readyOf(sh, sh.def.boards[r.t.board]!.owner, (x) => deaf.has(x.callsign)))) return null;
    return { r, step: PERSON, word: "human", ear: undefined, quiet: false, why };
  };
  type Turn = NonNullable<Awaited<ReturnType<typeof next>>>;
  /** Кому и как: занятый с человеком о своих тикетах слышит побудкой, а о тикетах своей доски — письмом. */
  const heardBy = ({ ear, quiet }: Turn) => (ear ? [`${ear.callsign} ${quiet}`] : []);
  const people: Turn[] = [];
  let left = [...roots].sort((a, b) => b.chain.length - a.chain.length || a.stands - b.stands), heard = false, off = false;
  while (left.length) {
    const turns = (await Promise.all(left.map(next))).filter((x) => x !== null);
    people.push(...turns.filter((x) => !x.ear));
    const refused: Root[] = [];
    await Promise.all([...new Set(turns.flatMap(heardBy))].map(async (key) => {
      const all = turns.filter((x) => heardBy(x)[0] === key), { quiet, ear } = all[0]!, to = ear!.callsign, mine = all.slice(0, LINES_MAX), lines = mine.map((x) => lineOf(sh, x.r, x.step, x.r.t.holder ? holderName(x.r.t.holder, sessions) : undefined, x.why, now));
      const aside = { lines, marks: mine.map((x) => mark(x.r.t.n, x.step)) }, got = await (quiet ? letter(sh, ear!, aside) : poke(sh, ear!, "stand", aside));
      if (got.sent) {
        heard = true;
        for (const [i, x] of mine.entries()) await log(x.r, x.word, to, lines[i]!);
      } else if (got.failed) {
        deaf.add(to);
        refused.push(...all.map((x) => x.r));
      } else off = true;
    }));
    // пауза встала посреди прохода: остальное скажет первый проход после неё
    if (off) break;
    left = refused;
  }
  // человеку — одно уведомление на проект в сутки: что стоит, сколько за ним и почему некому
  if (!off && people.length && now - (told.get(0)?.at ?? 0) >= DAY) {
    // в двадцатку первыми идут те, о ком человеку ещё не говорили: иначе до остальных очередь не дошла бы никогда
    const heardAt = ({ r }: Turn) => { const x = told.get(r.t.n); return x?.step === PERSON ? x.at : 0; };
    const named = new Set([...people].sort((a, b) => heardAt(a) - heardAt(b)).slice(0, LINES_MAX)), mine = people.filter((x) => named.has(x));
    const lines = mine.map(({ r, why }) => `${span(now - r.stands)} — «${r.t.title}»${r.chain.length ? `, за ним ${r.chain.length}` : ""}${why ? `: ${why}` : ""}`);
    for (const to of await peopleOf(sh))
      await sendTo({ env: sh.env, fleet: sh.fleet, platform: sh.w.platform, fetch: sh.w.fetch, log: sh.w.log }, { to, title: `Стоит без движения: ${people.length}`, text: lines.join("\n"), kind: "alert", subject: `stand/${sh.project}`, path: shopPath(sh.project), force: true })
        .catch((e: unknown) => sh.w.log.warn("человеку о стоящем не сказано", { module: NAME, fleet: sh.fleet, project: sh.project, to, ...errFields(e) }));
    await sh.d.batch([mark(0, PERSON), ...mine.map((x) => mark(x.r.t.n, PERSON))]);
    for (const [i, x] of mine.entries()) await log(x.r, "human", HUMAN, lines[i]!);
    heard = true;
  }
  // открытые страницы видят, что стоит, не опрашивая доски
  if (heard) await said(sh);
}
