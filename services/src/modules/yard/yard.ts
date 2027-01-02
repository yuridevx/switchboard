// Верфь — модель проекта, где дело держит служба (page/d-workshop-lead). Цели стоят деревом, как карта; у ветки одна ведущая; работник приходит на дело и уходит;
// «готово» — строки до начала работы, на каждую отвечает названный. Мастерская — вторая модель, рядом; какая у проекта, знает «Работа» (work).
// Где что. Чистые правила: ход дела — flow.ts, дерево и наследование — tree.ts, кому рука — pick.ts, что сказать ведущей — digest.ts, решение прохода — decide.ts и ходы одного
// дела — walk.ts. Мир для них — world.ts, проход от часов — pass.ts, обращения наружу — calls.ts, слова сессиям — words.ts. Действия — act.ts, чтение — read.ts, события, конец
// хода и команды сроков — events.ts, определение — define.ts, переезд — move.ts, записи — base.ts.
import { MEMORY_WRITERS, numberLink } from "@sb/protocol";
import type { Module } from "../../env.ts";
import { drop } from "../clock/contract.ts";
import { type About, model, openBy } from "../work/contract.ts";
import { actHandlers } from "./act.ts";
import { acting, callPass, casesBy, db, NAME, nameOf, OPEN, placeOf, quietly, timers, yardOf } from "./base.ts";
import "./calls.ts";
import { defineHandlers } from "./define.ts";
import { event, give, hookable, hooked, owes, pr, turn } from "./events.ts";
import { opened } from "./flow.ts";
import "./pass.ts";
import { readHandlers } from "./read.ts";
import { windowsOf } from "./tree.ts";

model({
  name: NAME, event, hookable, hooked, pr, turn, give, owes,
  // определения нет посреди переезда: словарь пуст, а память пишут те же семейства, что у всего флота
  async dictionary(env, w, fleet, project) {
    const y = await yardOf(placeOf(env, w, fleet, project)), def = y?.def, persist = (await db(env, fleet, project).first<{ persist: string | null }>("SELECT persist FROM def"))?.persist;
    return { kinds: def?.kinds ?? [], places: def?.places ?? [], tags: def?.tags.map(({ name, title, about }) => ({ name, ...(title ? { title } : {}), ...(about ? { about } : {}) })) ?? [], asks: def?.asks ?? [], writers: def?.writers ?? MEMORY_WRITERS, ...(persist ? { persist } : {}), ...(def?.compact ? { compact: def.compact } : {}), ...(y ? { windows: windowsOf(y.tree) } : {}), ...(def?.map === undefined ? {} : { map: def.map }), yard: true };
  },
  // книга только снимает: что из снимка следует, решит проход — он читает уже записанное
  async numbers(env, w, fleet, project, live) {
    const p = placeOf(env, w, fleet, project), y = live ? await quietly(p, "проход числа не прошёл") : await acting(p);
    return y && {
      def: y.def, sha: y.row.sha, workers: [],
      async counted({ was, out }, store) { await store(); await callPass(p); return { crossed: !!was && was.out !== out }; },
      early: async () => {},
      async about() {
        const sessions = await y.sessions(), all = await casesBy(p, OPEN);
        return new Map(all.flatMap((f) => f.c.ready.flatMap((l): [string, About][] => { const name = l.ask.startsWith(numberLink("")) ? l.ask.slice(numberLink("").length).split("/")[0]! : "", who = opened(f)?.who; return name ? [[name, { ticket: `${project}-y${f.c.n}`, ...(who && who !== "human" ? { holder: nameOf(who, sessions) } : {}) }]] : []; })));
      },
    };
  },
});
openBy(async (env, fleet, project) => (await db(env, fleet, project).first<{ n: number }>(`SELECT (SELECT count(*) FROM cases WHERE ${OPEN}) + (SELECT count(*) FROM later) AS n`))!.n);

export const yard: Module = {
  name: NAME,
  // проект убран: цели, дела и определение — объект записей проекта целиком; правила часов — проход, обращения и команды сроков
  async gone(env, _w, fleet, project) {
    await drop(env, fleet, { prefix: timers(project) });
    await db(env, fleet, project).wipe();
  },
  handlers: [...defineHandlers, ...readHandlers, ...actHandlers],
};
