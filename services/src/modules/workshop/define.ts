// Определение мастерской: файл проверен целиком, применён — работники открыты, правила часов поставлены; словарь проекта и пауза.
import { actingDef, briefDef, type Dictionary, HUMAN, kindOf, NAME_FITS, type Note, openSpec, Refusal, roleSessions, roleWorkers, sessionName, termMs, WORKSHOP, WORKSHOP_FILE, workshopApply, WorkshopDef, workshopGet, workshopPause } from "@sb/protocol";
import { type Bound, type Env, handle } from "../../env.ts";
import { ask } from "../../machine.ts";
import { sessionsOf } from "../../project.ts";
import { exact } from "../keys/contract.ts";
import { active, applying, become, common, openOn, parsed, persisted, type Reach, reachOf, source, unreached } from "../work/contract.ts";
import { applied, db, history, NAME, OPEN, ours, ownDef, paused, placeIn, redefined, saved, shop, shopOf, taken } from "./base.ts";
import { crew, release } from "./hands.ts";
import { MEASURES } from "./measures.ts";
import { forget } from "./numbers.ts";
import { pauseOver, pauseTill, scheduled } from "./rounds.ts";
import { boxesFor, resumed } from "./wake.ts";

/** Проверка определения целиком: каждая ошибка — с путём к месту. open — открытые тикеты по доскам: доску с ними убрать нельзя. */
export function check(text: string, project: string, open: Record<string, number>, fleet: Reach): WorkshopDef {
  const def = parsed(WorkshopDef, text, WORKSHOP_FILE, "bad_workshop"), errors = common(def, project, fleet, MEASURES), workers = new Map<string, string>(), hooks = new Map<string, string>();
  for (const [name, role] of Object.entries(def.roles)) {
    if (name === HUMAN) errors.push(`roles.${name}: имя ${HUMAN} занято человеком`);
    errors.push(...unreached(fleet, `roles.${name}.at`, role.at));
    if (role.wake?.hook) {
      if (hooks.has(role.wake.hook)) errors.push(`roles.${name}.wake.hook: адрес ${role.wake.hook} уже у роли ${hooks.get(role.wake.hook)}`);
      hooks.set(role.wake.hook, name);
    }
    // имя работника роли не должно быть занято другой ролью
    for (const w of roleWorkers(name, role.size)) {
      if (workers.has(w)) errors.push(`roles.${name}.size: имя работника ${w} занято ролью ${workers.get(w)}`);
      workers.set(w, name);
    }
    for (const b of role.boards) if (!def.boards[b]) errors.push(`roles.${name}.boards: доски ${b} нет в boards`);
    for (const t of role.tags ?? []) if (!def.tags.some((x) => x.name === t)) errors.push(`roles.${name}.tags: тега ${t} нет в словаре tags`);
    for (const k of (role.wake?.work ?? []).flatMap((x) => x.kinds ?? [])) if (!def.kinds.some((x) => x.name === k)) errors.push(`roles.${name}.wake.work: вида ${k} нет в словаре kinds`);
    for (const x of role.wake?.numbers ?? []) if (!def.numbers[x]) errors.push(`roles.${name}.wake.numbers: числа ${x} нет в numbers`);
  }
  for (const [name, board] of Object.entries(def.boards)) {
    if (board.owner !== HUMAN && !def.roles[board.owner]) errors.push(`boards.${name}.owner: роли ${board.owner} нет в roles; у доски человека хозяин — ${HUMAN}`);
    if (board.place !== undefined && !def.places.some((x) => x.path === board.place)) errors.push(`boards.${name}.place: места ${board.place} нет в словаре places`);
  }
  for (const x of def.places) if (x.owner !== undefined && !def.roles[x.owner]) errors.push(`places.${x.path}.owner: роли ${x.owner} нет в roles`);
  // главное число проекта одно: его называет владелец
  const mains = Object.entries(def.numbers).filter(([, x]) => x.main).map(([name]) => `numbers.${name}.main`);
  if (mains.length > 1) errors.push(`${mains.join(", ")}: главное число у проекта одно`);
  for (const [name, x] of Object.entries(def.numbers)) {
    if (!def.roles[x.owner]) errors.push(`numbers.${name}.owner: роли ${x.owner} нет в roles`);
    if (x.board !== undefined && !def.boards[x.board]) errors.push(`numbers.${name}.board: доски ${x.board} нет в boards`);
  }
  if (def.events !== undefined && !def.boards[def.events]) errors.push(`events: доски ${def.events} нет в boards`);
  // определение без единой доски встроенную не убирает: действует она
  const stays = actingDef(project, def).boards;
  for (const [board, n] of Object.entries(open)) if (!stays[board]) errors.push(`boards.${board}: на доске ${n} открытых тикетов — убрать её нельзя: перенесите или закройте их`);
  if (errors.length) throw new Refusal("bad_workshop", errors.join("; "));
  return def;
}

