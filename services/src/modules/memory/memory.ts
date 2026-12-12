// Память проекта у служб. Текст проекта живёт в git, читает и пишет его машина из своего клона; своих записей о тексте у службы нет.
// Служба делает три дела. Сигнал машины о новом коммите ветки: машинам и страницам — кадр «изменилось», проекту — события из исхода
// проверки записи (запись положена, сайт тронут, закреплено, названо нарушенным), сайту из папки sites/<имя> — адрес, а убранному —
// снятие адреса. Запросы экрана: реестр, журнал, поиск, «что получит сессия» и слово человека — участнику проекта, машине на связи;
// какой — решает machineFor, правило одно. Очередь на слово: раз в сутки реестр спрашивается у машины, и очередь выше предела
// уходит тому, кто её разберёт.
// Своя запись одна: коммиты, о которых сигнал уже принят, — повтор сигнала (машина сверяется после восстановления связи) событий не даёт.
import { FLEET, home, queueMax } from "@memory/core";
import {
  CALL_MS, changedWhat, DOCS_SITE, kindOf, type LogEntry, MACHINE_RULES, machineOf, MEMORY, memoryBook, memoryGrep, memoryLog, type MemoryPart, memoryPushed, memorySay, memoryText, newId,
  PART_WORD, projectBook, projectGrep, projectLog, projectSay, projectText, Refusal, type RequestDef, SiteName, within,
} from "@sb/protocol";
import { type Bound, changed, type Ctx, type Env, handle, type Module, type Outside } from "../../env.ts";
import { relay } from "../../machine.ts";
import { member, projects } from "../../project.ts";
import { records } from "../../records.ts";
import { drop, ensure, on } from "../clock/contract.ts";
import { worked } from "../factory/contract.ts";
import { dropGitSite, gitSite } from "../sites/contract.ts";
import { event, raise } from "../work/contract.ts";

const NAME = "memory";
/** Адрес автора у событий памяти и у запросов машине. */
const FROM = MEMORY;
const DAY = 86_400_000;
/** Сколько помнится принятый коммит: повтор сигнала приходит с восстановлением связи машины — через минуты, а не недели. */
const KEEP = 7 * DAY;
/** Очередь на слово считается за те же дни, что предел проверки записи: сколько секций человек закрепил за неделю. */
const QUEUE_DAYS = 7;
/** Вид правила часов: срок очереди на слово человека, по одному на проект. */
const QUEUE = "memory.queue";
/** Ключи событий памяти у проекта-мастерской: тикет на доске событий. */
const FIXED = "memory/fixed", QUEUE_SUBJECT = "memory/queue";
const SCHEMA = ["CREATE TABLE IF NOT EXISTS pushed (repo TEXT NOT NULL, sha TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (repo, sha))"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);
const outside = (ctx: Ctx): Outside => ({ platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });

/** Машина, которая ответит о памяти проекта: на связи и с Host (машина для скриптов клона не держит). Первой — та, где живут сессии
 *  проекта: клон у неё тёплый; иначе любая на связи — ветку она получит. Читается картина флота в момент вопроса. Ни одной — отказ offline. */
export async function machineFor(w: Pick<Outside, "platform">, fleet: string, project: string): Promise<string> {
  const [machines, sessions] = await Promise.all([within(w.platform.machines(fleet), CALL_MS, "платформа не назвала машины"), within(w.platform.sessions(fleet), CALL_MS, "платформа не назвала сессии")]);
  const up = machines.filter((m) => m.online && m.kind !== "scripts").map((m) => m.name);
  const warm = new Set(sessions.filter((s) => s.spec.project === project).map((s) => machineOf(s.callsign)));
  const name = up.find((m) => warm.has(m)) ?? up[0];
  if (!name) throw new Refusal("offline", "нет машины на связи: память проекта читает и пишет машина флота из своего клона");
  return `@${name}`;
}

/** Запрос экрана: спросивший — участник проекта; запрос идёт машине, её ответ или отказ — спросившему как есть. */
const screen = <I extends { project: string }, O>(def: RequestDef<I, O>, to: RequestDef<I & { to: string }, O>): Bound =>
  handle(def, async (i, ctx) => {
    await member(ctx, i.project);
    return (await relay(ctx, ctx.fleet, ctx.trace, FROM, { ...i, type: to.name, to: await machineFor(ctx, ctx.fleet, i.project) })) as NoInfer<O>;
  });

const short = (commit: string) => commit.slice(0, 8);

