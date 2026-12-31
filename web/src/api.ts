// Провод страницы: мок флота или настоящий адрес. Код экранов один и тот же.
import { type Api, CallError, type CallReply, callSession, createApi, type Frame, httpTransport, type InputOf, machineOf, type OutputOf, READ_MS, redeem, type RequestDef, sayError, sayWord, type SdkMethod, sessionCall, sessionOpen } from "@sb/protocol";
import { create } from "zustand";
import { given } from "./given.ts";
import { type Asked, type AskName, askSays } from "./lib/asks.ts";
import { kept } from "./lib/local.ts";
import type { Mock } from "./mock/fleet.ts";
import { useFleet } from "./store/fleet.ts";

const q = new URLSearchParams(location.search);
// Адрес флота: сборка для выкладки (VITE_FLEET=origin) берёт адрес самой страницы, и ссылка его не меняет — иначе пропуск устройства ушёл бы на адрес из ссылки;
// ?fleet=<адрес> действует только там, где сборка адреса не задала (разработка); ?mock — мок на любой сборке.
const built = import.meta.env.VITE_FLEET as string | undefined;
export const fleetBase: string = q.get("mock") !== null ? "" : built ? (built === "origin" ? location.origin : built) : (q.get("fleet") ?? "");
export const isMock = !fleetBase;
const KEY = "sb2.key";

export const keyStore = {
  get: (): string => kept.get(KEY) ?? "",
  set: (k: string) => kept.set(KEY, k),
  clear: () => kept.set(KEY, null),
};

export let mock: Mock | null = null;
export let api: Api;
let hand: Frame["hand"];
/** Метка человека у каждого запроса страницы; нет — запросы идут без неё. Ставит полоса о записи (shell/UseBar.tsx). */
export const setHand = (h: Frame["hand"]) => void (hand = h);

/** Байты в хранилище по ссылке загрузки. */
export async function putBytes(url: string, body: Blob, stop?: AbortSignal): Promise<void> {
  if (mock) return mock.put(url, body);
  const res = await fetch(url, { method: "PUT", body, signal: stop });
  if (!res.ok) throw new Error(`хранилище ответило ${res.status}`);
}

/** Текст файла по адресу: «текст для агента» записи из git — сам её файл на сайте записей проекта. */
export async function getText(url: string): Promise<string> {
  if (mock) return mock.text(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`сайт ответил ${res.status}`);
  return res.text();
}

/** Строка сессии в картине. Ответ на просьбу и картина едут двумя соединениями, и ответ бывает первым: экран открыл бы сессию, которой у него ещё нет. Нет связи или компьютер спит — ждать нечего: строки пока и не будет. */
const inPicture = (c: string) => new Promise<void>((done) => {
  const there = (f = useFleet.getState()) => !!f.sessions[c] || f.link !== "open" || !f.machines[machineOf(c)!]?.online;
  if (there()) return done();
  const off = useFleet.subscribe((f) => there(f) && end()), timer = setTimeout(() => end(), READ_MS), end = () => (off(), clearTimeout(timer), done());
});

export function connect(): void {
  if (isMock) {
    mock = given.createMock!({ live: q.get("still") === null, farm: q.get("farm") !== null, stock: q.get("stock") !== null, yard: q.get("yard") !== null, persist: q.get("persist") !== null, hired: q.get("hired") !== null, noMemory: q.get("nomemory") !== null, safe: q.get("safe") !== null });
    (window as any).__mock = mock;
  }
  const wire = mock?.transport ?? httpTransport({ base: fleetBase.replace(/\/$/, ""), key: keyStore.get() });
  api = createApi({
    open: (role, o) => wire.open(role, o),
    call: async (f, as) => {
      const r = await wire.call(hand ? { ...f, hand } : f, as), opened = f.type === sessionOpen.name && r.ok ? (r.result as { callsign?: string }).callsign : undefined;
      if (opened) await inPicture(opened);
      return r;
    },
  });
}

