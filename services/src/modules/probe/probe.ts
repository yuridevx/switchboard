// Проверка документов закрытыми вопросами. Малая модель классифицирует — соблюдено правило письма или нет — и запускает
// сильную: по ответу «нет» ведущего исполнителя служба даёт фабрике событие правила unmet, и документ по существу разбирает
// пост этого правила. Теневым исполнителям уходит то же задание, а их ответы только записываются. Форма ответа у всех одна;
// каждый ответ — строка истории флота, по ней исполнителей сравнивают. Своих записей у модуля нет.
// Кто есть кто, называет устав проекта: ведущий — пост правила входа put, сильная модель — пост правила unmet, теневые —
// поле probes.shadow. Вопросник один на всех — в договоре: иначе исполнителей не сравнить.
import { MACHINE_RULES, postOf, PROBE_ASKS, type ProbeAnswer, type ProbePart, type ProbeRole, Refusal } from "@sb/protocol";
import type { Ctx, Module, Outside } from "../../env.ts";
import { line } from "../analytics/contract.ts";
import { taskOf } from "../docs/contract.ts";
import { definition, event, projectFor, raise } from "../factory/contract.ts";

const NAME = "probe";
/** Адрес автора у событий и тикетов службы. */
const FROM = ".probe";
/** Срок работы тикета задания, когда исполнитель — пост: у поста срок свой, это запас на случай поста без срока. */
const outside = (ctx: Ctx): Outside => ({ platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });

/** Текст работы исполнителю: что взять и чем ответить. run — имя прогона: с ним ответы только записываются. */
const taskText = (docs: Array<{ doc: string; rev: number }>, run?: string) =>
  `Проверь документы закрытыми вопросами: на каждый документ из списка — задание probe_task {doc}, ответы — probe_answer {doc, rev, answers${run ? `, run: "${run}"` : ""}}. rev бери из ответа probe_task. Ответ на вопрос — answer: "yes" (соблюдено) или "no".\n${docs.map((d) => `- ${d.doc}, версия ${d.rev}`).join("\n")}`;

export const probe: Module = {
  name: NAME,
  handlers: {
    async "probe.task"(i: { project?: string; doc: string }, ctx) {
      const project = await projectFor(ctx, i.project);
      const t = await taskOf(ctx.env, ctx.fleet, project.id, i.doc);
      if (!t) throw new Refusal("no_doc", `документа ${i.doc} у проекта ${project.id} нет`);
      return { doc: i.doc, rev: t.rev, parts: t.parts, asks: PROBE_ASKS };
    },

    async "probe.answer"(i: { project?: string; doc: string; rev: number; answers: ProbeAnswer[]; run?: string }, ctx) {
      const project = await projectFor(ctx, i.project);
      const t = await taskOf(ctx.env, ctx.fleet, project.id, i.doc);
      if (!t) throw new Refusal("no_doc", `документа ${i.doc} у проекта ${project.id} нет`);
      const parts = new Map<string, ProbePart>(t.parts.map((p) => [p.id, p])), asks = new Set(PROBE_ASKS.map((a) => a.name));
      const wrong = i.answers.find((a) => !parts.has(a.part) || !asks.has(a.ask));
      if (wrong) throw new Refusal("bad_input", `в задании нет части ${wrong.part} или вопроса ${wrong.ask}: вопросы — ${[...asks].join(", ")}`);
      const def = await definition(ctx.env, ctx.fleet, project.id);
      // кто отвечает: пост сессии по уставу; ведущий — пост правила put, теневые — из поля probes.shadow
      const post = def ? postOf(def.posts, ctx.who.addr)?.name : undefined;
      const lead = def?.on.find((r) => r.name === MACHINE_RULES.put)?.to;
      const role: ProbeRole = i.run || !post ? "other" : post === lead ? "lead" : def?.probes?.shadow.includes(post) ? "shadow" : "other";
      const by = post ?? ctx.who.addr;
      for (const a of i.answers) {
        await line(ctx.env, ctx.fetch, ctx.fleet, {
          file: NAME, msg: "probe", session: ctx.who.addr, kind: role, text: a.answer,
          data: { project: project.id, doc: i.doc, rev: i.rev, part: a.part, ask: a.ask, answer: a.answer, by, ...(a.p !== undefined ? { p: a.p } : {}), ...(i.run ? { run: i.run } : {}) },
        });
      }
      let ticket: string | undefined;
      if (role === "lead") {
        // то же задание — теневым исполнителям: их ответы пойдут только в журнал
        for (const shadow of def?.probes?.shadow ?? []) {
          await raise(ctx.env, outside(ctx), ctx.fleet, { project: project.id, to: shadow, title: `Проверка документа ${i.doc}, версия ${i.rev}`, text: taskText([{ doc: i.doc, rev: i.rev }]), by: FROM, trace: ctx.trace });
        }
        // малая модель запускает сильную: «нет» ведущего — событие правила unmet; правила в уставе нет — событие остаётся строкой журнала
        const failed = i.answers.filter((a) => a.answer === "no");
        if (failed.length) {
          try {
            ticket = (await event(ctx.env, outside(ctx), ctx.fleet, {
              project: project.id, rule: MACHINE_RULES.unmet, source: "name", by: FROM, trace: ctx.trace,
              text: `${i.doc}, версия ${i.rev} — не соблюдено: ${failed.map((a) => `${a.ask} (${a.part})`).join(", ")}`,
            })).id;
          } catch (e) {
            if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
            ctx.log.info("ведущий ответил «нет», а правила unmet в уставе нет", { project: project.id, doc: i.doc, rev: i.rev, failed: failed.length });
          }
        }
      }
      ctx.log.info("ответы проверки записаны", { project: project.id, doc: i.doc, rev: i.rev, by, role, answers: i.answers.length, no: i.answers.filter((a) => a.answer === "no").length, ...(i.run ? { run: i.run } : {}), ...(ticket ? { ticket } : {}) });
      return { logged: i.answers.length, role, ...(ticket ? { ticket } : {}) };
    },

    async "probe.run"(i: { project?: string; by: string; docs: string[]; run: string }, ctx) {
      const project = await projectFor(ctx, i.project);
      const def = await definition(ctx.env, ctx.fleet, project.id);
      if (!def?.posts[i.by]) throw new Refusal("no_post", `поста ${i.by} в уставе проекта ${project.id} нет: есть ${Object.keys(def?.posts ?? {}).join(", ") || "ни одного"}`);
      const docs: Array<{ doc: string; rev: number }> = [];
      for (const doc of i.docs) {
        const t = await taskOf(ctx.env, ctx.fleet, project.id, doc);
        if (!t) throw new Refusal("no_doc", `документа ${doc} у проекта ${project.id} нет`);
        docs.push({ doc, rev: t.rev });
      }
      const { id } = await raise(ctx.env, outside(ctx), ctx.fleet, { project: project.id, to: i.by, title: `Прогон проверки ${i.run}: документов ${docs.length}`, text: taskText(docs, i.run), by: FROM, trace: ctx.trace });
      ctx.log.info("прогон проверки задан", { project: project.id, run: i.run, by: i.by, docs: docs.length, ticket: id });
      return { ticket: id };
    },
  },
};
