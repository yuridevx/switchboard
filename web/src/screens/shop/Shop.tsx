// Разделы проекта из его мастерской: под общей шапкой (Head.tsx) — дела, доски, сессии, числа, устройство. Чтения на весь экран одни (useShop).
import { bookHistory, peopleList, type Project, shopPath, sitesFresh } from "@sb/protocol";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Link, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from "react-router";
import { Failed, useCall } from "../../common.tsx";
import { docsPath } from "../../session/index.ts";
import { Boards } from "./Boards.tsx";
import { Asked } from "./Deeds.tsx";
import { useHands } from "./hands.ts";
import { ProjectHead, useLastProject, useMine } from "./Head.tsx";
import { Look } from "./Look.tsx";
import { MapView } from "./MapView.tsx";
import { News, Over } from "./News.tsx";
import { Numbers } from "./Numbers.tsx";
import { Peek } from "./Peek.tsx";
import { People } from "./People.tsx";
import { Crew, Holds, Main, Speed } from "./Pulse.tsx";
import { Road } from "./Road.tsx";
import { Say } from "./Say.tsx";
import { Setup } from "./Setup.tsx";
import { useMap } from "./useMap.ts";
import { useShop } from "./useShop.ts";
import "./shop.css";

export function Workshop() {
  const { project, tab } = useParams(), go = useNavigate(), people = useCall(peopleList, {}), mine = useMine(people.data?.projects), pick = useLastProject(project, mine);
  useEffect(() => { if (!project && pick) go(shopPath(pick), { replace: true }); }, [project, pick, go]);
  if (people.error) return <Failed error={people.error} retry={() => void people.refetch()} />;
  if (!project || !people.data) return <div className="hole">{mine && !pick ? "Проектов нет" : null}</div>;
  const own = people.data.projects.find((p) => p.id === project);
  return own ? <Screen key={project} project={project} own={own} tab={tab ?? ""} /> : <div className="hole">Проекта {project} нет</div>;
}

/** Место прокрутки у каждого шага истории: новый раздел открывается сверху, «Назад» возвращает туда, откуда ушли. */
const places = new Map<string, number>();
function usePlace(at: string, /** содержимое на экране: раньше места, куда вернуться, ещё нет */ ready: boolean) {
  const ref = useRef<HTMLDivElement>(null), { key } = useLocation(), back = useNavigationType() === "POP";
  // только на смене раздела: набор поиска и отбор меняют адрес, а место — нет
  useLayoutEffect(() => { if (ready && ref.current) ref.current.scrollTop = back ? places.get(key) ?? 0 : 0; }, [at, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref, onScroll: () => void (ready && places.set(key, ref.current!.scrollTop)) };
}

function Screen({ project, own, tab }: { project: string; own: Project; tab: string }) {
  const shop = useShop(project), { s, def, boards, refused, retry, onBook, applied, home, root } = shop, hands = useHands(project, def, s), book = onBook.data, numbers = book?.numbers ?? [], points = useCall(bookHistory, { project }, { quiet: true }).data?.points ?? {}, fresh = useCall(sitesFresh, { project }, { quiet: true }), sites = fresh.isPending ? undefined : fresh.data?.sites ?? [], paused = applied?.paused;
  // карту включает определение; у остальных первым стоят «Дела»
  const onMap = !tab && def?.map !== undefined, map = useMap(project, s, def);
  // «Новое» ждёт реестра записей, а его читают из git секунды: всё, что известно без него, — на экране раньше
  const [q] = useSearchParams(), deeds = !tab || tab === "deeds", wait = !s || !def || !boards || (q.has("a") && !!map.wait), place = usePlace(`${tab} ${q.get("b") ?? ""}`, !wait && !(deeds && map.wait));
  const body = () => {
    if (refused) return <Failed error={refused} retry={retry} />;
    if (!s || !def || !boards || wait) return <div className="sh-wait" />;
    // в адресе — область карты, а память не ответила: чьи тикеты показывать, неизвестно, и «ноль» было бы неправдой
    if (tab === "boards" && q.has("a") && !map.atlas && map.error) return <Failed error={map.error} retry={map.retry} />;
    if (tab === "boards") return <Boards s={s} boards={boards} def={def} hands={hands} numbers={numbers} points={points} home={home} project={project} map={map.atlas} />;
    if (tab === "people") return <People s={s} hands={hands} def={def} project={project} />;
    if (tab === "setup") return <Setup project={project} root={root} a={applied} s={s} hands={hands} connections={book?.connections} now={book?.now} />;
    if (onMap) return map.atlas ? <MapView map={map.atlas} def={def} project={project} root={root} name={own.name} /> : map.error ? <Failed error={map.error} retry={map.retry} /> : <div className="sh-wait" />;
    if (deeds) return (
      <>
        <div className="aim-row">{map.vision && <Link to={docsPath(project, "page/direction")} className="aim">{map.vision}</Link>}<Say project={s.boards.length ? project : undefined} to={root} at={project} ask="Сказать проекту" head={own.name} /></div>
        <Look list={sites} now={s.now} me={s.me} />
        <div className="pulse"><Crew hands={hands} s={s} home={home} /><Speed s={s} home={home} /><Main list={numbers} points={points} home={home} now={s.now} /><Holds s={s} home={home} hands={hands} def={def} paused={paused} /></div>
        <Over s={s} home={home} /><Asked s={s} home={home} /><Road s={s} home={home} />
        {/* последним: приходит позже остального и ничего под рукой не сдвигает */}{map.atlas && <News map={map.atlas} project={project} />}
      </>
    );
    return onBook.error ? <Failed error={onBook.error} retry={() => void onBook.refetch()} /> : book && <Numbers numbers={numbers} points={points} now={book.now} s={s} def={def} />;
  };
  // карта — весь экран: листать нечего, приближают её саму. Рамка у разделов одна: шапка с открытым меню переживает и приход карты
  return (
    <div className={onMap ? "mv-out" : "scroll"} {...place}>
      <Peek s={s}>
        <div className={onMap ? "shop mv-page" : "page shop"}>
          <ProjectHead project={project} tab={tab} shop={shop} />
          {body()}
        </div>
      </Peek>
    </div>
  );
}
