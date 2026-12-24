// Оболочка: панель разделов слева (на телефоне — снизу), горячие клавиши, полоса «нет связи», место для страницы шага.
import { ActionIcon, Button, Tooltip } from "@mantine/core";
import { useHotkeys } from "@mantine/hooks";
import { IconDots, IconLayoutList, IconPlus, IconSearch } from "@tabler/icons-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { KEY, Boundary, personWord, useNow, useUi, useWide } from "../common.tsx";
import { hhmm } from "../lib/time.ts";
import { waitsYou } from "../lib/state.tsx";
import { useFleet } from "../store/fleet.ts";
import { useScheme } from "../theme.ts";
import { Loading, Screen } from "./Busy.tsx";
import { Bar, FailedBar } from "./FailedBar.tsx";
import { linkWord, openPage, useLink } from "./link.ts";
import { LAMP, NAV, REST, sectionOf } from "./nav.ts";
import { newPath } from "./NewSession.tsx";
import { HOST, Steps, StepUrl } from "../lib/Page.tsx";
import { PushBar } from "./PushBar.tsx";
import { UseBar } from "./UseBar.tsx";

/** После G — по клавише, а не по символу: раскладка любая. */
const GO: Record<string, string> = { KeyW: "/work", KeyD: "/docs", KeyF: "/fleet", KeyM: "/workshop", KeyT: "/settings", KeyA: "/archive", KeyS: "/spend", KeyO: "/observe" };

function useGoKeys() {
  const go = useNavigate();
  const armed = useRef(0);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === "KeyG") return void (armed.current = Date.now());
      if (Date.now() - armed.current >= 1200 || !GO[e.code]) return;
      armed.current = 0;
      e.preventDefault();
      go(GO[e.code]);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [go]);
}

/** Полоса «нет связи»: на какое время данные, когда следующая попытка, «Сейчас». Обрыв короче двух с половиной секунд говорит одна лампа. */
export function offlineLine(o: { seen: number; retryAt?: number; now: number; connecting: boolean }): string {
  const data = o.seen ? `данные на ${hhmm(o.seen)}` : "данных ещё нет";
  const left = o.retryAt ? Math.max(0, Math.ceil((o.retryAt - o.now) / 1000)) : 0;
  return `Нет связи с флотом · ${data} · ${o.connecting || !left ? "подключаюсь" : `снова через ${left} с`}`;
}

/** Связь обычно возвращается сама и сразу: полоса на миг только сдвинула бы экран под рукой туда и обратно. */
const BLINK_MS = 2_500;
function OfflineBar() {
  const { seen, retryAt } = useLink(), connecting = useFleet((f) => f.link === "connecting"), now = useNow(), [since] = useState(Date.now);
  const wide = useWide();
  if (now - since < BLINK_MS) return null;
  const bar = (
    <Bar look="over" text={offlineLine({ seen, retryAt, now, connecting })}>
      <Button size="compact-xs" variant="default" onClick={openPage}>Сейчас</Button>
    </Bar>
  );
  // на телефоне она внизу: в разговоре — над полем ввода, в конце окна ленты, у записи и области — над полем «Сказать», иначе над меню разделов
  const spot = wide ? null : document.querySelector(".feed-wrap, .tmain > .ab-say, .app:not(.in-talk) .tabbar");
  return spot ? createPortal(bar, spot) : bar;
}

/** Сама страница не перезагружается: человек мог набирать текст. */
const StaleBar = () => (
  <Bar role="alert" text="Вышла новая версия">
    <Button size="compact-xs" onClick={() => location.reload()}>Обновить</Button>
  </Bar>
);

