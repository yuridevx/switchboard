// Кусок сборки, которого на адресе уже нет: выкладка убрала файлы прежней версии. Кто перечитывает страницу, решают здесь:
// переход на экран — перечитывает и открывает его новой версией; кусок внутри открытого экрана — нет, там может стоять набранное.
import { lazy, type ComponentType } from "react";

type Load<P> = () => Promise<{ default: ComponentType<P> }>;

/** Экран: куска нет — страница перечитывает себя. Один раз на сборку: счёт ведёт скрипт в index.html. */
export const lazyScreen = (load: Load<object>) => lazy(() => load().catch((e: unknown) => {
  dispatchEvent(new Event("sb:reload"));
  throw e;
}));

/** Часть открытого экрана: куска нет — на её месте plain. Строку «Вышла новая версия» ставит shell/link.ts. */
export const lazyPart = <P,>(load: Load<P>, plain: ComponentType<P>) => lazy(() => load().catch(() => ({ default: plain })));
