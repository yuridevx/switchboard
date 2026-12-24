// «Глаза» сессии: настоящая страница в браузере Cloudflare, ответ — картинка. Пропуска у браузера нет. Запросы страницы останавливаются здесь и идут входом служб с правами
// просящего — только чтения; вместо соединения с флотом страница получает его картину одним кадром. Второй отрисовки нет: что нарисовала страница, то и на снимке.
import type { CDPSession, ElementHandle, Page } from "@cloudflare/puppeteer";
import { canReach, contract, fail, type Frame, machineOf, ok, pageLook, parseFrame, Refusal, within } from "@sb/protocol";
import { type Ctx, handle, type Module } from "../../env.ts";
import { projectFor, sessionsOf } from "../../project.ts";

/** Весь снимок: браузер поднялся, страница прочла своё, картинка снята. */
const LOOK_MS = 60_000;
/** Столько страница стоит после последнего движения: слова у выбранного на карте встают не сразу. */
const SETTLE_MS = 900;
/** Чтения, которых сессии не дают, а без ответа страница показала бы отказ: свой вид у человека и его черновые комментарии. */
const BLANK: Record<string, unknown> = { "prefs.get": { values: {} }, "site.db": { rows: [] } };

/** Ответ на запрос страницы: чтение — с правами просящего; остальное не уходит. */
async function replyTo(f: Frame, ctx: Ctx) {
  if (f.type in BLANK) return ok(f.id!, BLANK[f.type]);
  return contract.request(f.type)?.reads ? ctx.ask(f) : fail(f.id!, "forbidden", "снимок только читает");
}
const base64 = (text: string) => { let s = ""; for (const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return btoa(s); };

/** До первого скрипта страницы: пропуск-пустышка — по нему она знает флот — и соединение, которое отдаёт картину. Строкой, а не функцией: в неё сборка вписывает своё. */
const before = (fleet: string, roster: Frame) => `localStorage.setItem("sb2.key", ${JSON.stringify(`${fleet}:look0000:${"0".repeat(32)}`)});
localStorage.setItem("sb2.ui.pushBarHidden", "true");
window.WebSocket = class extends EventTarget {
  readyState = 0;
  constructor() { super(); setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event("open")); }); }
  send(d) { setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: d === "ping" ? "pong" : ${JSON.stringify(JSON.stringify(roster))} }))); }
  close() {}
};`;

/** Экраны страницы: листается самый большой прокручиваемый блок. Ответ — сколько их. */
const turnTo = (n: number) => `(() => {
  const box = [...document.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 40 && e.clientWidth > innerWidth / 2 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.clientHeight - a.clientHeight)[0];
  if (!box) return 1;
  box.scrollTop = ${Math.floor(n) - 1} * box.clientHeight; return Math.ceil(box.scrollHeight / box.clientHeight);
})()`;
/** То, что так написано или названо и нажимается: слова — те же, что видит человек, об устройстве страницы снимок не знает. Одинаковых несколько — последнее: шапка стоит раньше содержимого. */
const named = (word: string) => `[...document.querySelectorAll("*")].filter((e) => (e.getAttribute("aria-label") === ${JSON.stringify(word)} || (!e.children.length && e.textContent.trim() === ${JSON.stringify(word)})) && (e.closest("a, button, [role=button]") || getComputedStyle(e).cursor === "pointer") && e.getBoundingClientRect().width).at(-1)`;
/** Нажать мышью или пальцем. Содержимое бывает в рамке — в ней ищут раньше, чем вокруг. */
async function press(page: Page, word: string, finger?: boolean): Promise<void> {
  for (const frame of page.frames().reverse()) {
    const at = (await frame.evaluateHandle(named(word))).asElement() as ElementHandle | null;
    if (at) return finger ? at.tap() : at.click();
  }
  throw new Refusal("not_found", `на этой странице нажать «${word}» негде: называй слова, как они написаны`);
}

type Shot = { url: string; api: string; before: string; phone?: boolean; dark?: boolean; press?: string; screen: number; reply: (f: Frame) => Promise<unknown> };
export async function shoot(page: Page, s: Shot): Promise<{ png: Uint8Array; screens: number }> {
  const cdp: CDPSession = await page.createCDPSession();
  cdp.on("Fetch.requestPaused", (e) => void (async () => {
    const f = parseFrame(new TextDecoder().decode(Uint8Array.from(atob(e.request.postDataEntries?.[0]?.bytes ?? ""), (c) => c.charCodeAt(0)))), body = f?.id ? await s.reply(f) : fail("", "bad_frame", "не кадр");
    await cdp.send("Fetch.fulfillRequest", { requestId: e.requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: base64(JSON.stringify(body)) });
  })().catch(() => cdp.send("Fetch.failRequest", { requestId: e.requestId, errorReason: "Failed" }).catch(() => {})));
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: s.api }] });
  await page.setViewport(s.phone ? { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { width: 1280, height: 800 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: s.dark ? "dark" : "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluateOnNewDocument(s.before);
  await page.goto(s.url, { waitUntil: "networkidle0", timeout: LOOK_MS });
  const screens = (await page.evaluate(turnTo(s.screen))) as number;
  if (s.press) await press(page, s.press, s.phone);
  await new Promise((go) => setTimeout(go, SETTLE_MS));
  return { png: await page.screenshot({ type: "png" }), screens };
}

/** Адрес страницы проекта: документы живут под своим корнем, прочее — разделы мастерской. */
const pathOf = (project: string, path = "") => (/^docs(\/|$)/.test(path) ? `/docs/${project}${path.slice(4)}` : `/workshop/${project}${!path || path[0] === "?" ? path : `/${path}`}`);

export const look: Module = {
  name: "look",
  handlers: [
    handle(pageLook, async ({ project, path, screen = 1, ...view }, ctx) => {
      if (ctx.who.project && project && project !== ctx.who.project) throw new Refusal("forbidden", "сессия смотрит страницу своего проекта");
      const { id } = await projectFor(ctx, project);
      if (!ctx.env.BROWSER) throw new Refusal("no_browser", "браузер есть только у флота в облаке");
      const near = (m: string | null | undefined) => !!m && canReach(ctx.who, m), [machines, sessions] = await Promise.all([ctx.platform.machines(ctx.fleet), sessionsOf(ctx, ctx.fleet)]);
      const roster = { type: "roster", you: { addr: ctx.who.addr, person: ctx.who.person, admin: ctx.who.admin }, machines: machines.filter((m) => near(m.name)), sessions: sessions.filter((s) => near(machineOf(s.callsign))) };
      const { launch } = await import("@cloudflare/puppeteer"), browser = await launch(ctx.env.BROWSER);
      try {
        const { png, screens } = await within(shoot(await browser.newPage(), { ...view, screen, url: `${ctx.origin}/#${pathOf(id, path)}`, api: `${ctx.origin}/call`, before: before(ctx.fleet, roster), reply: (f) => replyTo(f, ctx) }), LOOK_MS, "страница не открылась за минуту");
        return { files: [{ name: "page.png", base64: Buffer.from(png).toString("base64") }], screens };
      } finally {
        // не закрытый браузер стоит и считается ещё минуту
        ctx.after(browser.close());
      }
    }),
  ],
};
