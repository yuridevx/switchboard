// Память проекта у служб. Текст проекта живёт в git, читает и пишет его машина из своего клона; своих записей о тексте у службы нет.
// Служба делает два дела. Сигнал машины о новом коммите ветки: машинам и страницам — кадр «изменилось», проекту — события из исхода
// проверки записи (запись положена, сайт тронут, закреплено, названо нарушенным), сайту из папки sites/<имя> — адрес, а убранному —
// снятие адреса. Очередь на слово: раз в сутки реестр спрашивается у машины, и очередь выше предела уходит тому, кто её разберёт.
// Запросы экрана идут машине мимо службы: участника сверяет и машину выбирает вход служб.
// Своя запись одна: коммиты, о которых сигнал уже принят, — повтор сигнала (машина сверяется после восстановления связи) событий не даёт.
import { FLEET, home, QUEUE_DAYS, queueMax } from "@memory/core";
import {
  changedWhat, DOCS_SITE, docsSite, machineOf, memoryBook, type MemoryPart, memoryPushed, memoryUnsent, newId, PART_WORD, Refusal, SiteName,
} from "@sb/protocol";
import { changed, type Env, handle, type Module, outside } from "../../env.ts";
import { relay } from "../../machine.ts";
import { machineFor, projects } from "../../project.ts";
import { records } from "../../records.ts";
import { drop, ensure, on } from "../clock/contract.ts";
import { dropGitSite, gitSite } from "../sites/contract.ts";
import { raise, serviceEvent, worked } from "../workshop/contract.ts";

