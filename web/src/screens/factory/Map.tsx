// «Схема» фабрики: определение проекта одним рисунком — входы, роли и циклы с этапами. Только отрисовка: всё читается из ответа
// фабрики (определение, очереди, ближайшие сроки) и живых тикетов; правит схему определение проекта, а не экран.
// Три столбца слева направо: вход → роль, которой он даёт работу; этап цикла → роль, которая его ведёт. Нажатие на узел оставляет
// яркими его связи и показывает подробности определения под схемой.
import type { CycleDef, FactoryState, PostDef, RuleDef, StageDef, Ticket } from "@sb/protocol";
import { IconClock, IconEye, IconGauge, IconHandFinger, IconRepeat, IconUsers, IconWebhook } from "@tabler/icons-react";
import { useMediaQuery } from "@mantine/hooks";
import { useState } from "react";
import { ruleWord } from "../../lib/factory.ts";
import { leftWord } from "../../lib/time.ts";

const H = 54, GAP = 10, TOP = 30;
type Sel = { kind: "rule" | "post" | "stage"; id: string } | null;
type Box = { x: number; y: number };
const stageId = (cycle: string, stage: string) => `${cycle}/${stage}`;
const ruleIcon = (r: RuleDef) => (r.when ? IconEye : r.hook ? IconWebhook : r.every || r.cron ? IconClock : IconHandFinger);
/** Посты, которые ведут этап: роль — один, совет — все его члены, проверка — никто (её запускает служба). */
const doers = (s: StageDef): string[] => ("post" in s.by ? [s.by.post] : "posts" in s.by ? s.by.posts : []);
const byWord = (s: StageDef, posts: Record<string, PostDef>): string =>
  "post" in s.by ? (posts[s.by.post]?.title ?? s.by.post) : "posts" in s.by ? (s.by.posts.length > 1 ? `совет · ${s.by.pass} из ${s.by.posts.length}` : `проверяет ${posts[s.by.posts[0]!]?.title ?? s.by.posts[0]}`) : "мера темы";
const stageIcon = (s: StageDef) => ("post" in s.by ? null : "posts" in s.by ? IconUsers : IconGauge);
/** Кривая от правого края одного узла к левому краю другого (или обратно — по знаку). */
const curve = (W: number, a: Box, b: Box, fromRight = true) => {
  const x1 = a.x + (fromRight ? W : 0), y1 = a.y + H / 2, x2 = b.x + (fromRight ? 0 : W), y2 = b.y + H / 2, k = (x2 - x1) / 2;
  return `M${x1},${y1} C${x1 + k},${y1} ${x2 - k},${y2} ${x2},${y2}`;
};

