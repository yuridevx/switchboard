// Карта — первый экран проекта. Строка — область: слева что в ней есть и чем пользуются, посередине что делается, справа куда она идёт. Порядок строк
// постоянный: место запоминают глазами.
import { Popover } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { memo } from "react";
import { Link } from "react-router";
import { count } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import { DayHead, useNear } from "./Grid.tsx";
import type { Shop } from "./model.ts";
import { Row } from "./Road.tsx";
import { type Area, type Atlas, type Feat, levelOf, timesOf, trips } from "./useMap.ts";
import { DAY } from "./words.ts";

/** Что в области есть: фича — столбик, высота — как часто ею пользуются люди; пустой — никто, бледный — людям не видна; красный — спотыкаются. */
const Tiles = ({ feats }: { feats: Feat[] }) => <span className="fts" role="img" aria-label={count(feats.length, "запись", "записи", "записей")}>{[...feats].sort((a, b) => timesOf(b) - timesOf(a) || Number(!!b.use) - Number(!!a.use)).map((f) => <i key={f.id} className={`ft ${f.use ? `l${levelOf(f)}` : "un"}${trips(f) ? " trip" : ""}`} data-feat={f.id} />)}</span>;

const legend = (of = 0) => [["l4", "пользуются часто"], ["l1", "редко"], ["l0", `никто за ${count(of, "день", "дня", "дней")}`], ["un", "людям не видна: не считаем"], ["l3 trip", "спотыкаются: отказы и повторы"]];
/** Что значит столбик — по нажатию на слова над ними. */
const Legend = ({ of }: { of?: number }) => (
  <Popover position="bottom-start" shadow="md" width={290}>
    <Popover.Target><button type="button" className="rr-key">чем пользуются<IconInfoCircle size={13} stroke={1.7} /></button></Popover.Target>
    <Popover.Dropdown className="shop"><p className="lg-say">Столбик — одна запись</p>{legend(of).map(([c, t]) => <span key={c} className="lg"><i className={`ft ${c}`} />{t}</span>)}</Popover.Dropdown>
  </Popover>
);

export const Areas = memo(function Areas({ s, map, home, project }: { s: Shop; map: Atlas; home: string; project: string }) {
  const near = useNear(), { areas, rest } = map, line = (id: string, title: string, { done, open }: Pick<Area, "done" | "open">) => ({ id, title, done, open });
  const all = line("all", "Весь проект", { done: [...areas, rest].flatMap((a) => a.done), open: [...areas, rest].flatMap((a) => a.open) }), most = Math.max(1, all.done.filter((x) => x.at! > s.now - DAY).length), same = { s, near, most, home, whole: true };
  // счёта пользования нет — столбиков тоже: серый ряд без пояснения ни о чём не говорит
  const counted = areas.some((a) => a.feats.some((f) => f.use));
  return (
    <div className={`road areas${s.prod === undefined ? "" : " has-live"}`} aria-label="Карта проекта">
      <DayHead now={s.now} near={near} prod={s.prod} made say={<span className="rr-is">{map.about ? <Link to={docsPath(project, `page/${map.about}`)}>что есть</Link> : <span>что есть</span>}{counted && <Legend of={map.of} />}</span>} when="направление" />
      <Row l={all} {...same} />
      {areas.map((a) => <Row key={a.path} l={line(a.path, a.title, a)} {...same} to={docsPath(project, `at/${a.path}`)} is={counted && <Tiles feats={a.feats} />} aim={a.to} />)}
      {rest.open.length > 0 && <Row l={line("rest", "Вне областей", rest)} {...same} />}
    </div>
  );
});
