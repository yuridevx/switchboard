// Отчёты страницы об ошибках в наблюдение флота: одна ошибка — один отчёт, не чаще пяти в минуту.
import { obsReport } from "@sb/protocol";
import { api, quietly } from "../api.ts";

/** У ошибки без текста сообщение события — голое «Uncaught»: тогда берём имя и текст самой ошибки. */
export const errorText = (message: string, error?: { name?: string; message?: string }) => (error?.message ? `${error.name ?? "Error"}: ${error.message}` : message.replace(/^Uncaught\s*/, "") || "ошибка без текста");
/** Текст события ошибки окна: у ошибки без подробностей («Script error.») называем, откуда она — файл и строка отличают свой код от вставки браузера. */
export const eventText = (e: { message: string; error?: { name?: string; message?: string } | null; filename?: string; lineno?: number }) =>
  errorText(e.message, e.error ?? undefined) + (e.error ? "" : ` · ${e.filename || "источник не назван"}:${e.lineno ?? 0}`);

/** Браузер отложил замер размеров на следующий кадр и сказал об этом событием ошибки: ничего не сломалось, отчитываться не о чем. */
export const isNotice = (message: string) => message.startsWith("ResizeObserver loop");

const said = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));
/** Кто бросил: первый компонент места в дереве, которое называет React. */
const thrower = (componentStack?: string) => /\bat ([\w$.]+)/.exec(componentStack ?? "")?.[1];

/** Отчёт в наблюдение флота; до входа отчитываться некому. */
export const toFleet = (msg: string, stack?: string): void => {
  if (api) quietly(obsReport, { part: "web", level: "error", msg, ...(stack ? { stack } : {}) });
};

/** Отчёт с ограничителем: шестой за минуту не уходит, чтобы сбой не завалил флот отчётами. */
export function reporter(send: (msg: string, stack?: string) => void) {
  let sent = 0;
  setInterval(() => (sent = 0), 60_000);
  return (msg: string, stack?: string): void => {
    if (sent++ >= 5) return;
    // где это случилось: экран, приложение с экрана «Домой» или вкладка, браузер — без этого ошибку с телефона не разобрать
    const where = `${location.hash.split("?")[0] || "#/"} · ${window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone ? "с экрана Домой" : "вкладка"} · ${navigator.userAgent.replace("Mozilla/5.0 ", "").slice(0, 110)}`;
    send(`${msg.slice(0, 380)} · ${where}`, stack ? stack.slice(0, 4000) : undefined);
  };
}

/** Ошибки отрисовки — корню React: он отдаёт их с местом в дереве. Пойманную границей экрана отчитывает только корень — граница её лишь показывает. */
export function rootErrors(report: (msg: string, stack?: string) => void) {
  const stack = (e: unknown, info: { componentStack?: string }) => `${e instanceof Error ? e.stack : ""}\n${info.componentStack ?? ""}`;
  return {
    onUncaughtError: (e: unknown, info: { componentStack?: string }) => report("отрисовка: " + said(e), stack(e, info)),
    onCaughtError: (e: unknown, info: { componentStack?: string }) => report(`экран ${thrower(info.componentStack) ?? "без имени"}: ${said(e)}`, stack(e, info)),
  };
}