export function FactoryMap({ f, tickets, open }: { f: FactoryState; tickets: Ticket[]; open: (t: Ticket) => void }) {
  const def = f.def, cycles: Record<string, CycleDef> = def.cycles ?? {};
  const [sel, setSel] = useState<Sel>(null);
  const [hover, setHover] = useState<Sel>(null);
  const at = hover ?? sel;
  // узкий экран: столбцы встают друг под другом, связи между столбцами называет строка узла («→ роль»), а не линия
  const narrow = useMediaQuery("(max-width: 640px)") ?? false;
  const W = narrow ? 300 : 250, COL = narrow ? [0, 0, 0] : [0, 330, 660], FULL = COL[2]! + W + (narrow ? 0 : 44);
  const postNames = Object.keys(def.posts), block = (n: number) => TOP + n * (H + GAP) + 14;

  // места узлов: столбец и строка
  const rulesTop = 0, postsTop = narrow ? block(def.on.length) : 0, cyclesTop = narrow ? postsTop + block(postNames.length) : 0;
  const ruleAt = new Map<string, Box>(def.on.map((r, i) => [r.name, { x: COL[0]!, y: rulesTop + TOP + i * (H + GAP) }]));
  const postAt = new Map<string, Box>(postNames.map((n, i) => [n, { x: COL[1]!, y: postsTop + TOP + i * (H + GAP) }]));
  const stageAt = new Map<string, Box>(), cycleAt = new Map<string, number>();
  let y = cyclesTop + TOP;
  for (const [name, c] of Object.entries(cycles)) {
    cycleAt.set(name, y);
    y += 26;
    for (const s of c.stages) { stageAt.set(stageId(name, s.name), { x: COL[2]!, y }); y += H + GAP + 8; }
    y += 14;
  }
  const height = Math.max(TOP + def.on.length * (H + GAP), postsTop + TOP + postNames.length * (H + GAP), y) + 8;

  // связи: вход → роль; этап → роль; раздающий → пост
  type Edge = { d: string; ends: string[]; kind: "give" | "lead" | "back" | "next" };
  const edges: Edge[] = [];
  if (!narrow) for (const r of def.on) if (ruleAt.has(r.name) && postAt.has(r.to)) edges.push({ d: curve(W, ruleAt.get(r.name)!, postAt.get(r.to)!), ends: [`rule:${r.name}`, `post:${r.to}`], kind: "give" });
  for (const [cn, c] of Object.entries(cycles)) {
    c.stages.forEach((s, i) => {
      const me = stageAt.get(stageId(cn, s.name))!, id = `stage:${stageId(cn, s.name)}`;
      for (const p of doers(s)) if (postAt.has(p)) edges.push({ d: narrow ? "" : curve(W, me, postAt.get(p)!, false), ends: [id, `post:${p}`], kind: "lead" });
      const nx = c.stages[i + 1];
      if (nx) edges.push({ d: `M${me.x + W / 2},${me.y + H} L${me.x + W / 2},${me.y + H + GAP + 8}`, ends: [id, `stage:${stageId(cn, nx.name)}`], kind: "next" });
      // возврат: дуга по правому краю к этапу возврата; у первого этапа возврата нет
      const backTo = s.back ?? (i > 0 && !("post" in s.by) ? c.stages[0]!.name : undefined), to = backTo && stageAt.get(stageId(cn, backTo));
      if (to && backTo !== s.name) {
        const x = me.x + W, bend = (narrow ? 14 : 26) + (i % 2) * (narrow ? 8 : 12);
        edges.push({ d: `M${x},${me.y + H / 2} C${x + bend},${me.y + H / 2} ${x + bend},${to.y + H / 2} ${x + 4},${to.y + H / 2}`, ends: [id, `stage:${stageId(cn, backTo!)}`], kind: "back" });
      }
    });
  }
  const key = (s: Sel) => (s ? `${s.kind}:${s.id}` : "");
  const near = new Set<string>(at ? [key(at), ...edges.filter((e) => e.ends.includes(key(at))).flatMap((e) => e.ends)] : []);
  // тема и её цикл подсвечиваются вместе
  if (at?.kind === "rule") { const c = def.on.find((r) => r.name === at.id)?.cycle; if (c) for (const s of cycles[c]?.stages ?? []) near.add(`stage:${stageId(c, s.name)}`); }
  const cls = (id: string) => (at ? (near.has(id) ? " near" : " dim") : "") + (sel && key(sel) === id ? " sel" : "");
  const node = (kind: NonNullable<Sel>["kind"], id: string, at: Box) => ({
    className: `fm-node fm-${kind}${cls(`${kind}:${id}`)}`, style: { left: at.x, top: at.y, width: W, height: H }, "data-node": `${kind}:${id}`,
    onClick: () => setSel(sel && key(sel) === `${kind}:${id}` ? null : { kind, id }), onMouseEnter: () => setHover({ kind, id }), onMouseLeave: () => setHover(null),
  });
  const openOf = (rule: string) => tickets.filter((t) => t.on === rule && t.state !== "done");

  return (
    <section className="fmap" aria-label="Схема фабрики">
      <div className="fm-scroll">
        <div className="fm-canvas" style={{ width: FULL + (narrow ? 26 : 0), height }}>
          <span className="fm-col" style={{ left: COL[0], top: rulesTop }}>Входы</span>
          <span className="fm-col" style={{ left: COL[1], top: postsTop }}>Роли</span>
          {Object.keys(cycles).length > 0 && <span className="fm-col" style={{ left: COL[2], top: cyclesTop }}>Циклы</span>}
          <svg width={FULL + (narrow ? 26 : 0)} height={height} aria-hidden>
            <defs><marker id="fm-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="context-stroke" /></marker></defs>
            {edges.filter((e) => e.d).map((e, i) => <path key={i} d={e.d} className={`fm-edge fm-${e.kind}${at ? (e.ends.includes(key(at)) ? " near" : " dim") : ""}`} markerEnd="url(#fm-ar)" />)}
          </svg>

          {def.on.map((r) => {
            const I = ruleIcon(r), next = f.paused ? undefined : f.next[r.name], made = openOf(r.name).length;
            return (
              <button type="button" key={r.name} {...node("rule", r.name, ruleAt.get(r.name)!)}>
                <span className="fm-ico"><I size={16} stroke={1.6} /></span>
                <span className="fm-title">{r.title ?? r.name}</span>
                <span className="fm-sub">{ruleWord(r)}{next !== undefined ? ` · через ${leftWord(next)}` : ""}{r.cycle ? ` · ${cycles[r.cycle]?.title ?? r.cycle}` : ""}{narrow ? ` → ${def.posts[r.to]?.title ?? r.to}` : ""}</span>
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

          {Object.entries(cycles).map(([cn, c]) => (
            <span key={cn} className="fm-cycle" style={{ left: COL[2], top: cycleAt.get(cn)! }}><span className="fm-ico"><IconRepeat size={13} stroke={1.8} /></span>{c.title ?? cn} · до {c.rounds} кругов</span>
          ))}
          {Object.entries(cycles).flatMap(([cn, c]) => c.stages.map((s, i) => {
            const I = stageIcon(s), works = def.on.filter((r) => r.cycle === cn).flatMap((r) => openOf(r.name)).filter((t) => t.stage === s.name);
            return (
              <button type="button" key={stageId(cn, s.name)} {...node("stage", stageId(cn, s.name), stageAt.get(stageId(cn, s.name))!)}>
                <span className="fm-step">{i + 1}</span>
                <span className="fm-title">{s.title ?? s.name}</span>
                <span className="fm-sub">{I && <span className="fm-ico"><I size={12} stroke={1.8} /></span>}{byWord(s, def.posts)}{s.in ? ` · через ${s.in}` : ""}</span>
                {works.length > 0 && <span className="fm-count hot" aria-label={`работ на этапе ${works.length}`}>{works.length}</span>}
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
  const chips = (list: Ticket[]) => list.length > 0 && (
    <div className="fm-made">{list.map((t) => <button key={t.id} type="button" className="fchip" onClick={() => open(t)}><span className="mono">{t.id}</span>{t.stage ? ` · круг ${t.round ?? 1}` : ""}</button>)}</div>
  );
  if (sel.kind === "rule") {
    const r = def.on.find((x) => x.name === sel.id);
    if (!r) return null;
    return (
      <div className="fm-detail" data-detail={`rule:${r.name}`}>
        <h3>{r.title ?? r.name} <span className="mono muted">{r.name}</span></h3>
        {row("срабатывает", r.when ? `после события «${r.when}»` : ruleWord(r))}
        {row("кому", def.posts[r.to]?.title ?? r.to)}
        {row("цикл", r.cycle ? (def.cycles?.[r.cycle]?.title ?? r.cycle) : undefined)}
        {row(r.cycle ? "мера" : "проверка", r.check ? `${r.check.run} · ${r.check.at}` : undefined)}
        {row("что сделать", r.text)}
        {chips(tickets.filter((t) => t.on === r.name && t.state !== "done"))}
      </div>
    );
  }
  if (sel.kind === "post") {
    const p = def.posts[sel.id];
    if (!p) return null;
    const leads = Object.entries(def.cycles ?? {}).flatMap(([, c]) => c.stages.filter((s) => doers(s).includes(sel.id)).map((s) => `${c.title ?? ""} — ${s.title ?? s.name}`));
    return (
      <div className="fm-detail" data-detail={`post:${sel.id}`}>
        <h3>{p.title ?? sel.id} <span className="mono muted">{sel.id}</span></h3>
        {row("модель", `${p.model} · ${p.key}`)}
        {row("где", `${p.at} · ${p.cwd}`)}
        {row("сессий", p.size ?? 1)}
        {row("срок тикета", p.for)}
        {row("разговор", p.context)}
        {row("раздают", p.givers?.map((g) => def.posts[g]?.title ?? g).join(", "))}
        {row("проверка «сдал»", p.check?.run)}
        {row("роль", p.pieces?.join(", "))}
        {row("получает от входов", def.on.filter((r) => r.to === sel.id).map((r) => r.title ?? r.name).join(", "))}
        {row("ведёт этапы", leads.join("; "))}
      </div>
    );
  }
  const [cn, sn] = sel.id.split("/") as [string, string], c = def.cycles?.[cn], s = c?.stages.find((x) => x.name === sn);
  if (!c || !s) return null;
  const works = def.on.filter((r) => r.cycle === cn).flatMap((r) => tickets.filter((t) => t.on === r.name && t.state !== "done" && t.stage === sn));
  return (
    <div className="fm-detail" data-detail={`stage:${sel.id}`}>
      <h3>{s.title ?? s.name} <span className="mono muted">{c.title ?? cn}</span></h3>
      {row("ведёт", "post" in s.by ? `роль: ${def.posts[s.by.post]?.title ?? s.by.post}` : "posts" in s.by ? `совет: ${s.by.posts.map((p) => def.posts[p]?.title ?? p).join(", ")} — нужно ${s.by.pass} «за»` : "проверка: команда меры темы, без модели")}
      {row("«назад» ведёт на", c.stages.find((x) => x.name === (s.back ?? c.stages[0]!.name))?.title)}
      {row("выдержка", s.in)}
      {row("что сделать", s.text)}
      {row("темы цикла", def.on.filter((r) => r.cycle === cn).map((r) => r.title ?? r.name).join(", "))}
      {chips(works)}
    </div>
  );
}