// срок очереди на слово: ждущих секций больше предела и старшая ждёт дольше суток — событие тому, кто очередь разберёт. Это пост правила
// fixed (у мастерской — доска событий); принять некому — сессия, которая последней предложила ждущую секцию. Открытый тикет получает
// заметку, второго нет. Реестр и журнал — у машины: служба их не хранит.
on(QUEUE, async (env, fleet, input, w) => {
  const { project } = input as { project: string };
  const trace = newId("t"), fields = { module: NAME, fleet, project };
  try {
    const to = await machineFor(w, fleet, project);
    const { parts } = (await relay(w, fleet, trace, FROM, { type: memoryBook.name, to, project })) as { parts: MemoryPart[] };
    // секции общей папки флота ждут слова не у этого проекта; секция без времени ждёт «с этой минуты» и старшей не бывает
    const waits = parts.filter((p) => p.state === "ask" && !p.shared).sort((a, b) => (a.src?.at ?? w.now) - (b.src?.at ?? w.now));
    if (!waits.length || w.now - (waits[0]!.src?.at ?? w.now) <= DAY) return;
    const { log } = (await relay(w, fleet, trace, FROM, { type: memoryLog.name, to, project })) as { log: (LogEntry & { shared?: boolean })[] };
    const done = log.filter((e) => e.what === "yes" && e.who.startsWith("~") && !e.shared && e.at > w.now - QUEUE_DAYS * DAY).length, max = queueMax(done);
    if (waits.length <= max) return;
    const age = (p: MemoryPart) => `${Math.floor((w.now - (p.src?.at ?? w.now)) / 3_600_000)} ч`;
    const title = `Очередь на слово человека: ${waits.length} секций при пределе ${max}`;
    const text = [
      `Слова человека в проекте ждут ${waits.length} секций при пределе ${max} (за ${QUEUE_DAYS} дней он закрепил ${done}), старшая — ${age(waits[0]!)}: столько он не разберёт. Разбери очередь: на слове оставь цель и границы — то, что решает он; остальные секции сделай рабочими (сними с них знак 🟡) или сведи в одну.`,
      ...waits.map((p, n) => `${n + 1}. ${p.title} (запись ${p.doc}${p.name ? `, секция ${p.name}` : ""}, ждёт ${age(p)})`),
    ].join("\n");
    try {
      const { id, note } = await event(env, w, fleet, { project, rule: MACHINE_RULES.fixed, subject: QUEUE_SUBJECT, by: FROM, trace, text: `${title}\n${text}` });
      return w.log.info("очередь на слово выше предела: событие проекту", { ...fields, waits: waits.length, max, ticket: id, note });
    } catch (e) {
      if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
    }
    const lead = waits.findLast((p) => p.src?.session)?.src?.session;
    if (!lead) return w.log.info("очередь на слово выше предела, тикета нет: принять событие некому, и ждущие секции предложила не сессия", { ...fields, waits: waits.length, max });
    const { id, note } = await raise(env, w, fleet, { project, to: lead, for: "1d", title, text, subject: QUEUE_SUBJECT, key: QUEUE, once: true, by: FROM, trace });
    w.log.info("очередь на слово выше предела: тикет последнему автору", { ...fields, waits: waits.length, max, ticket: id, note, lead });
  } catch (e) {
    // машины на связи нет, машина отказала или исполнителю негде встать — отказ словом в журнал: завтра срок придёт снова
    if (!(e instanceof Refusal)) throw e;
    w.log.warn("очередь на слово не разобрана", { ...fields, word: e.word, why: e.why });
  }
});

