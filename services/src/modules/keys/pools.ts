// Пулы ресурсов и что дано проектам.
import { keysPool, keysRoute, Refusal } from "@sb/protocol";
import { type Bound, handle, type Module } from "../../env.ts";
import { type Op } from "../../records.ts";
import { db, kindOf, type Route, told } from "./store.ts";

/** Проект убран: что ему дано — запись о нём. Машины узнают: без записи его сессиям аккаунт не положен. */
export const gone: NonNullable<Module["gone"]> = async (env, w, fleet, project) => {
  if ((await db(env, fleet).all("DELETE FROM projects WHERE project = ? RETURNING project", project)).length) await told({ platform: w.platform, fleet });
};

export const poolsHandlers: Bound[] = [
  /** Что дано проекту: все ресурсы либо пулы поимённо. Ничего не названо — запись снята. */
  handle(keysRoute, async (i, ctx) => {
    const d = db(ctx.env, ctx.fleet);
    if (i.all && i.pools?.length) throw new Refusal("bad_input", `${i.project}: проекту даны либо все ресурсы, либо пулы поимённо`);
    if (i.pools?.length) {
      const have = (await d.all<{ name: string }>("SELECT name FROM pools")).map((p) => p.name), lost = i.pools.filter((n) => !have.includes(n));
      if (lost.length) throw new Refusal("bad_input", `${i.project}: пула ${lost.join(", ")} нет${have.length ? ` — есть: ${have.join(", ")}` : ""}`);
    }
    const route: Route | undefined = i.all ? { all: true } : i.pools?.length ? { pools: [...new Set(i.pools)] } : undefined;
    if (route) await d.run("INSERT OR REPLACE INTO projects (project, route) VALUES (?, ?)", i.project, JSON.stringify(route));
    else await d.run("DELETE FROM projects WHERE project = ?", i.project);
    await told(ctx);
    return {};
  }),

  /** Пул ресурсов: имя и состав — аккаунты флота любого вида. drop — пул удалён и снят у проектов; проект без пулов остаётся без записи. */
  handle(keysPool, async (i, ctx) => {
    const d = db(ctx.env, ctx.fleet);
    if (i.drop) {
      const routes = await d.all<{ project: string; route: string }>("SELECT project, route FROM projects");
      await d.batch([
        ["DELETE FROM pools WHERE name = ?", i.name],
        ...routes.flatMap((r): Op[] => {
          const x = JSON.parse(r.route) as Route;
          if (!x.pools?.includes(i.name)) return [];
          const left = x.pools.filter((n) => n !== i.name);
          return [left.length ? ["UPDATE projects SET route = ? WHERE project = ?", JSON.stringify({ ...x, pools: left }), r.project] : ["DELETE FROM projects WHERE project = ?", r.project]];
        }),
      ]);
    } else {
      const rows = await d.all<{ name: string; provider: string }>("SELECT name, provider FROM keys");
      const lost = i.accounts.filter((n) => !rows.some((r) => r.name === n && kindOf(r.provider)));
      if (lost.length) throw new Refusal("bad_input", `пул ${i.name}: аккаунта ${lost.join(", ")} у флота нет`);
      await d.run("INSERT OR REPLACE INTO pools (name, accounts) VALUES (?, ?)", i.name, JSON.stringify([...new Set(i.accounts)]));
    }
    await told(ctx);
    return {};
  }),
];