/** О чём сказать про карту, не отказывая: у самой карты нет хозяина, а слово человека о месте до ответственной роли не дойдёт. */
function mapNotes({ map, places, roles }: WorkshopDef): string[] {
  const deaf = [...new Set(places.flatMap((x) => x.owner ?? []))].filter((x) => !roles[x]!.boards.length || !roles[x]!.wake?.every);
  return [
    ...(map === "" ? ["map — пустая строка: хозяина карте не назначить. Заведи в places место самой карты и назови его в map"] : []),
    ...(map && !places.find((x) => x.path === map)!.owner ? [`у карты нет хозяина: назови роль в owner места ${map}`] : []),
    ...(deaf.length ? [`отвечают за места, но слово о них не услышат: ${deaf.join(", ")}. Нужны доска в boards и часы в wake.every`] : []),
  ];
}

/** Словарь документов проекта из его определения. Копии нет: читается в момент вопроса. */
export async function dictionary(env: Env, fleet: string, project: string): Promise<Dictionary> {
  const { def } = await applied(env, fleet, project), own = await db(env, fleet, project).first<{ text: string }>("SELECT text FROM persist");
  return { kinds: def.kinds, places: def.places, tags: def.tags, asks: def.asks, writers: def.writers, ...(own ? { persist: own.text } : {}), ...(def.compact ? { compact: def.compact } : {}), ...(def.map === undefined ? {} : { map: def.map }) };
}

