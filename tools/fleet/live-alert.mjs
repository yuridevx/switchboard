// Живая проверка уведомлений — шов с настоящей службой пушей: node tools/fleet/live-alert.mjs <флот> <устройство с пропуском админа>
// Настоящий Chrome подписывается на уведомления выложенной страницы у службы пушей браузера. Дальше — две половины пути пуша, каждая до
// границы нашей системы:
//   — служба пушей приняла наш зашифрованный пуш этой подписке (ответ reach.send и живая подписка в списке устройств);
//   — сервис-воркер страницы показывает пуш уведомлением: пуш отдаёт ему сам браузер (ServiceWorker.deliverPushMessage).
// Путь между ними — доставка от службы пушей до браузера на раннере — чужая сеть, и входом проверки он не бывает: 1 дек. 2026 служба приняла
// пуши (sent 4), а уведомление за 210 с на раннер не дошло. Что сбой части зовёт админа, закреплено тестом служб (сбой части — одно оповещение).
// Подписка и приглашение в конце убираются.
import { check } from "./harness.mjs";

await check(async (t) => {
  let page, device = "";

  await t.step("браузер подписан на уведомления флота", async () => {
    // подписка на уведомления живёт только в окне настоящего Chrome со своим профилем
    page = await t.page({ width: 1280, height: 800, profile: true, permissions: ["notifications"] });
    // подписка браузера ключом флота — запросами договора, без кода страницы: проверяется служба, а не кнопка
    const sub = await page.evaluate(async () => {
      const key = localStorage.getItem("sb2.key");
      const ask = async (type, fields = {}) => {
        const r = await (await fetch("/call", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify({ type, id: "r" + Math.random().toString(36).slice(2), ...fields }) })).json();
        if (!r.ok) throw new Error(`${type}: ${r.error} ${r.why ?? ""}`);
        return r.result;
      };
      const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
      const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const reg = (await navigator.serviceWorker.getRegistration("/")) ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
      await navigator.serviceWorker.ready;
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u((await ask("reach.key")).key) });
      return ask("reach.subscribe", { kind: "webpush", endpoint: s.endpoint, p256dh: b64u(s.getKey("p256dh")), auth: b64u(s.getKey("auth")), label: "живая проверка уведомлений" });
    });
    device = sub.id;
    t.defer(`устройство уведомлений ${device}`, (go) => go("reach.remove", { device }));
    return device;
  });

  const text = "живая проверка уведомлений " + t.tag;
  await t.step("служба пушей приняла пуш этой подписке", async () => {
    const me = await t.must("whoami", {});
    // force: человек проверки на связи страницей, без force служба его не зовёт
    const r = await t.must("reach.send", { to: me.person, title: "Проверка уведомлений", text, kind: "alert", force: true });
    if (!(r.sent >= 1)) throw new Error(`служба пушей не приняла ни одного пуша: принято ${r.sent}`);
    // подписку, которую служба пушей не знает (404, 410), служба флота убирает: своя осталась — её пуш принят или отказ был не «подписки нет»
    const mine = (await t.must("reach.devices", {})).devices.some((d) => d.id === device);
    if (!mine) throw new Error(`служба пушей не знает подписку ${device}: устройство убрано`);
    return `принято пушей: ${r.sent}`;
  });

  await t.step("сервис-воркер показывает пуш уведомлением", async () => {
    // пуш сервис-воркеру отдаёт браузер — тем же входом, каким его отдаёт служба пушей; тело — как у службы флота
    const cdp = await page.context().newCDPSession(page);
    const regs = [];
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => regs.push(...e.registrations));
    await cdp.send("ServiceWorker.enable");
    const origin = new URL(t.base).origin;
    const reg = await t.wait("регистрация сервис-воркера страницы", () => regs.find((r) => r.scopeURL.startsWith(origin) && !r.isDeleted), () => `регистраций ${regs.length}`);
    await cdp.send("ServiceWorker.deliverPushMessage", { origin, registrationId: reg.registrationId, data: JSON.stringify({ title: "Проверка уведомлений", text, kind: "alert", subject: "probe/" + t.tag }) });
    let shown = [];
    return t.wait("уведомление с меткой проверки", async () => {
      shown = await page.evaluate(async () => (await (await navigator.serviceWorker.getRegistration("/")).getNotifications()).map((n) => n.title + " — " + n.body));
      return shown.find((n) => n.includes(t.tag));
    }, () => `уведомлений с меткой нет (всего ${shown.length})`);
  });
});