export function Shell() {
  const go = useNavigate();
  const loc = useLocation();
  // на кадр об одной сессии оболочке отвечать нечем: она берёт из картины только своё
  const link = useFleet((f) => f.link), stale = useFleet((f) => f.stale), you = useFleet((f) => f.you), waiting = useFleet(waitsYou);
  const ui = useUi();
  const scheme = useScheme();
  useGoKeys();
  // «?» — символ: у каждой раскладки он на своей клавише
  useHotkeys([
    ["n", () => go(newPath()), KEY], ["i", () => ui.set({ inspector: !ui.inspector }), KEY],
    ["shift+?", () => go("/keys")], ["mod+K", () => go("/find"), KEY],
  ]);
  const inTalk = /^\/(work|archive)\/.+/.test(loc.pathname);
  const path = "/" + (loc.pathname.split("/")[1] ?? ""), section = sectionOf(path);
  // лампа — только о беде: зелёную, «на связи», принимали за новость
  const lamp = link !== "open" && LAMP[link];

  return (
    <div className={`app${inTalk ? " in-talk" : ""}`}>
      <nav className="rail" aria-label="Разделы">
        <Tooltip label="Новая сессия (N)" position="right"><ActionIcon size={40} radius="md" variant="filled" aria-label="Новая сессия" onClick={() => go(newPath())} mb={6}><IconPlus size={20} /></ActionIcon></Tooltip>
        {NAV.map(([to, word, I]) => (
          // раздел — значок; слово раздела — в подсказке и в имени ссылки. Подсветка — строкой: подсказка вокруг ссылки класс-функцию
          // не передаёт, и раздел, открытый не своим адресом (машина, архив), оставался без неё
          <Tooltip key={to} label={word} position="right">
            <NavLink to={to} aria-label={word} className={section === to ? "active" : ""}>
              <I size={22} stroke={1.6} />
              {to === "/work" && waiting && <span className="dot" aria-label="ждут вас" />}
            </NavLink>
          </Tooltip>
        ))}
        <div style={{ flex: 1 }} />
        {/* первой в нижнем ряду: зажглась или погасла — кнопки под ней стоят на месте */}
        {lamp && (
          <Tooltip label={`${personWord(you?.person ?? "")} · ${linkWord(link)}`} position="right">
            <div style={{ padding: 8 }} role="img" aria-label={linkWord(link)}><span className={`lamp ${lamp}`} style={{ marginTop: 0 }} /></div>
          </Tooltip>
        )}
        <Tooltip label="Найти (Ctrl K)" position="right"><ActionIcon variant="subtle" size="lg" aria-label="Найти" onClick={() => go("/find")}><IconSearch size={18} /></ActionIcon></Tooltip>
        <Tooltip label={scheme.word} position="right"><ActionIcon variant="subtle" size="lg" aria-label="Сменить тему" onClick={scheme.flip}><scheme.Icon size={18} /></ActionIcon></Tooltip>
      </nav>
      <main className="main">
        {stale && <StaleBar />}
        {/* остановленное соединение само не вернётся: о нём уже сказала строка о новой версии */}
        {link !== "open" && link !== "stopped" && you && <OfflineBar />}
        {link === "open" && <PushBar />}
        <UseBar />
        <FailedBar />
        {/* страница шага встаёт сюда и занимает место экрана; сам экран при этом скрыт, но жив */}
        <div id={HOST} className="pagehost" />
        {/* граница загрузки одна и стоит всегда: кусок нового раздела ещё едет — на экране прежний, а не пустое место */}
        <Screen><Suspense fallback={<Loading />}><Boundary name={[...NAV, ...REST].find(([to]) => to === path)?.[1] ?? NAV.find(([to]) => to === section)?.[1] ?? "Экран"} key={loc.pathname.split("/")[1]}><Outlet /></Boundary></Suspense></Screen>
        <Steps />
        <StepUrl />
      </main>
      <nav className="tabbar" aria-label="Разделы">
        <NavLink to="/work"><IconLayoutList size={21} stroke={1.6} />Работа{waiting && <span className="dot" aria-label="ждут вас" />}</NavLink>
        <button type="button" aria-label="Новая сессия" onClick={() => go(newPath())}><IconPlus size={21} />Новая</button>
        {["/workshop", "/docs", "/fleet"].map((at) => { const [to, word, I] = NAV.find(([t]) => t === at)!; return <NavLink key={to} to={to} className={section === to ? "active" : ""}><I size={21} stroke={1.6} />{word}</NavLink>; })}
        {/* лампа связи на телефоне — у «Ещё»: жёлтая при подключении, красная без связи */}
        <NavLink to="/more"><IconDots size={21} />Ещё{lamp && <span className={`linklamp lamp ${lamp}`} role="img" aria-label={linkWord(link)} />}</NavLink>
      </nav>
    </div>
  );
}
