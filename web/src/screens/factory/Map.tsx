// «Схема» фабрики: определение проекта одним рисунком — входы, роли и циклы с этапами. Только отрисовка: всё читается из ответа
// фабрики (определение, очереди, счёт работ по этапам, ближайшие сроки) и живых тикетов; правит схему определение проекта, а не экран.
// Три столбца слева направо: вход → роль, которой он даёт работу; этап цикла → роль, которая его ведёт. Тема — вход с циклом вместо
// роли: от неё два пути к этапам, «по имени» и «по расписанию». Куда они ведут и куда этап возвращает работу, называет договор
// (cycleEntry, stageBack) — тем же правилом, что у служб. Нажатие на узел оставляет яркими его связи и показывает подробности
// определения под схемой. На узком экране столбцы стоят друг под другом, а связь между столбцами называет строка узла.
import { cycleEntry, stageBack, stagePosts, type CycleDef, type FactoryState, type PostDef, type RuleDef, type StageDef, type Ticket } from "@sb/protocol";
import { IconClock, IconEye, IconGauge, IconHandFinger, IconRepeat, IconUsers, IconWebhook } from "@tabler/icons-react";
import { useState } from "react";
import { useWide } from "../../common.tsx";
import { ruleWord } from "../../lib/factory.ts";
import { leftWord } from "../../lib/time.ts";

const H = 54, GAP = 10, TOP = 30, STEP = H + GAP + 8;
type Kind = "rule" | "post" | "stage";
type Sel = { kind: Kind; id: string } | null;
type Box = { x: number; y: number };
/** Связь схемы: give — вход даёт работу роли; name и schedule — пути темы к этапу; lead — роль ведёт этап; next — следующий этап; back — возврат. */
type Edge = { d: string; ends: [string, string]; kind: "give" | "name" | "schedule" | "lead" | "next" | "back"; word?: { x: number; y: number; text: string } };
const WAY = { name: "по имени", schedule: "по расписанию" } as const;
const stageId = (cycle: string, stage: string) => `${cycle}/${stage}`;
const key = (s: Sel) => (s ? `${s.kind}:${s.id}` : "");
const ruleIcon = (r: RuleDef) => (r.when ? IconEye : r.hook ? IconWebhook : r.every || r.cron ? IconClock : IconHandFinger);
const postWord = (posts: Record<string, PostDef>, name: string) => posts[name]?.title ?? name;
/** Кто ведёт этап, одной строкой узла: роль, совет с порогом или проверка без модели. */
const doerWord = (s: StageDef, posts: Record<string, PostDef>): string =>
  s.post !== undefined ? postWord(posts, s.post) : s.council ? `совет · ${s.council.pass} из ${s.council.posts.length}` : s.check === true ? "мера темы" : "проверка командой";
const stageIcon = (s: StageDef) => (s.council ? IconUsers : s.check !== undefined ? IconGauge : null);
/** Открытые работы темы на этапе — из списка тикетов: номера и круги под схемой. */
const worksAt = (tickets: Ticket[], rules: RuleDef[], cycle: string, stage: string) =>
  tickets.filter((t) => t.state !== "done" && t.stage === stage && rules.some((r) => r.name === t.on && r.cycle === cycle));

