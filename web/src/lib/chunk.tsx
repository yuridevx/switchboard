// Кусок сборки, которого на адресе уже нет: выкладка убрала файлы прежней версии. Кто перечитывает страницу, решают здесь:
// переход на экран — перечитывает и открывает его новой версией; кусок внутри открытого экрана — нет, там может стоять набранное.
import { lazy, type ComponentType } from "react";
import { useFleet } from "../store/fleet.ts";

type Load<P> = () => Promise<{ default: ComponentType<P> }>;

const screens: Load<object>[] = [];
/** Экран: куска нет — страница перечитывает себя. Один раз на сборку: счёт ведёт скрипт в index.html. */
export const lazyScreen = (load: Load<object>) => (screens.push(load), lazy(() => load().catch((e: unknown) => {
  dispatchEvent(new Event("sb:reload"));
  throw e;
})));
/** Загрузить куски экранов заранее — когда пришла первая картина флота и браузеру нечего делать: раньше они отбирают связь у первого экрана.
 *  Человек бережёт трафик — не грузить. Не вышло — скажет переход на экран. */
export function readAhead(): void {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const go = () => void Promise.allSettled(screens.map((load) => load()));
  // у Safari события «браузер свободен» нет: он ждёт секунду
  const off = useFleet.subscribe(({ you }) => you && (off(), typeof requestIdleCallback === "function" ? requestIdleCallback(go) : setTimeout(go, 1000)));
}

/** Часть открытого экрана: куска нет — на её месте plain. Строку «Вышла новая версия» ставит shell/link.ts. */
export const lazyPart = <P,>(load: Load<P>, plain: ComponentType<P>) => lazy(() => load().catch(() => ({ default: plain })));