const NAME = "memory";
/** Адрес автора у событий памяти и у запросов машине. */
const FROM = `.${NAME}`;
const DAY = 86_400_000;
/** Сколько помнится принятый коммит: повтор сигнала приходит с восстановлением связи машины — через минуты, а не недели. */
const KEEP = 7 * DAY;
/** Вид правила часов: срок очереди на слово человека, по одному на проект. */
const QUEUE = "memory.queue";
/** Ключи событий памяти: тикет на доске событий. У закреплённого и нарушенного дальше стоит имя записи. */
const FIXED = "memory/fixed", QUEUE_SUBJECT = "memory/queue";
const SCHEMA = ["CREATE TABLE IF NOT EXISTS pushed (repo TEXT NOT NULL, sha TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (repo, sha))"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

const short = (commit: string) => commit.slice(0, 8);

// срок очереди на слово: ждущих секций больше предела и старшая ждёт дольше суток — событие тому, кто очередь разберёт. Это доска
// событий мастерской; принять некому — сессия, которая последней предложила ждущую секцию. Открытый тикет получает строку, второго нет. Реестр — у машины:
// служба его не хранит, и сколько человек закрепил за неделю, считает машина — тем же счётом, что у проверки записи.
on(QUEUE, async (env, fleet, input, w) => {
  const { project } = input as { project: string };
  const trace = newId("t"), fields = { module: NAME, fleet, project };
  try {
    const to = await machineFor(w, fleet, project);
    const { parts, agreed: done } = (await relay(w, fleet, trace, FROM, { type: memoryBook.name, to, project })) as { parts: MemoryPart[]; agreed: number };
    // секции общей папки флота ждут слова не у этого проекта; секция без времени ждёт «с этой минуты» и старшей не бывает
    const waits = parts.filter((p) => p.state === "ask" && !p.shared).sort((a, b) => (a.src?.at ?? w.now) - (b.src?.at ?? w.now));
    if (!waits.length || w.now - (waits[0]!.src?.at ?? w.now) <= DAY) return;
    const max = queueMax(done);
    if (waits.length <= max) return;
    const age = (p: MemoryPart) => `${Math.floor((w.now - (p.src?.at ?? w.now)) / 3_600_000)} ч`;
    const title = `Очередь на слово человека: ${waits.length} секций при пределе ${max}`;
    const text = [
      `Слова человека в проекте ждут ${waits.length} секций при пределе ${max} (за ${QUEUE_DAYS} дней он закрепил ${done}), старшая — ${age(waits[0]!)}: столько он не разберёт. Разбери очередь: на слове оставь цель и границы — то, что решает он; остальные секции сделай рабочими (сними с них знак 🟡) или сведи в одну.`,
      ...waits.map((p, n) => `${n + 1}. ${p.title} (запись ${p.doc}${p.name ? `, секция ${p.name}` : ""}, ждёт ${age(p)})`),
    ].join("\n");
    try {
      const { id, note } = await serviceEvent(env, w, fleet, { project, key: QUEUE_SUBJECT, by: FROM, trace, text: `${title}\n${text}` });
      return w.log.info("очередь на слово выше предела: событие проекту", { ...fields, waits: waits.length, max, ticket: id, note });
    } catch (e) {
      if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
    }
    const lead = waits.findLast((p) => p.src?.session)?.src?.session;
    if (!lead) return w.log.info("очередь на слово выше предела, тикета нет: принять событие некому, и ждущие секции предложила не сессия", { ...fields, waits: waits.length, max });
    const { id, note } = await raise(env, w, fleet, { project, to: lead, title, text, subject: QUEUE_SUBJECT, by: FROM, trace });
    w.log.info("очередь на слово выше предела: сообщение последнему автору", { ...fields, waits: waits.length, max, ticket: id, note, lead });
  } catch (e) {
    // машины на связи нет, машина отказала или исполнителю негде встать — отказ словом в журнал: завтра срок придёт снова
    if (!(e instanceof Refusal)) throw e;
    w.log.warn("очередь на слово не разобрана", { ...fields, word: e.word, why: e.why });
  }
});

export const memory: Module = {
  name: NAME,
  // проект убран: свои записи о нём — срок очереди на слово и сайт его записей; текст проекта живёт в git и здесь не хранится
  async gone(env, _w, fleet, project) {
    await drop(env, fleet, { id: `${QUEUE}/${project}` });
    await dropGitSite(env, fleet, { name: docsSite(project), project });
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
      // «запись положена» и «сайт тронут» — события работы автора: они будят роли, которые назвали их в будильниках
      for (const r of i.records)
        await worked(env, w, fleet, { project, when: "doc", author: i.by, kind: r.kind, asks: i.asked.some((m) => m.path === r.path), text: `Запись памяти ${r.name}: файл ${r.path} репозитория ${i.repo}, коммит ${short(i.commit)}.`, trace });
      for (const s of sites) if (s.url) await worked(env, w, fleet, { project, when: "site", author: i.by, text: `Сайт ${s.name}: ${s.url} (коммит ${short(i.commit)})`, trace });
      // закреплённое, к которому жизнь ещё надо свести или которому нужна проверка, и названное нарушенным — событие проекту: тикет
      // на доске событий, свой у каждой записи (чьё: слово пользователя 12 дек. — ключ события от причины). Запись, закреплённая
      // целиком, — такой же предмет, имени секции у неё нет. Принять некому — события нет
      const touched = [...i.fixed.map((m) => ({ ...m, broken: undefined })), ...i.broken], recordOf = (m: { path: string }) => m.path.slice(m.path.lastIndexOf("/") + 1, -".md".length);
      try {
        for (const record of new Set(touched.map(recordOf))) {
          const marks = touched.filter((m) => recordOf(m) === record);
          const fixed = marks.filter((m) => !m.broken), broken = marks.filter((m) => m.broken);
          // людям — имена закреплённого словами; файлы и секции — в части для машин
          const names = (ms: { name: string; title: string }[]) => ms.map((m) => (m.name ? `«${m.title}»` : `запись «${m.title}» целиком`)).join(", ");
          const people = {
            title: `${fixed.length ? "Закреплено в памяти" : "Закреплённое нарушено"}: «${marks[0]!.title}»${marks.length > 1 ? ` и ещё ${marks.length - 1}` : ""}`,
            gist: [...(fixed.length ? [`Словом человека в памяти проекта закреплено: ${names(fixed)}.`] : []), ...(broken.length ? [`Проверка назвала нарушенным: ${names(broken)}.`] : [])].join("\n"),
            ready: "жизнь сведена к каждой закреплённой секции: у секции без проверки проверка написана, нарушенная снова держится",
          };
          const text = marks.map((m, n) => `${n + 1}. ${m.title}${m.broken ? ` — ${PART_WORD.bad}${m.broken.length ? `: ${m.broken.join("; ")}` : ""}` : m.held ? "" : " — написать проверку"} (файл ${m.path}${m.name ? `, секция ${m.name}` : ", запись целиком"})`).join("\n");
          const { id } = await serviceEvent(env, w, fleet, { project, key: `${FIXED}/${record}`, by: FROM, trace, people, text });
          ctx.log.info("память: закреплённое ушло проекту событием", { project, record, ticket: id, fixed: fixed.length, broken: broken.length });
        }
      } catch (e) {
        if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
        ctx.log.info("закреплено без тикета: принять событие у проекта некому", { project, fixed: i.fixed.length, broken: i.broken.length });
      }
      // у проекта появились ждущие секции — раз в сутки очередь на слово сверяется с пределом
      if (i.asked.length) await ensure(env, fleet, { id: `${QUEUE}/${project}`, kind: QUEUE, every: DAY, input: { project } });
      return { sites };
    }),

    /** Правка сессии осталась на машине, а сама сессия убрана или остановлена: отправить правку или выбросить решает хозяйка доски событий проекта. */
    handle(memoryUnsent, async (i, ctx) => {
      await serviceEvent(ctx.env, outside(ctx), ctx.fleet, {
        project: i.project, key: `${NAME}/unsent/${i.by}`, by: FROM, trace: ctx.trace,
        people: i.stands
          ? { title: "Правка памяти не ушла в ветку, а её автор остановлен", gist: "Сессию остановили раньше, чем её запись памяти приняли. Правка цела и лежит на машине.", ready: "правка записана в память или решено, что она не нужна" }
          : { title: "Правка памяти не ушла в ветку, а её автора уже нет", gist: "Сессию убрали раньше, чем её запись памяти приняли. Правка цела и лежит на машине.", ready: "правка записана в память или решено, что она не нужна; отложенная копия убрана" },
        text: `Сессия ${i.by}, машина ${machineOf(i.by)}, копия ${i.dir}\nФайлы: ${i.files.join(", ")}\nЧто в ней: git -C <копия> diff HEAD. ${i.stands ? "Сессию запустят — правка уйдёт сама; копия нужна ей, её не убирать." : "Убрать копию: git worktree remove --force."}`,
      });
      return {};
    }),
  ],
};
