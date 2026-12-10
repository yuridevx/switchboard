// Уведомления этого устройства: состояние, подписка браузера ключом флота, сервис-воркер.
import { reachDevices, reachKey, reachSubscribe, type Api, type DeviceRow } from "@sb/protocol";

/** Состояние уведомлений на устройстве:
 *  install — iPhone вне экрана «Домой»: пуши там не работают, нужна установка; unsupported — браузер не умеет;
 *  denied — человек отказал браузеру; off — можно включить; on — подписка есть. */
export type PushState = "install" | "unsupported" | "denied" | "off" | "on";

type Env = { ua: string; standalone: boolean; hasSw: boolean; hasPush: boolean; permission: NotificationPermission | undefined; subscribed: boolean };

export const isIos = (ua: string) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua));

/** Чистое правило состояния. */
export function pushStateOf(e: Env): PushState {
  if (isIos(e.ua) && !e.standalone) return "install";
  if (!e.hasSw || !e.hasPush || e.permission === undefined) return "unsupported";
  if (e.permission === "denied") return "denied";
  return e.permission === "granted" && e.subscribed ? "on" : "off";
}

/** Страница открыта приложением с экрана «Домой», а не вкладкой. */
export const standalone = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return (await navigator.serviceWorker.getRegistration("/")) ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
  } catch {
    return null;
  }
}

export async function pushState(): Promise<PushState> {
  const reg = "serviceWorker" in navigator && "PushManager" in window ? await registration() : null;
  const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  return pushStateOf({
    ua: navigator.userAgent, standalone: standalone(), hasSw: "serviceWorker" in navigator && !!reg, hasPush: "PushManager" in window,
    permission: typeof Notification === "undefined" ? undefined : Notification.permission, subscribed: !!sub,
  });
}

/** Ключ сервера приложения из base64url — байтами, как его ждёт браузер. */
export function keyBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64url.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const b64url = (buf: ArrayBuffer | null) => (buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : "");

/** Поля подписки браузера для запроса reach.subscribe. */
export function subscriptionFields(sub: { endpoint: string; getKey(name: "p256dh" | "auth"): ArrayBuffer | null }): { endpoint: string; p256dh: string; auth: string } {
  return { endpoint: sub.endpoint, p256dh: b64url(sub.getKey("p256dh")), auth: b64url(sub.getKey("auth")) };
}

/** Имя устройства для списка: что за браузер и где. */
export function deviceLabel(ua: string): string {
  const where = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "устройство";
  const what = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "браузер";
  return `${where}, ${what}`;
}

/** Подписка сделана этим ключом флота. Браузер, который ключ подписки не называет, — считается сделанной им. */
const madeBy = (sub: PushSubscription, key: string): boolean => {
  const made = sub.options?.applicationServerKey;
  return !made || b64url(made) === b64url(keyBytes(key).buffer as ArrayBuffer);
};

const subscribe = (pm: PushManager, key: string) => pm.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) as BufferSource });

/** Подписка браузера ключом флота. Подписка, сделанная другим ключом, снимается и делается заново: ключ флота сменился,
 *  и служба пушей прежнюю подписку с новой подписью не примет. */
export async function subscriptionFor(pm: PushManager, key: string): Promise<PushSubscription> {
  const sub = await pm.getSubscription();
  if (sub && madeBy(sub, key)) return sub;
  await sub?.unsubscribe();
  return subscribe(pm, key);
}

/** Записать устройство у службы. */
const record = (api: Api, sub: PushSubscription) => api.call(reachSubscribe, { kind: "webpush", ...subscriptionFields(sub), label: deviceLabel(navigator.userAgent) });

/** Подписки пушей этого устройства: записаны его пропуском. */
export const myPushDevices = (devices: DeviceRow[], kid: string) => devices.filter((d) => d.kind === "webpush" && !!kid && d.kid === kid);

/** Включить уведомления: разрешение браузера → подписка ключом флота → запись устройства у службы. Ответ — новое состояние. */
export async function enablePush(api: Api): Promise<PushState> {
  const reg = await registration();
  if (!reg || !("PushManager" in window) || typeof Notification === "undefined") return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const { key } = await api.call(reachKey, {});
  await record(api, await subscriptionFor(reg.pushManager, key));
  return "on";
}

/** Устройство сверяет свою запись у службы — при открытии страницы и каждом её переподключении. kid — номер пропуска страницы.
 *  Запись на месте, с адресом нынешней подписки, и подписка сделана ключом флота — службе ничего не пишется. Адрес в записи другой —
 *  браузер сменил адрес подписки сам: нынешняя подписка записывается как есть. Подписка есть, а записи нет — служба убрала её сама
 *  (служба пушей назвала подписку снятой, пропуск отозван), а браузер об этом не узнал: прежней подписке верить нельзя — она снимается,
 *  делается новая и записывается этим пропуском. Ключ флота сменился — так же. Запись есть, а подписки нет — прошлая переподписка
 *  сняла старую и не сделала новую: делается снова. Нет ни записи, ни подписки — устройство выключено. */
export async function renewPush(api: Api, kid: string): Promise<void> {
  const state = await pushState();
  if (state !== "on" && !(state === "off" && Notification.permission === "granted")) return;
  const pm = (await registration())?.pushManager;
  if (!pm) return;
  const sub = await pm.getSubscription();
  const [{ key }, { devices }] = await Promise.all([api.call(reachKey, {}), api.call(reachDevices, {})]);
  const mine = myPushDevices(devices, kid);
  if (!sub && !mine.length) return;
  if (sub && mine.length && madeBy(sub, key)) {
    if (!mine.some((d) => d.endpoint === sub.endpoint)) await record(api, sub);
    return;
  }
  await sub?.unsubscribe();
  await record(api, await subscribe(pm, key));
}

/** Снять подписку браузера (запись устройства убирает экран настроек запросом reach.remove). Браузер не снял — отказ словом. */
export async function disablePush(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub && !(await sub.unsubscribe())) throw new Error("браузер не снял подписку");
}

/** Сервис-воркер просит открыть сессию из уведомления: страница переходит без перезагрузки. */
export function onOpenFromPush(go: (hashPath: string) => void): () => void {
  if (!("serviceWorker" in navigator)) return () => {};
  const on = (e: MessageEvent) => e.data?.type === "open" && typeof e.data.hash === "string" && go(e.data.hash);
  navigator.serviceWorker.addEventListener("message", on);
  return () => navigator.serviceWorker.removeEventListener("message", on);
}
