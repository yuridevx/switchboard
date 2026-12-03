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
  let page, device = "", fields;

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
      const fields = { kind: "webpush", endpoint: s.endpoint, p256dh: b64u(s.getKey("p256dh")), auth: b64u(s.getKey("auth")), label: "живая проверка уведомлений" };
      return { id: (await ask("reach.subscribe", fields)).id, fields };
    });
    device = sub.id;
    fields = sub.fields;
    t.defer(`устройство уведомлений ${device}`, (go) => go("reach.remove", { device }));
    return device;
  });

  const text = "живая проверка уведомлений " + t.tag;
  await t.step("служба пушей приняла пуш этой подписке", async () => {
    const me = await t.must("whoami", {});
    // force: человек проверки на связи страницей, без force служба его не зовёт
    // служба пушей браузера узнаёт новую подписку не сразу: в первые секунды она отвечает «подписки нет» (410), потом ту же подписку принимает
    // (опыт 3 дек.: 2 подписки из 9, принята через 10 с). Подписку с таким отказом служба флота убирает — проверка записывает её снова
    // и ждёт сигнал «пуш этой подписке принят»; не дождалась за бюджет — шаг красный
    let sends = 0, r;
    await t.wait("служба пушей приняла пуш этой подписке", async () => {
      if (sends) await t.must("reach.subscribe", fields);
      sends++;
      r = await t.must("reach.send", { to: me.person, title: "Проверка уведомлений", text, kind: "alert", force: true });
      // своя подписка осталась — её пуш принят или отказ был не «подписки нет»
      return (await t.must("reach.devices", {})).devices.some((d) => d.id === device);
    }, () => `пушей послано: ${sends}, служба пушей подписку ${device} ещё не знает`);
    if (!(r.sent >= 1)) throw new Error(`служба пушей не приняла ни одного пуша: принято ${r.sent}`);
    return `принято пушей: ${r.sent} · посылок: ${sends}`;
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