export const memory: Module = {
  name: NAME,
  // проект убран: своя запись о нём одна — срок очереди на слово; текст проекта живёт в git и здесь не хранится
  async gone(env, _w, fleet, project) {
    await drop(env, fleet, { id: `${QUEUE}/${project}` });
  },
  handlers: [
    handle(memoryPushed, async (i, ctx) => {
      const { env, fleet, trace } = ctx, w = outside(ctx), now = Date.now(), project = i.project;
      // коммит принимается один раз: вторая строка с тем же коммитом не встаёт — это повтор сигнала
      const [, put] = await db(env, fleet).batch([["DELETE FROM pushed WHERE at < ?", now - KEEP], ["INSERT OR IGNORE INTO pushed (repo, sha, at) VALUES (?, ?, ?) RETURNING sha", i.repo, i.commit, now]]);
      const first = put!.length > 0;
      // сайты папки проекта: тронутому — адрес (выдан один раз, дальше прежний), автор коммита — кому идут комментарии человека;
      // убранному из ветки — снятие адреса. Папки сайта — по записи проекта на момент сигнала. Сайт адреса не получил — причина автору
      const at = home((await projects(ctx, fleet)).find((p) => p.id === project)?.repo ?? "");
      const sites: { name: string; url?: string; fresh?: boolean; why?: string }[] = [];
      for (const s of at ? i.sites : []) {
        try {
          if (s.gone) {
            if (await dropGitSite(env, fleet, { name: s.name, project })) ctx.log.info("сайт из git снят: папки в ветке больше нет", { site: s.name, project, by: i.by });
            continue;
          }
          if (!SiteName.safeParse(s.name).success || s.name.startsWith(DOCS_SITE)) throw new Refusal("bad_input", `имя папки sites/${s.name} не годится в адрес: строчные латинские буквы, цифры и дефис, и не с «${DOCS_SITE}» — так зовётся сайт записей проекта`);
          const { url, fresh } = await gitSite(env, fleet, { name: s.name, project, repo: at!.repo, folders: [...at!.roots.filter((r) => r !== FLEET), FLEET], by: i.by });
          sites.push({ name: s.name, url, ...(fresh ? { fresh } : {}) });
        } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          ctx.log.warn("сайт из git адреса не получил", { site: s.name, project, word: e.word, why: e.why });
          sites.push({ name: s.name, why: e.why });
        }
      }
      ctx.log.info("память: новый коммит", { repo: i.repo, commit: i.commit, project, by: i.by, paths: i.paths.length, records: i.records.length, sites: i.sites.length, fixed: i.fixed.length, dropped: i.dropped.length, asked: i.asked.length, broken: i.broken.length, ...(i.word ? { word: i.word.who } : {}), ...(first ? {} : { why: "повтор" }) });
      if (!first) return { sites };
      // машины получают ветку, экран перечитывает реестр
      await changed(ctx, NAME, changedWhat("memory", i.repo));
      // «запись положена» и «сайт тронут» — события работы автора: правила-проверки проекта дают их своим проверяющим
      for (const r of i.records)
        await worked(env, w, fleet, { project, when: "doc", author: i.by, key: r.name, kind: r.kind, asks: i.asked.some((m) => m.path === r.path), text: `Запись памяти ${r.name}: файл ${r.path} репозитория ${i.repo}, коммит ${short(i.commit)}.`, trace });
      for (const s of sites) if (s.url) await worked(env, w, fleet, { project, when: "site", author: i.by, key: s.name, text: `Сайт ${s.name}: ${s.url} (коммит ${short(i.commit)})`, trace });
      // закреплённое, к которому жизнь ещё надо свести или которому нужна проверка, и названное нарушенным — событие проекту: кто
      // сводит и к какому сроку — у правила fixed (у мастерской — доска событий). Запись, закреплённая целиком, — такой же предмет,
      // имени секции у неё нет. Принять некому — события нет
      const fix = [...i.fixed.map((m) => ({ m, tail: m.held ? "" : " — написать проверку" })), ...i.broken.map((m) => ({ m, tail: ` — ${PART_WORD.bad}${m.broken.length ? `: ${m.broken.join("; ")}` : ""}` }))];
      if (fix.length) {
        // людям — имена закреплённого словами; файлы и секции — в части для машин
        const names = (ms: { name: string; title: string }[]) => ms.map((m) => (m.name ? `«${m.title}»` : `запись «${m.title}» целиком`)).join(", ");
        const head = i.fixed[0] ?? i.broken[0]!, more = fix.length - 1;
        const people = {
          title: `${i.fixed.length ? "Закреплено в памяти" : "Закреплённое нарушено"}: «${head.title}»${more ? ` и ещё ${more}` : ""}`,
          gist: [...(i.fixed.length ? [`Словом человека в памяти проекта закреплено: ${names(i.fixed)}.`] : []), ...(i.broken.length ? [`Проверка назвала нарушенным: ${names(i.broken)}.`] : [])].join("\n"),
          ready: "жизнь сведена к каждой закреплённой секции: у секции без проверки проверка написана, нарушенная снова держится",
        };
        try {
          const { id } = await event(env, w, fleet, { project, rule: MACHINE_RULES.fixed, subject: FIXED, by: FROM, cause: i.by, trace, people, text: fix.map(({ m, tail }, n) => `${n + 1}. ${m.title}${tail} (файл ${m.path}${m.name ? `, секция ${m.name}` : ", запись целиком"})`).join("\n") });
          ctx.log.info("память: закреплённое ушло проекту событием", { project, ticket: id, fixed: i.fixed.length, broken: i.broken.length });
        } catch (e) {
          if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
          ctx.log.info("закреплено без тикета: принять событие у проекта некому", { project, fixed: i.fixed.length, broken: i.broken.length });
        }
      }
      // у проекта появились ждущие секции — раз в сутки очередь на слово сверяется с пределом
      if (i.asked.length) await ensure(env, fleet, { id: `${QUEUE}/${project}`, kind: QUEUE, every: DAY, input: { project } });
      return { sites };
    }),

    screen(projectBook, memoryBook),
    screen(projectLog, memoryLog),
    screen(projectGrep, memoryGrep),
    screen(projectText, memoryText),

    /** Слово человека о секциях памяти: говорит он сам со своего устройства; машине слово идёт с его почтой и именем — они встают
     *  автором коммита. Событие проекту слово само не заводит: закрепление придёт сигналом о коммите. */
    handle(projectSay, async (i, ctx) => {
      if (kindOf(ctx.who.addr) !== "device") throw new Refusal("no_word", "закрепляет и снимает человек: со своего устройства — у секции страницы, а через сессию — сообщением ей (она назовёт его слово инструментом memory_word)");
      await member(ctx, i.project);
      const got = await within(ctx.platform.fleetCall(ctx.fleet, ctx.who, { type: "people.list", id: newId("r"), trace: ctx.trace }), CALL_MS, "объект флота не назвал людей");
      const name = got.ok ? (got.result as { people?: { person: string; name?: string }[] }).people?.find((p) => p.person === ctx.who.person)?.name : undefined;
      return (await relay(ctx, ctx.fleet, ctx.trace, FROM, { ...i, type: memorySay.name, to: await machineFor(ctx, ctx.fleet, i.project), by: ctx.who.person, ...(name ? { name } : {}) })) as { commit: string };
    }),
  ],
};
