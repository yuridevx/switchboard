// Провод страницы: мок флота или настоящий адрес. Код экранов один и тот же.
import { type Api, CallError, type CallReply, callSession, createApi, type Frame, httpTransport, type InputOf, machineOf, type OutputOf, READ_MS, redeem, type RequestDef, type SdkMethod, sessionCall, sessionOpen } from "@sb/protocol";
import { notifications } from "@mantine/notifications";
import { given } from "./given.ts";
import { type Asked, type AskName, askSays } from "./lib/asks.ts";
import { kvSet } from "./lib/kv.ts";
import { kept } from "./lib/local.ts";
import { sayWord } from "./lib/words.ts";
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
  set: (k: string) => { kept.set(KEY, k); void mirror(k); },
  clear: () => { kept.set(KEY, null); void mirror(null); },
};

/** Копия пропуска и адреса флота для сервис-воркера: он отвечает на вопрос сессии прямо из уведомления. Метка человека — от прежнего пропуска: новый начинает без неё. */
export const mirror = (k: string | null) => Promise.all([kvSet("key", k), kvSet("base", k && !isMock ? fleetBase.replace(/\/$/, "") : null), kvSet("hand", null)]);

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
    mock = given.createMock!({ live: q.get("still") === null, farm: q.get("farm") !== null, stock: q.get("stock") !== null, persist: q.get("persist") !== null, hired: q.get("hired") !== null, noMemory: q.get("nomemory") !== null });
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

/** Слова отказов — человеку: словарь один, в lib/words.ts. */
export { sayWord };
/** До флота запрос не дошёл или ответ потерялся: отказал не вход, а связь этой страницы — ответа частей в нём нет. */
const cutOff = (e: unknown): boolean => e instanceof CallError && e.word === "offline" && !e.spans;
export const sayError = (e: unknown): string => (cutOff(e) ? "Нет связи с флотом" : e instanceof CallError ? `${sayWord(e.word)}${e.why ? `: ${e.why}` : ""}` : e instanceof Error ? e.message : String(e));

/** Действие — запрос вне кэша чтений: отказ — красным тостом: что не вышло, у кого и почему; ответа тогда нет.
 *  Связи нет — об этом говорит полоса связи, одна на всё, а не каждый запрос. failed — сама ошибка: тем, кому важно, отказ это
 *  или молчание; ответ true — о ней уже сказано, тоста нет. */
export const act = <D extends Asked>(def: D, input: InputOf<D>, done?: string, failed?: (e: unknown) => boolean | void): Promise<OutputOf<D> | undefined> =>
  told(def.name, input, () => api.call(def, input), done, failed);
/** Действие над живой сессией: тип ответа — по методу. */
export const actSession = <M extends SdkMethod>(to: string, method: M, args?: unknown, done?: string): Promise<CallReply<M> | undefined> =>
  told(sessionCall.name, { to, method }, () => callSession(api, to, method, args), done);
async function told<T>(name: AskName, input: unknown, run: () => Promise<T>, done?: string, failed?: (e: unknown) => boolean | void): Promise<T | undefined> {
  try {
    const r = await run();
    if (done) notifications.show({ message: done, color: "teal" });
    return r;
  } catch (e) {
    if (failed?.(e)) return undefined;
    const offline = e instanceof CallError && e.word === "offline" && useFleet.getState().link !== "open";
    if (!offline) notifications.show({ title: `Не получилось: ${askSays(name, input)}`, message: sayError(e), color: "red", autoClose: 7000 });
    return undefined;
  }
}

/** Запросы, чей отказ человеку не нужен: отчёт о самой ошибке страницы, отписка от ленты при уходе с экрана и счёт действий. Список один. */
const QUIET = new Set(["obs.report", "session.unwatch", "use.add"]);
export function quietly<D extends RequestDef<any, any>>(def: D, input: InputOf<D>): void {
  if (!QUIET.has(def.name)) throw new Error(`${def.name}: молчать об отказе этого запроса нельзя — act или чтение с кэшем`);
  api.call(def, input).catch(() => {});
}
