// Сервис-воркер Switchboard: показывает пуши флота, нажатие открывает то, о чём уведомление.
// Статику не кэширует: страница всегда свежая.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
// временно (pmx6r0757-w1144): прежняя сборка держала здесь копию пропуска, и выход из флота её больше не сотрёт
self.addEventListener("activate", () => void indexedDB.deleteDatabase("sb2"));

/** Тег уведомления: то же событие заменяет себя, другое встаёт рядом. У сессии — она и вид; у оповещения без сессии — вид и его предмет. */
const tagOf = (n) => (n.callsign ? n.callsign + ":" + (n.kind ?? "") : (n.kind ?? "fleet") + (n.subject ? ":" + n.subject : ""));

/** Пуш флота: { title, text, callsign?, kind?, subject?, path? }; path — адрес страницы, о которой оно. */
self.addEventListener("push", (e) => {
  let n = { title: "Switchboard", text: "" };
  try {
    n = { ...n, ...e.data.json() };
  } catch {
    if (e.data) n.text = e.data.text();
  }
  e.waitUntil(
    self.registration.showNotification(n.title, {
      body: n.text, tag: tagOf(n), renotify: true, data: n,
      icon: "/icon-192.png", badge: "/icon-192.png", requireInteraction: n.kind === "ask",
    }),
  );
});

function route(n) {
  // нажатие ведёт туда, о чём уведомление: на названную страницу либо прямо в сессию — вопрос стоит внизу её разговора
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

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(show(e.notification.data ?? {}));
});