export function FactoryMap({ f, tickets, open }: { f: FactoryState; tickets: Ticket[]; open: (t: Ticket) => void }) {
  const def = f.def, cycles: Array<[string, CycleDef]> = Object.entries(def.cycles ?? {});
  const [sel, setSel] = useState<Sel>(null);
  const [hover, setHover] = useState<Sel>(null);
  const at = hover ?? sel;
  const narrow = !useWide();
  const W = narrow ? 280 : 250, COL = narrow ? [0, 0, 0] : [0, 360, 720];
  // дуга возврата тем шире, чем дальше этап возврата: дуги разной длины не ложатся друг на друга
  const bend = (span: number) => (narrow ? 10 + 6 * span : 14 + 10 * span);
  const FULL = COL[2]! + W + bend(Math.max(1, ...cycles.map(([, c]) => c.stages.length - 1))) + 6;
  const postNames = Object.keys(def.posts), column = (n: number) => TOP + n * (H + GAP) + 14;

  // места узлов: столбец и строка
  const postsTop = narrow ? column(def.on.length) : 0, cyclesTop = narrow ? postsTop + column(postNames.length) : 0;
  const ruleAt = new Map<string, Box>(def.on.map((r, i) => [r.name, { x: COL[0]!, y: TOP + i * (H + GAP) }]));
  const postAt = new Map<string, Box>(postNames.map((n, i) => [n, { x: COL[1]!, y: postsTop + TOP + i * (H + GAP) }]));
  const stageAt = new Map<string, Box>(), cycleAt = new Map<string, number>();
  let y = cyclesTop + TOP;
  for (const [name, c] of cycles) {
    cycleAt.set(name, y);
    y += 26;
    for (const s of c.stages) { stageAt.set(stageId(name, s.name), { x: COL[2]!, y }); y += STEP; }
    y += 14;
  }
  const height = Math.max(column(def.on.length), postsTop + column(postNames.length), y) + 8;
  const mid = (b: Box) => b.y + H / 2;
  /** Кривая между краями узлов соседних столбцов. */
  const curve = (x1: number, y1: number, x2: number, y2: number) => { const k = (x2 - x1) / 2; return `M${x1},${y1} C${x1 + k},${y1} ${x2 - k},${y2} ${x2},${y2}`; };
  /** Путь темы к этапу идёт поверх столбца ролей — по просвету между ними, ближайшему к прямой. */
  const lanes = [TOP - 7, ...postNames.map((_, i) => TOP + i * (H + GAP) + H + GAP / 2)];
  const across = (y1: number, y2: number, shift: number) => {
    const want = (y1 + y2) / 2, ly = lanes.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) + shift;
    const a = COL[1]!, b = a + W, c = COL[2]!, k = (a - W) / 2;
    return `M${W},${y1} C${W + k},${y1} ${a - k},${ly} ${a},${ly} L${b},${ly} C${b + k},${ly} ${c - k},${y2} ${c},${y2}`;
  };

  const edges: Edge[] = [];
  for (const r of def.on) {
    const me = ruleAt.get(r.name)!, id = `rule:${r.name}`;
    if (r.to !== undefined && postAt.has(r.to)) edges.push({ d: narrow ? "" : curve(W, mid(me), COL[1]!, mid(postAt.get(r.to)!)), ends: [id, `post:${r.to}`], kind: "give" });
    const cycle = r.cycle !== undefined ? def.cycles?.[r.cycle] : undefined;
    if (!cycle) continue;
    const entry = cycleEntry(cycle);
    for (const way of ["name", "schedule"] as const) {
      if (way === "schedule" && !r.every && !r.cron) continue;
      const to = stageAt.get(stageId(r.cycle!, entry[way].name))!, up = way === "name" ? -1 : 1, y2 = mid(to) + up * 9;
      edges.push({ d: narrow ? "" : across(mid(me), y2, up * 2.5), ends: [id, `stage:${stageId(r.cycle!, entry[way].name)}`], kind: way, word: { x: COL[2]! - 8, y: y2 + (up < 0 ? -4 : 12), text: WAY[way] } });
    }
  }
  for (const [cn, c] of cycles) c.stages.forEach((s, i) => {
    const me = stageAt.get(stageId(cn, s.name))!, id = `stage:${stageId(cn, s.name)}`;
    for (const p of stagePosts(s)) if (postAt.has(p)) edges.push({ d: narrow ? "" : curve(me.x, mid(me), COL[1]! + W, mid(postAt.get(p)!)), ends: [id, `post:${p}`], kind: "lead" });
    const nx = c.stages[i + 1];
    if (nx) edges.push({ d: `M${me.x + W / 2},${me.y + H} L${me.x + W / 2},${me.y + STEP}`, ends: [id, `stage:${stageId(cn, nx.name)}`], kind: "next" });
    // возврат: дуга по правому краю к этапу возврата; первому этапу возвращать некуда
    const back = stageBack(c, s), j = c.stages.indexOf(back);
    if (i > 0 && j < i) {
      const x = me.x + W, to = stageAt.get(stageId(cn, back.name))!, b = x + bend(i - j);
      edges.push({ d: `M${x},${mid(me)} C${b},${mid(me)} ${b},${mid(to)} ${x + 4},${mid(to)}`, ends: [id, `stage:${stageId(cn, back.name)}`], kind: "back" });
    }
  });

  const lit = (e: Edge) => e.ends.includes(key(at));
  const near = new Set<string>(at ? [key(at), ...edges.filter(lit).flatMap((e) => e.ends)] : []);
  const cls = (id: string) => (at ? (near.has(id) ? " near" : " dim") : "") + (key(sel) === id ? " sel" : "");
  const edgeCls = (e: Edge) => (at ? (lit(e) ? " near" : " dim") : "");
  const node = (kind: Kind, id: string, box: Box) => ({
    className: `fm-node fm-${kind}${cls(`${kind}:${id}`)}`, style: { left: box.x, top: box.y, width: W, height: H }, "data-node": `${kind}:${id}`, "aria-pressed": key(sel) === `${kind}:${id}`,
    onClick: () => setSel(key(sel) === `${kind}:${id}` ? null : { kind, id }), onMouseEnter: () => setHover({ kind, id }), onMouseLeave: () => setHover(null),
  });
  const openOf = (rule: string) => tickets.filter((t) => t.on === rule && t.state !== "done").length;

  return (
    <section className="fmap" aria-label="Схема фабрики">
      <div className="fm-scroll">
        <div className="fm-canvas" style={{ width: FULL, height }}>
          <span className="fm-col" style={{ left: COL[0], top: 0 }}>Входы</span>
          <span className="fm-col" style={{ left: COL[1], top: postsTop }}>Роли</span>
          {cycles.length > 0 && <span className="fm-col" style={{ left: COL[2], top: cyclesTop }}>Циклы</span>}
          <svg width={FULL} height={height} aria-hidden>
            <defs><marker id="fm-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="context-stroke" /></marker></defs>
            {edges.filter((e) => e.d).map((e, i) => <path key={i} d={e.d} data-edge={`${e.kind}:${e.ends.join(">")}`} className={`fm-edge fm-${e.kind}${edgeCls(e)}`} markerEnd="url(#fm-ar)" />)}
            {edges.filter((e) => e.d && e.word).map((e, i) => <text key={i} x={e.word!.x} y={e.word!.y} textAnchor="end" className={`fm-way${edgeCls(e)}`}>{e.word!.text}</text>)}
          </svg>

          {def.on.map((r) => {
            const I = ruleIcon(r), next = f.paused ? undefined : f.next[r.name], made = openOf(r.name);
            const cycle = r.cycle !== undefined ? def.cycles?.[r.cycle] : undefined, entry = cycle && cycleEntry(cycle);
            return (
              <button type="button" key={r.name} {...node("rule", r.name, ruleAt.get(r.name)!)}>
                <span className="fm-ico"><I size={16} stroke={1.6} /></span>
                <span className="fm-title">{r.title ?? r.name}</span>
                {narrow && cycle && entry ? (
                  // узкий экран: пути темы называет строка — знак входа и номер этапа
                  <span className="fm-sub" data-ways>
                    {cycle.title ?? r.cycle}
                    <span className="fm-ico" role="img" aria-label={WAY.name}><IconHandFinger size={12} stroke={1.8} /></span>→ {cycle.stages.indexOf(entry.name) + 1}
                    {(r.every || r.cron) && <><span className="fm-ico" role="img" aria-label={WAY.schedule}><IconClock size={12} stroke={1.8} /></span>→ {cycle.stages.indexOf(entry.schedule) + 1}</>}
                  </span>
                ) : (
                  <span className="fm-sub">{ruleWord(r)}{next !== undefined ? ` · через ${leftWord(next)}` : ""}{r.cycle !== undefined ? ` · ${cycle?.title ?? r.cycle}` : ""}{narrow && r.to !== undefined ? ` → ${postWord(def.posts, r.to)}` : ""}</span>
                )}
                {made > 0 && <span className="fm-count" aria-label={`открытых тикетов ${made}`}>{made}</span>}
              </button>
            );
          })}

          {postNames.map((n) => {
            const p = def.posts[n]!, l = f.load[n];
            return (
              <button type="button" key={n} {...node("post", n, postAt.get(n)!)}>
                <span className="fm-title">{p.title ?? n}{(p.size ?? 1) > 1 ? ` ×${p.size}` : ""}</span>
                <span className="fm-sub">{p.model} · {p.at}</span>
                {l && l.work + l.ready > 0 && <span className="fm-count" aria-label={`в работе ${l.work}, в очереди ${l.ready}`}>{l.work}<i>/</i>{l.ready}</span>}
              </button>
            );
          })}

          {cycles.map(([cn, c]) => (
            <span key={cn} className="fm-cycle" style={{ left: COL[2], top: cycleAt.get(cn)! }}><span className="fm-ico"><IconRepeat size={13} stroke={1.8} /></span>{c.title ?? cn} · до {c.rounds} кругов</span>
          ))}
          {cycles.flatMap(([cn, c]) => c.stages.map((s, i) => {
            const I = stageIcon(s), works = f.stages[cn]?.[s.name] ?? 0;
            return (
              <button type="button" key={stageId(cn, s.name)} {...node("stage", stageId(cn, s.name), stageAt.get(stageId(cn, s.name))!)}>
                <span className="fm-step">{i + 1}</span>
                <span className="fm-title">{s.title ?? s.name}</span>
                <span className="fm-sub">{I && <span className="fm-ico"><I size={12} stroke={1.8} /></span>}{doerWord(s, def.posts)}{s.in ? ` · через ${s.in}` : ""}</span>
                {works > 0 && <span className="fm-count hot" aria-label={`работ на этапе ${works}`}>{works}</span>}
              </button>
            );
          }))}
        </div>
      </div>
      {sel && <Detail f={f} sel={sel} tickets={tickets} open={open} />}
    </section>
  );
}

