// Соединение страницы с картиной флота: причина остановки, когда следующая попытка, «подключиться сейчас». Само состояние — в картине (useFleet, link).
import type { Link, LinkState } from "@sb/protocol";
import { create } from "zustand";
import { api } from "../api.ts";
import { onWake } from "../lib/wake.ts";
import { staleBy } from "../reads.ts";
import { useFleet } from "../store/fleet.ts";

type LinkMeta = {
  /** слово закрытия у stopped: revoked, bad_key, proto, forbidden… */
  why?: string;
  /** когда пришёл последний кадр картины */
  seen: number;
  /** когда следующая попытка подключиться */
  retryAt?: number;
};
export const useLink = create<LinkMeta>(() => ({ seen: 0 }));

let link: Link | null = null;
onWake(() => link?.wake?.());

const stale = () => useFleet.setState({ stale: true });
// куска прежней сборки на адресе уже нет. Без связи кусок не грузится и у нынешней сборки: тогда говорит полоса связи
window.addEventListener("vite:preloadError", () => useFleet.getState().link === "open" && stale());

/** Открыть соединение заново: при входе и по кнопке «Сейчас». */
export function openPage(): void {
  link?.close();
  useLink.setState({ why: undefined, retryAt: undefined });
  useFleet.getState().setLink("connecting");
  link = api.transport.open("page", {
    onFrame: (f) => {
      staleBy(f, useFleet.getState().you !== null);
      useFleet.getState().apply(f);
      useLink.setState({ seen: Date.now() });
    },
    onState: (state, why) => {
      // причина — раньше состояния: экран остановки читает её вместе с ним
      useLink.setState({ why, ...(state === "open" ? { retryAt: undefined } : {}) });
      useFleet.getState().setLink(state);
      if (why === "proto") stale();
    },
    onPause: (ms) => useLink.setState({ retryAt: Date.now() + ms }),
  });
}

export function closePage(): void {
  link?.close();
  link = null;
}

/** Слово о связи для лампы и полосы. */
export const linkWord = (s: LinkState): string => (s === "open" ? "на связи" : s === "connecting" ? "подключаюсь" : s === "stopped" ? "связь остановлена" : "нет связи");
