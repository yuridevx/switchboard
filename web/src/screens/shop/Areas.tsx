// Карта — первый экран проекта. Строка — область: слева что в ней есть, куда она идёт и чем пользуются, справа — что делается; дела стоят рядом (Deeds.tsx).
// Порядок строк постоянный: место запоминают глазами.
import { Popover } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { memo } from "react";
import { Link } from "react-router";
import { count } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import type { Shop } from "./model.ts";
import { Row } from "./Road.tsx";
import { FATE_WORD } from "./model.ts";
import { type Area, type Atlas, type Feat, levelOf, REST, timesOf, trips } from "./useMap.ts";
import { DAY } from "./words.ts";

/** Что в области есть: фича — столбик, высота — как часто ею пользуются люди; пустой — никто, бледный — людям не видна; красный — спотыкаются. */
const Tiles = ({ feats }: { feats: Feat[] }) => <span className="fts" role="img" aria-label={count(feats.length, "запись", "записи", "записей")}>{[...feats].sort((a, b) => timesOf(b) - timesOf(a) || Number(!!b.use) - Number(!!a.use)).map((f) => <i key={f.id} className={`ft ${f.use ? `l${levelOf(f)}` : "un"}${trips(f) ? " trip" : ""}`} data-feat={f.id} />)}</span>;

const MARKS = ["work", "wait", "free", "stuck", "done"] as const;
const legend = (of = 0) => [["l4", "пользуются часто"], ["l1", "редко"], ["l0", `никто за ${count(of, "день", "дня", "дней")}`], ["un", "не считаем"], ["l3 trip", "спотыкаются: отказы и повторы"]];
/** Слова над столбиками ведут к тому же поимённо; что значат знаки карты — по нажатию на знак рядом. */
const Legend = ({ of, project }: { of?: number; project: string }) => (
  <span className="rr-key"><Link to={docsPath(project, "page/use")}>чем пользуются</Link><Popover position="bottom-start" shadow="md" width={290}>
    <Popover.Target><button type="button" aria-label="Что значат знаки карты"><IconInfoCircle size={15} stroke={1.7} /></button></Popover.Target>
    <Popover.Dropdown className="shop"><p className="lg-say">Столбик — одна запись</p>{legend(of).map(([c, t]) => <span key={c} className="lg"><i className={`ft ${c}`} />{t}</span>)}<p className="lg-say">Прямоугольник — тикет</p>{MARKS.map((f) => <span key={f} className="lg"><i className={`tmk ${f}`} />{FATE_WORD[f]}</span>)}</Popover.Dropdown>
  </Popover></span>
);

export const Areas = memo(function Areas({ s, map, home, project, root }: { s: Shop; map: Atlas; home: string; project: string; /** место-корень карты */ root: string }) {
  const { areas, rest } = map, line = (id: string, title: string, { done, open }: Pick<Area, "done" | "open">) => ({ id, title, done, open });
  const all = line("all", "Весь проект", { done: [...areas, rest].flatMap((a) => a.done), open: [...areas, rest].flatMap((a) => a.open) }), most = Math.max(1, all.done.filter((x) => x.at! > s.now - DAY).length), same = { s, most, home, whole: true };
  // счёта пользования нет — столбиков тоже: серый ряд без пояснения ни о чём не говорит
  const counted = areas.some((a) => a.feats.some((f) => f.use));
  return (
    <div className={`road areas${s.prod === undefined ? "" : " has-live"}`} aria-label="Карта проекта">
      <div className="rr rr-head"><span className="rr-name"><span className="rr-is"><span>{map.about ? <Link to={docsPath(project, `page/${map.about}`)}>что есть</Link> : "что есть"}{map.areas.some((a) => a.to) && <> → <Link to={docsPath(project, `at/${root}`)}>куда идём</Link></>}</span>{counted && <Legend of={map.of} project={project} />}</span></span>{s.prod !== undefined && <span className="rr-live">в проде<i>за сутки</i></span>}<span className="rr-done">сделано<i>за сутки</i></span><span className="rr-now">сейчас</span><span className="rr-later">ждут</span><span className="rr-none">не взяты</span></div>
      <Row l={all} {...same} aim="" />
      {areas.map((a) => <Row key={a.path} l={line(a.path, a.title, a)} {...same} to={docsPath(project, `at/${a.path}`)} area={a.path} is={counted && <Tiles feats={a.feats} />} aim={a.to} what={a.about} />)}
      {rest.open.length > 0 && <Row l={line("rest", "Вне областей", rest)} {...same} area={REST} aim="" />}
    </div>
  );
});
