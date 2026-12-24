// Память проекта у служб. Текст проекта живёт в git, читает и пишет его машина из своего клона; своих записей о тексте у службы нет.
// Служба делает два дела. Сигнал машины о новом коммите ветки: машинам и страницам — кадр «изменилось», ролям, которые ждут записей и
// сайтов, — побудка, сайту из папки sites/<имя> — адрес, а убранному — снятие адреса. Правка, которая в ветку не ушла, — событие проекту.
// Запросы экрана идут машине мимо службы: участника сверяет и машину выбирает вход служб.
// Своя запись одна: коммиты, о которых сигнал уже принят, — повтор сигнала (машина сверяется после восстановления связи) событий не даёт.
import { FLEET, home } from "@memory/core";
import { changedWhat, DOCS_SITE, docsSite, machineOf, memoryPushed, memoryUnsent, Refusal, SiteName } from "@sb/protocol";
import { changed, type Env, handle, type Module, outside } from "../../env.ts";
import { member, projects } from "../../project.ts";
import { records } from "../../records.ts";
import { drop, on } from "../clock/contract.ts";
import { dropGitSite, gitSite } from "../sites/contract.ts";
import { serviceEvent, worked } from "../workshop/contract.ts";

const NAME = "memory";
/** Адрес автора у событий памяти. */
const FROM = `.${NAME}`;
const DAY = 86_400_000;
/** Сколько помнится принятый коммит: повтор сигнала приходит с восстановлением связи машины — через минуты, а не недели. */
const KEEP = 7 * DAY;
const SCHEMA = ["CREATE TABLE IF NOT EXISTS pushed (repo TEXT NOT NULL, sha TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (repo, sha))"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

const short = (commit: string) => commit.slice(0, 8);

// правила прежней сборки — раз в сутки на проект: сработавшее снимает себя. Уйдёт вместе с последними полями закрепа
on("memory.queue", (env, fleet, _input, { id }) => drop(env, fleet, { id }));

export const memory: Module = {
  name: NAME,
  // проект убран: снят сайт его записей; текст проекта живёт в git и здесь не хранится
  async gone(env, _w, fleet, project) {
    await dropGitSite(env, fleet, { name: docsSite(project), project });
  },
  handlers: [
    handle(memoryPushed, async (i, ctx) => {
      const { env, fleet, trace } = ctx, w = outside(ctx), now = Date.now(), project = (await member(ctx, i.project)).id;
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
      ctx.log.info("память: новый коммит", { repo: i.repo, commit: i.commit, project, by: i.by, paths: i.paths.length, records: i.records.length, sites: i.sites.length, ...(first ? {} : { why: "повтор" }) });
      if (!first) return { sites };
      // машины получают ветку, экран перечитывает реестр
      await changed(ctx, NAME, changedWhat("memory", i.repo));
      // «запись положена» и «сайт тронут» — события работы автора: они будят роли, которые назвали их в будильниках
      for (const r of i.records)
        await worked(env, w, fleet, { project, when: "doc", author: i.by, kind: r.kind, text: `Запись памяти ${r.name}: файл ${r.path} репозитория ${i.repo}, коммит ${short(i.commit)}.`, trace });
      for (const s of sites) if (s.url) await worked(env, w, fleet, { project, when: "site", author: i.by, text: `Сайт ${s.name}: ${s.url} (коммит ${short(i.commit)})`, trace });
      return { sites };
    }),

    /** Правка сессии осталась на машине, а сама сессия убрана или остановлена: отправить правку или выбросить решает хозяйка доски событий проекта. */
    handle(memoryUnsent, async (i, ctx) => {
      await member(ctx, i.project);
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