export const defineHandlers: Bound[] = [
  handle(workshopApply, async (i, ctx) => {
    const { project, place, members, home, text } = await source(ctx, i.project, WORKSHOP_FILE, "bad_workshop", "workshop_apply"), p = placeIn(ctx, project), { d } = p;
    // обратной дороги в коде нет: открытые дела Верфи переносит агент — либо кончает их там
    const deeds = await openOn(ctx.env, ctx.fleet, project);
    if (deeds) throw new Refusal("other_model", `проект ${project} — на Верфи, и открытых дел там ${deeds}: пока они есть, мастерскую не вернуть. Доведи их или сними — yard_do, нужное заведи тикетами после`);
    const open = Object.fromEntries((await d.all<{ board: string; c: number }>(`SELECT board, count(*) AS c FROM tickets WHERE ${OPEN} GROUP BY board`)).map((r) => [r.board, r.c]));
    const def = check(text, project, open, await reachOf(ctx, members));
    // модель роли словами семейства — в точное имя по каталогу её провайдера: каталог спрашивается раз. Слова негодны или такого уровня усилия
    // у модели нет — определение не принято; каталог не ответил — определение принято, работника откроет его первая побудка
    const sh = shopOf(p, def);
    const exacts = new Map(await Promise.all(Object.entries(def.roles).map(async ([name, r]) => [name, await exact(sh, r)] as const)));
    const bad = [...exacts].flatMap(([name, x]) => ("bad" in x ? [`roles.${name}.${x.bad}: ${x.why}`] : []));
    if (bad.length) throw new Refusal("bad_workshop", bad.join("; "));
    const persist = await persisted(ctx, def, home, "bad_workshop");
    await applying(ctx, project, def, home, "bad_workshop");
    // прежнее определение прежней формы считается отсутствующим: останавливать по нему некого
    const was = await saved(ctx.env, ctx.fleet, project).catch((e: unknown) => {
      if (!(e instanceof Refusal) || e.word !== "old_workshop") throw e;
      ctx.log.warn("прежнее определение мастерской — прежней формы: применяется как первое", { module: NAME, fleet: ctx.fleet, project, why: e.why });
      return null;
    });
    const now = Date.now();
    await d.run(
      "INSERT INTO def (one, repo, sha, at, by, json) VALUES (1, ?1, ?2, ?3, ?4, ?5) ON CONFLICT (one) DO UPDATE SET repo = ?1, sha = ?2, at = ?3, by = ?4, json = ?5",
      place, home.commit, now, ctx.who.addr, JSON.stringify(def),
    );
    await d.batch([boxesFor(Object.keys(def.roles)), ...forget(Object.keys(def.numbers)), persist === undefined ? ["DELETE FROM persist"] : ["INSERT INTO persist (one, text) VALUES (1, ?1) ON CONFLICT (one) DO UPDATE SET text = ?1", persist]]);
    await scheduled(p, def, now);
    // работники ролей: кого нет — открываются; сессии ролей, убранных из определения, и лишние по числу — останавливаются, их тикеты
    // снова свободны: остановленного работника без роли никто не разбудит. Не открылась — причина в ответе: работника откроет его первая побудка.
    // Позывной занят сессией другого проекта — её не трогаем и работника не открываем: причина в ответе, остальные роли применяются
    const all = (x: WorkshopDef) => Object.entries(x.roles).flatMap(([role, r]) => roleSessions(role, r).map((callsign) => ({ callsign, role, r })));
    const sessions = await sh.sessions();
    const want = all(def), have = new Map(sessions.filter((s) => ours(project, s)).map((s) => [s.callsign, s.serial]));
    const toMachine = (frame: Record<string, unknown> & { type: string; to: string }) => ask(ctx, ctx.fleet, ctx.trace, WORKSHOP, frame);
    const closed: string[] = [], opened: string[] = [], failed: { worker: string; why: string }[] = [];
    const left = new Map<string, string>();
    const before = was ? all(was.def) : [];
    for (const { callsign, role } of before) {
      if (!have.has(callsign) || want.some((x) => x.callsign === callsign)) continue;
      left.set(have.get(callsign)!, def.roles[role] ? "держатель ушёл: работник лишний по числу роли" : "держатель ушёл: роль убрана из определения");
      const r = await toMachine({ type: "session.stop", to: callsign });
      if (r.ok) closed.push(callsign);
      else {
        ctx.log.warn("работник убранной роли не остановлен", { module: NAME, fleet: ctx.fleet, callsign, why: r.why });
        failed.push({ worker: callsign, why: `не остановлен: ${r.why}` });
      }
    }
    if (left.size)
      await release(shopOf(p, def, sessions), left);
    const renamed: string[] = [], stands: string[] = [];
    for (const { callsign, role, r } of want) {
      if (have.has(callsign)) {
        const row = sessions.find((s) => s.callsign === callsign)!;
        // работник стоит, а его роль в прежнем определении была — его остановил человек: применение не трогает его, а называет в ответе.
        // Роль вернули — он стоит с тех пор, как её убирали: побудки остановленного обходят, и доска ждала бы его молча
        if (row.state === "stopped" && before.some((x) => x.callsign === callsign)) stands.push(callsign);
        else if (row.state === "stopped") {
          const up = await toMachine({ type: "session.start", to: callsign });
          if (up.ok) opened.push(callsign);
          else failed.push({ worker: callsign, why: `остановлен и не запустился: ${up.why}` });
        }
        // роль назвали заново — так же зовутся все её работники; имя, данное работнику отдельно, заменено и названо в ответе
        const old = was?.def.roles[role]?.title, own = row.spec.title;
        if (old === r.title || own === r.title) continue;
        const got = await toMachine({ type: "session.update", to: callsign, patch: { title: r.title } });
        if (!got.ok) failed.push({ worker: callsign, why: `имя роли не дошло: ${got.why}` });
        else if (own && own !== old) renamed.push(`${sessionName(callsign)} — «${own}»`);
        continue;
      }
      const why = taken(project, sessions, callsign);
      if (why) { failed.push({ worker: callsign, why }); continue; }
      const x = exacts.get(role)!;
      if (!("model" in x)) { failed.push({ worker: callsign, why: x.why }); continue; }
      const got = await toMachine({ type: "session.open", to: r.at, mkdir: true, spec: openSpec(sessionName(callsign), project, { ...r, ...x }) });
      if (got.ok) opened.push(callsign);
      else failed.push({ worker: callsign, why: got.why });
    }
    if ((await active(ctx.env, ctx.fleet, project)) !== NAME) await become(ctx, project, NAME);
    ctx.log.info("определение мастерской применено", { module: NAME, project, repo: place, commit: home.commit, by: ctx.who.addr });
    ctx.after(redefined(p));
    const long = Object.entries(def.roles).filter(([, r]) => r.title.length > NAME_FITS).map(([role, r]) => `${role} — ${r.title.length}`);
    // правку другой сессии отправляет её машина, и применение могло её опередить: видно это по определению, которое слово в слово прежнее
    const same = was?.row.json === JSON.stringify(def);
    const notes: Note[] = [
      ...(same ? [{ sign: "повтор" as const, text: `определение то же, что уже применено (коммит ${home.commit.slice(0, 7)}). Правила файл другая сессия — её машина могла ещё не отправить: повтори workshop_apply через полминуты` }] : []),
      ...(long.length ? [{ sign: "длинно" as const, text: `имена ролей длиннее ${NAME_FITS} знаков: ${long.join(", ")}. В списке такое имя обрежется: оставь роль и предмет, проект и модель показывает сама строка` }] : []),
      ...(stands.length ? [{ sign: "стоит" as const, text: `стоит остановленным: ${stands.join(", ")}. Побудки его обходят; нужен — session_start {to}` }] : []),
      ...mapNotes(def).map((text) => ({ sign: "карта" as const, text })),
      ...(renamed.length ? [{ sign: "имя" as const, text: `заменила отдельные имена: ${renamed.join(", ")}. Нужно прежнее — session_update {to, patch: {title}}` }] : []),
    ];
    return { commit: home.commit, roles: Object.keys(def.roles).length, boards: Object.keys(def.boards).length, opened, closed, failed, ...(notes.length ? { notes } : {}) };
  }),

  handle(workshopGet, async (i, ctx) => {
    const project = await shop(ctx, i.project);
    const got = await ownDef(ctx.env, ctx.fleet, project);
    if (!got) throw new Refusal("no_workshop", `у проекта ${project} определение мастерской не применено, действует встроенное — доска «Задачи»: применить своё — workshop_apply {project}`);
    const { def, row } = got;
    return { project, repo: row.repo, commit: row.sha, at: row.at, paused: (await paused(db(ctx.env, ctx.fleet, project))) ?? undefined, def: i.full ? def : briefDef(def) };
  }),

  handle(workshopPause, async (i, ctx) => {
    const project = await shop(ctx, i.project);
    const { def } = await applied(ctx.env, ctx.fleet, project), p = placeIn(ctx, project), { addr, person } = ctx.who, mine = kindOf(addr) === "session";
    // забытую паузу заметить некому: молчат и сроки, и числа, и стуки — поэтому час называет та, что её ставит. У человека она на виду
    if ((i.in === undefined) !== (i.or === undefined) || (i.on && mine && i.in === undefined)) throw new Refusal("bad_input", "паузе нужен срок: in — через сколько тебя разбудить (1h), or — что ты тогда сделаешь; сама пауза стоит, пока её не снимут");
    const till = i.on && i.in !== undefined ? Date.now() + termMs(i.in) : undefined;
    if (till !== undefined) await pauseTill(p, { at: till, text: i.or!, who: mine ? (await sessionsOf(p.w, ctx.fleet)).find((s) => s.callsign === addr)?.serial ?? addr : person });
    if (!i.on) await pauseOver(p);
    const changed = i.on
      ? await p.d.all("INSERT INTO paused (one, at, by) VALUES (1, ?, ?) ON CONFLICT DO NOTHING RETURNING one", Date.now(), addr)
      : await p.d.all("DELETE FROM paused RETURNING one");
    // повтор того же слова ничего не меняет: ни строки истории, ни второй раздачи накопленного
    if (changed.length)
      ctx.after(history(p, { msg: "workshop", kind: i.on ? "paused" : "resumed", who: ctx.who.addr, text: "", data: { by: ctx.who.addr } })
        .then(async () => (i.on ? undefined : resumed(shopOf(p, def, await crew(p))))).finally(() => redefined(p)));
    return { paused: i.on, ...(till === undefined ? {} : { till }) };
  }),
];