/** Приглашение из адреса, у мока его нет: #invite=… или ?invite=… (так его несёт приложение с экрана «Домой»: iPhone открывает его с адреса из манифеста). */
export const inviteInHash = (): string => {
  if (isMock) return "";
  const found = /[#&]invite=([^&]+)/.exec(location.hash)?.[1] ?? /[?&]invite=([^&]+)/.exec(location.search)?.[1] ?? "";
  // приложение с экрана «Домой» каждый раз открывается с тем же адресом: уже принятое приглашение второй раз не предъявляется
  return found && decodeURIComponent(found) === kept.get(USED) ? "" : found;
};
const USED = "sb2.invite.used";
/** Приглашение из вставленного текста: само приглашение или ссылка с #invite=…; не оно — пусто. */
export function inviteFrom(text: string): string {
  const t = text.trim();
  const inLink = /[#&?]invite=([^&\s]+)/.exec(t)?.[1];
  const raw = inLink ? decodeURIComponent(inLink) : t;
  return /^[a-z0-9][a-z0-9_-]*:[a-z0-9]{6,32}:\S{16,}$/i.test(raw) ? raw : "";
}

export async function acceptInvite(invite: string): Promise<void> {
  const r = await api.call(redeem, { invite: decodeURIComponent(invite) });
  keyStore.set(r.key);
  kept.set(USED, decodeURIComponent(invite));
  const rest = new URLSearchParams(location.search);
  rest.delete("invite");
  history.replaceState(null, "", "/" + (rest.size ? "?" + rest : ""));
  connect();
}

export { sayError, sayWord };

/** Отказ действия — строкой наверху (FailedBar): что не вышло, у кого и почему. Она одна: стоит последний отказ, уходит по нажатию или с удачей того же действия (by): чужая удача его не стирает. */
export const useRefused = create<{ text: string; by?: string }>(() => ({ text: "" }));
export const sayRefused = (text: string, by?: string): void => useRefused.setState({ text, by });
/** То же действие вышло — его прежний отказ снят. */
export const unrefused = (by: string): void => { if (useRefused.getState().by === by) sayRefused(""); };

/** Действие — запрос вне кэша чтений: удача видна на самом экране, об отказе говорит строка; ответа тогда нет.
 *  Связи нет — об этом говорит полоса связи, одна на всё, а не каждый запрос. failed — сама ошибка: ответ строкой — свои слова вместо общих, true — говорить не о чем. */
type Failed = (e: unknown) => string | boolean | void;
export const act = <D extends Asked>(def: D, input: InputOf<D>, failed?: Failed): Promise<OutputOf<D> | undefined> =>
  told(def.name, input, () => api.call(def, input), failed);
/** Действие над живой сессией: тип ответа — по методу. */
export const actSession = <M extends SdkMethod>(to: string, method: M, args?: unknown): Promise<CallReply<M> | undefined> =>
  told(sessionCall.name, { to, method }, () => callSession(api, to, method, args));
async function told<T>(name: AskName, input: unknown, run: () => Promise<T>, failed?: Failed): Promise<T | undefined> {
  // у действия над сессией и у действия с тикетом дел много, а запрос один
  const { method, do: what } = input as { method?: string; do?: string }, by = `${name} ${method ?? what ?? ""}`;
  try {
    const r = await run();
    unrefused(by);
    return r;
  } catch (e) {
    const own = failed?.(e), offline = e instanceof CallError && e.word === "offline" && useFleet.getState().link !== "open";
    if (typeof own === "string") sayRefused(own, by);
    else if (!own && !offline) sayRefused(`Не получилось: ${askSays(name, input)} — ${sayError(e)}`, by);
    return undefined;
  }
}

/** Запросы, чей отказ человеку не нужен: отчёт о самой ошибке страницы, «прочитано» и счёт действий. Список один. */
const QUIET = new Set(["obs.report", "session.read", "use.add"]);
export function quietly<D extends RequestDef<any, any>>(def: D, input: InputOf<D>): void {
  if (!QUIET.has(def.name)) throw new Error(`${def.name}: молчать об отказе этого запроса нельзя — act или чтение с кэшем`);
  api.call(def, input).catch(() => {});
}
