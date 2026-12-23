// Сервис-воркер Switchboard: показывает пуши флота и отвечает на вопрос сессии прямо из уведомления.
// Статику не кэширует: страница всегда свежая. Пропуск и адрес флота берёт из IndexedDB (их кладёт туда страница).
const DB = "sb2", STORE = "kv";

function kv(key) {
  return new Promise((res) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onerror = () => res(null);
    r.onsuccess = () => {
      const g = r.result.transaction(STORE).objectStore(STORE).get(key);
      g.onsuccess = () => (r.result.close(), res(g.result ?? null));
      g.onerror = () => (r.result.close(), res(null));
    };
  });
}


self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

/** Тег уведомления: то же событие заменяет себя, другое встаёт рядом. У сессии — она и вид; у оповещения без сессии — вид и его предмет. */
const tagOf = (n) => (n.callsign ? n.callsign + ":" + (n.kind ?? "") : (n.kind ?? "fleet") + (n.subject ? ":" + n.subject : ""));

/** Пуш флота: { title, text, callsign?, kind?, subject?, path?, ask?, options? }; path — адрес страницы, о которой оно. У вопроса — до двух вариантов кнопками. */
self.addEventListener("push", (e) => {
  let n = { title: "Switchboard", text: "" };
  try {
    n = { ...n, ...e.data.json() };
  } catch {
    if (e.data) n.text = e.data.text();
  }
  const actions = n.ask && Array.isArray(n.options) ? n.options.slice(0, 2).map((title, i) => ({ action: "answer:" + i, title: String(title).slice(0, 40) })) : [];
  e.waitUntil(
    self.registration.showNotification(n.title, {
      body: n.text, tag: tagOf(n), renotify: true, data: n, actions,
      icon: "/icon-192.png", badge: "/icon-192.png", requireInteraction: n.kind === "ask",
    }),
  );
});

function route(n) {
  // нажатие ведёт туда, о чём уведомление: на названную страницу либо прямо в сессию — вопрос с кнопками ответа стоит внизу её разговора
  return n.path ? "/#" + n.path : n.callsign ? "/#/work/" + n.callsign : n.kind === "alert" ? "/#/observe" : "/#/work";
}

async function show(n) {
  const url = route(n);
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const open = all.find((c) => new URL(c.url).origin === self.location.origin);
  if (open) {
    await open.focus();
    // страница сама переходит к сессии: адрес после # меняется без перезагрузки
    open.postMessage({ type: "open", hash: url.slice(2) });
    return;
  }
  await self.clients.openWindow(url);
}

/** Предел ожидания флота на ответ из уведомления. */
const ANSWER_MS = 15000;

/** Ответ на вопрос сессии — запрос answer договора флота: { to, ask, answer, via }; hand — метка человека, её кладёт страница рядом с пропуском. */
async function answer(n, label) {
  const [key, base, hand] = await Promise.all([kv("key"), kv("base"), kv("hand")]);
  if (!key || !base) throw new Error("нет пропуска на этом устройстве");
  const id = "sw" + Date.now().toString(36);
  const res = await fetch(base + "/call", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({ type: "answer", id, trace: "t" + id, to: n.callsign, ask: n.ask, answer: label, via: "push", ...(hand && { hand }) }),
    signal: AbortSignal.timeout(ANSWER_MS),
  }).catch((err) => {
    throw err.name === "TimeoutError" ? new Error("флот не ответил за " + ANSWER_MS / 1000 + " с") : err;
  });
  const r = await res.json();
  if (!r.ok) throw new Error(r.why || r.error || "отказ");
}

self.addEventListener("notificationclick", (e) => {
  const n = e.notification.data ?? {};
  e.notification.close();
  const m = /^answer:(\d+)$/.exec(e.action ?? "");
  if (!m || !n.ask || !n.callsign) return void e.waitUntil(show(n));
  const label = n.options?.[Number(m[1])];
  e.waitUntil(
    answer(n, label).then(
      () => self.registration.showNotification(n.callsign + ": отвечено «" + label + "»", { tag: n.callsign + ":answered", icon: "/icon-192.png", data: { callsign: n.callsign } }),
      (err) => self.registration.showNotification("Ответ не ушёл: " + err.message, { body: "Откройте сессию и ответьте там.", tag: n.callsign + ":ask", icon: "/icon-192.png", data: n }),
    ),
  );
});