/** Подробности выбранного узла: то из определения, что не нужно видеть каждый день. */
function Detail({ f, sel, tickets, open }: { f: FactoryState; sel: NonNullable<Sel>; tickets: Ticket[]; open: (t: Ticket) => void }) {
  const def = f.def, row = (k: string, v?: string | number) => (v === undefined || v === "" ? null : <div className="fm-fact"><span>{k}</span><b>{v}</b></div>);
  const stageWord = (c: CycleDef, s: StageDef) => `${c.stages.indexOf(s) + 1}. ${s.title ?? s.name}`;
  const chips = (list: Ticket[]) => list.length > 0 && (
    <div className="fm-made">{list.map((t) => <button key={t.id} type="button" className="fchip" data-work={t.id} onClick={() => open(t)}><span className="mono">{t.id}</span>{t.stage ? ` · круг ${t.round ?? 1}` : ""}</button>)}</div>
  );
  if (sel.kind === "rule") {
    const r = def.on.find((x) => x.name === sel.id);
    if (!r) return null;
    const cycle = r.cycle !== undefined ? def.cycles?.[r.cycle] : undefined, entry = cycle && cycleEntry(cycle);
    return (
      <div className="fm-detail" data-detail={`rule:${r.name}`}>
        <h3>{r.title ?? r.name} <span className="mono muted">{r.name}</span></h3>
        {row("срабатывает", r.when ? `после события «${r.when}»` : ruleWord(r))}
        {row("кому", r.to !== undefined ? postWord(def.posts, r.to) : undefined)}
        {row("цикл", r.cycle !== undefined ? (cycle?.title ?? r.cycle) : undefined)}
        {cycle && entry && row(WAY.name, stageWord(cycle, entry.name))}
        {cycle && entry && (r.every || r.cron) && row(WAY.schedule, stageWord(cycle, entry.schedule))}
        {row(r.cycle !== undefined ? "мера" : "проверка", r.check ? `${r.check.run} · ${r.check.at}` : entry?.judged ? "оценка по рубрике" : undefined)}
        {row(entry?.judged ? "рубрика" : "что сделать", r.text)}
        {chips(tickets.filter((t) => t.on === r.name && t.state !== "done"))}
      </div>
    );
  }
  if (sel.kind === "post") {
    const p = def.posts[sel.id];
    if (!p) return null;
    const leads = Object.entries(def.cycles ?? {}).flatMap(([cn, c]) => c.stages.filter((s) => stagePosts(s).includes(sel.id)).map((s) => `${c.title ?? cn} — ${s.title ?? s.name}`));
    return (
      <div className="fm-detail" data-detail={`post:${sel.id}`}>
        <h3>{p.title ?? sel.id} <span className="mono muted">{sel.id}</span></h3>
        {row("модель", `${p.model} · ${p.key}`)}
        {row("где", `${p.at} · ${p.cwd}`)}
        {row("сессий", p.size ?? 1)}
        {row("срок тикета", p.for)}
        {row("разговор", p.context)}
        {row("раздают", p.givers?.map((g) => postWord(def.posts, g)).join(", "))}
        {row("проверка «сдал»", p.check?.run)}
        {row("роль", p.pieces?.join(", "))}
        {row("получает от входов", def.on.filter((r) => r.to === sel.id).map((r) => r.title ?? r.name).join(", "))}
        {row("ведёт этапы", leads.join("; "))}
      </div>
    );
  }
  const cut = sel.id.indexOf("/"), cn = sel.id.slice(0, cut), c = def.cycles?.[cn], s = c?.stages.find((x) => x.name === sel.id.slice(cut + 1));
  if (!c || !s) return null;
  return (
    <div className="fm-detail" data-detail={`stage:${sel.id}`}>
      <h3>{s.title ?? s.name} <span className="mono muted">{c.title ?? cn}</span></h3>
      {row("ведёт", s.post !== undefined ? `роль: ${postWord(def.posts, s.post)}` : s.council ? `совет: ${s.council.posts.map((p) => postWord(def.posts, p)).join(", ")} — нужно ${s.council.pass} «за»` : s.check === true ? "проверка: команда меры темы, без модели" : s.check ? `проверка: ${s.check.run} · ${s.check.at}` : undefined)}
      {row("«назад» ведёт на", c.stages[0] === s ? undefined : stageWord(c, stageBack(c, s)))}
      {row("выдержка", s.in)}
      {row("предел ожидания", s.wait)}
      {row("что сделать", s.text)}
      {row("темы цикла", def.on.filter((r) => r.cycle === cn).map((r) => r.title ?? r.name).join(", "))}
      {chips(worksAt(tickets, def.on, cn, s.name))}
    </div>
  );
}
