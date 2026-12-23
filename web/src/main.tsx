// Вход страницы: провод (мок или настоящий флот), вход по приглашению, картина флота, маршруты.
import { browserLacks } from "./lib/browser.ts";
import "@fontsource-variable/onest/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "@mantine/charts/styles.css";
import "./styles.css";
import "./screens/screens.css";
import "./screens/fleet/fleet.css";
import "./screens/docs/docs.css";
import "./screens/workshop.css";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClientProvider } from "@tanstack/react-query";
import { Suspense } from "react";
import { createRoot } from "react-dom/client";
import { createHashRouter, Navigate } from "react-router";
import { RouterProvider } from "react-router/dom";
import { isMock } from "./api.ts";
import { Boundary } from "./common.tsx";
import { given } from "./given.ts";
import { lazyScreen } from "./lib/chunk.tsx";
import { onOpenFromPush } from "./lib/push.ts";
import { eventText, isNotice, reporter, rootErrors, toFleet } from "./lib/report.ts";
import { reads } from "./reads.ts";
import { Work } from "./screens/Work.tsx";
import { Loading } from "./shell/Busy.tsx";
import { Consent } from "./shell/Consent.tsx";
import { Gate } from "./shell/Gate.tsx";
import { openFromQuery } from "./shell/open.ts";
import { Find, Keys, More } from "./shell/Find.tsx";
import { NewSession } from "./shell/NewSession.tsx";
import { Shell } from "./shell/Shell.tsx";
import { giveSpeech } from "./speech/index.ts";
import { theme } from "./theme.ts";

// Редкие разделы — отдельными кусками сборки: графики и таблицы не грузятся, пока их не открыли.
const Archive = lazyScreen(() => import("./screens/Archive.tsx").then((m) => ({ default: m.Archive })));
const Docs = lazyScreen(() => import("./screens/Docs.tsx").then((m) => ({ default: m.Docs })));
const Workshop = lazyScreen(() => import("./screens/shop/Shop.tsx").then((m) => ({ default: m.Workshop })));
const WorkshopTicket = lazyScreen(() => import("./screens/shop/Ticket.tsx").then((m) => ({ default: m.WorkshopTicket })));
const Fleet = lazyScreen(() => import("./screens/Fleet.tsx").then((m) => ({ default: m.Fleet })));
const Machine = lazyScreen(() => import("./screens/Machine.tsx").then((m) => ({ default: m.Machine })));
const Observe = lazyScreen(() => import("./screens/Observe.tsx").then((m) => ({ default: m.Observe })));
const Settings = lazyScreen(() => import("./screens/Settings.tsx").then((m) => ({ default: m.Settings })));
const Spend = lazyScreen(() => import("./screens/Spend.tsx").then((m) => ({ default: m.Spend })));
// пока кусок сборки грузится, экран занят: знак aria-busy у области экрана
const late = (el: React.ReactNode) => <Suspense fallback={<Loading />}>{el}</Suspense>;

// прототип на снимке флота: открывается сразу на «Мастерской»
const REAL = import.meta.env.VITE_REAL || new URLSearchParams(location.search).get("real") !== null;
const opened = openFromQuery(location.search, location.hash);
if (opened) history.replaceState(null, "", location.pathname + opened.search + opened.hash);

const router = createHashRouter([
  {
    path: "/", element: <Shell />,
    children: [
      { index: true, element: <Navigate to={REAL ? "/workshop" : "/work"} replace /> },
      { path: "work/:callsign?", element: <Work /> },
      { path: "workshop/:project?/:tab?", element: late(<Workshop />) },
      { path: "workshop/:project/t/:id", element: late(<WorkshopTicket />) },
      { path: "workshop/:project/at/*", element: late(<Workshop />) },
      { path: "workshop/:project/page/:page", element: late(<Workshop />) },
      { path: "docs/:project?", element: late(<Docs />) },
      { path: "docs/:project/at/*", element: late(<Docs />) },
      { path: "docs/:project/page/:page", element: late(<Docs />) },
      { path: "docs/:project/tag/:tag", element: late(<Docs />) },
      { path: "archive/:talk?", element: late(<Archive />) },
      { path: "spend", element: late(<Spend />) },
      { path: "fleet/:tab?", element: late(<Fleet />) },
      { path: "machine/:name", element: late(<Machine />) },
      { path: "observe/:tab?", element: late(<Observe />) },
      { path: "settings/:tab?", element: late(<Settings />) },
      { path: "new", element: <NewSession /> },
      { path: "find", element: <Find /> },
      { path: "more", element: <More /> },
      { path: "keys", element: <Keys /> },
      { path: "*", element: <Navigate to="/work" replace /> },
    ],
  },
]);

// клик по уведомлению при открытой странице: сервис-воркер просит перейти к сессии
onOpenFromPush((hashPath) => void router.navigate(hashPath));

// ошибки страницы вне экранов — в наблюдение
const report = reporter(toFleet);
window.addEventListener("error", (e) => { if (!isNotice(e.message)) report(eventText(e), e.error?.stack); });
window.addEventListener("unhandledrejection", (e) => report(String(e.reason?.message ?? e.reason), e.reason?.stack));

/** Экран согласия внешнего клиента живёт по пути /consent, а не в маршрутах после #. */
const isConsent = location.pathname.replace(/\/+$/, "") === "/consent";

const lacks = browserLacks();

// Ошибка отрисовки: React отдаёт её сюда с местом в дереве; без этого браузер показывает безымянную «Script error.»
const start = () => createRoot(document.getElementById("root")!, rootErrors(report)).render(
  lacks.length ? (
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <div className="hole" role="alert" style={{ height: "100dvh", flexDirection: "column", gap: 8, padding: 24, textAlign: "center" }}>
        <b>Браузер устарел</b>
        <span>Странице не хватает: {lacks.join(", ")}. Обновите браузер или откройте страницу в другом.</span>
      </div>
    </MantineProvider>
  ) : (
  <MantineProvider theme={theme} defaultColorScheme="auto">
    <QueryClientProvider client={reads}>
        <Notifications position="bottom-right" />
        <Boundary name="Страница"><Gate>{isConsent ? <Consent /> : <RouterProvider router={router} />}</Gate></Boundary>
    </QueryClientProvider>
  </MantineProvider>
  ),
);

// Адрес флота не назван — страница живёт на моке: он и речь по сценарию грузятся отдельными кусками, вход ждёт их. На настоящем флоте вход рисуется сразу.
/** Прототип живёт в часе снимка: сроки и «сколько прошло» стоят такими, какими были на флоте. */
function clockAt(at: number) {
  const D = Date, off = D.now() - at;
  const shifted = class extends D { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(D.now() - off); } static now() { return D.now() - off; } };
  globalThis.Date = shifted as DateConstructor;
}
const real = async () => { if (!REAL) return; const r = await fetch("real.json"); given.real = await r.json(); clockAt(given.real!.at); };
if (isMock) void real().then(() => Promise.all([import("./mock/fleet.ts"), import("./mock/speech.ts")]).then(([{ createMock }, { scriptedSpeech }]) => (Object.assign(given, { createMock }), giveSpeech(scriptedSpeech()), start())));
else start();
