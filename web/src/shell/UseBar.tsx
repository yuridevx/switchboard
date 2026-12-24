// Чем пользуется человек: метка человека у запросов страницы и действия, у которых запроса нет, — открытый раздел, форма, нажатие.
// Всё начинается с полосы: пока человек её не видел, не пишется ничего. Содержание отсюда не уходит: имя действия — из списка договора (USES),
// от адреса — раздел и вкладка, и только те, что в списке есть. Браузером правит скрипт — страница молчит: это проверка, а не человек.
import { type InputOf, useAdd, USES, workshopGet } from "@sb/protocol";
import { Button } from "@mantine/core";
import { useEffect } from "react";
import { useLocation } from "react-router";
import { quietly, setHand } from "../api.ts";
import { useCall, useMyPrefs } from "../common.tsx";
import { kvSet } from "../lib/kv.ts";
import { Bar } from "./FailedBar.tsx";

type Row = InputOf<typeof useAdd>["rows"][number];
/** «Понятно» помнят настройки человека: на втором устройстве полосы уже нет. */
const KNOWN = "useKnown", BATCH_MS = 30_000;
/** Телефон — где наведения нет. */
const hand = () => (matchMedia("(hover: none)").matches ? "phone" : "pc");

let rows: Row[] = [], timer: ReturnType<typeof setTimeout> | undefined;
/** Пачка — раз в полминуты и при уходе со страницы; не ушла — потеряна. */
function send() {
  clearTimeout(timer);
  timer = undefined;
  if (rows.length) quietly(useAdd, { rows: rows.splice(0) });
}
function seen(action: Row["action"]) {
  rows.push({ action, at: Date.now() });
  timer ??= setTimeout(send, BATCH_MS);
}

/** Раздел по адресу: с вкладкой, если у неё своя строка; «Новая сессия» — форма. */
export function screenOf(path: string): Row["action"] | undefined {
  const [at, second, third] = path.split("/").slice(1), tab = at === "workshop" ? third : second;
  return [`screen:${at}:${tab}`, `screen:${at}`, `open:${at}`].find((k): k is Row["action"] => Object.hasOwn(USES, k));
}

/** Открытый экран. На первом адресе проекта их два: карта, а у кого её нет — дела; какой из них человек увидел, говорит определение. */
function useScreen(on: boolean): Row["action"] | undefined {
  const path = useLocation().pathname, [at, project, tab] = path.split("/").slice(1), first = at === "workshop" && !tab, def = useCall(workshopGet, on && first && project ? { project, full: true } : null, { quiet: true });
  return !first ? screenOf(path) : def.isPending ? undefined : def.data?.def.map === undefined ? "screen:workshop:deeds" : "screen:workshop";
}

/** Нажатие на помеченное (data-use). Закрыть открытое и выключить включённое — не действие. */
function tapped(e: MouseEvent) {
  const el = (e.target as Element).closest<HTMLElement>("[data-use]");
  if (el && !el.matches('[aria-expanded="true"], [aria-pressed="true"]')) seen(el.dataset.use as Row["action"]); // имя держит гейт
}
const left = () => void (document.visibilityState === "hidden" && send());

function count() {
  setHand(hand());
  // раньше страницы: после её ответа на нажатие кнопка уже «открыта»
  document.addEventListener("click", tapped, true);
  document.addEventListener("visibilitychange", left);
  return () => {
    setHand(undefined);
    document.removeEventListener("click", tapped, true);
    document.removeEventListener("visibilitychange", left);
    // страницу могли отдать другому человеку: неушедшее записалось бы на него
    clearTimeout(timer);
    [rows, timer] = [[], undefined];
  };
}

export function UseBar() {
  const prefs = useMyPrefs(), known = prefs.values[KNOWN] === true, on = prefs.ready && !navigator.webdriver, screen = useScreen(on);
  useEffect(() => (on ? count() : undefined), [on]);
  useEffect(() => { if (on && screen) seen(screen); }, [on, screen]);
  // на вопрос из уведомления отвечает сервис-воркер: метку он берёт там же, где пропуск
  useEffect(() => { if (on && known) void kvSet("hand", hand()); }, [on, known]);
  if (!on || known) return null;
  return (
    <Bar text="Флот записывает, какими функциями вы пользуетесь, — без текста">
      <Button size="compact-xs" onClick={() => void prefs.save(KNOWN, () => true)}>Понятно</Button>
    </Bar>
  );
}
