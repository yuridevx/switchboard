// «Глаза» сессии: настоящая страница в браузере Cloudflare, ответ — картинка. Пропуска у браузера нет. Запросы страницы останавливаются здесь и идут входом служб с правами
// просящего — только чтения; вместо соединения с флотом страница получает его картину одним кадром. Второй отрисовки нет: что нарисовала страница, то и на снимке.
import type { ElementHandle, HTTPRequest, Page } from "@cloudflare/puppeteer";
import { boardGet, contract, fail, fleetList, type Frame, kindOf, newId, ok, type OutputOf, pageLook, parseFrame, READ_MS, Refusal, within } from "@sb/protocol";
import { type Ctx, handle, type Module } from "../../env.ts";
import { projectFor } from "../../project.ts";

/** Весь снимок: браузер поднялся, страница прочла своё, картинка снята. Чтение, на которое не отвечают, снимку не мешает: через READS_MS снимается то, что есть. */
const LOOK_MS = 60_000, READS_MS = 20_000;
/** Столько страница стоит после последнего движения: слова у выбранного на карте встают не сразу. */
const SETTLE_MS = 900;
/** Чего просящему не дают, а без ответа страница показала бы отказ: вид, настроенный человеком, его черновые комментарии и живая лента — она записала бы смотрящего в зрители. */
const BLANK: Record<string, unknown> = { "prefs.get": { values: {} }, "site.db": { rows: [] }, "session.watch": { seq: 0, pack: 0, events: [] } };

/** Ответ на запрос страницы: чтение — с правами просящего; остальное не уходит. */
async function replyTo(f: Frame, ctx: Ctx) {
  if (f.type in BLANK) return ok(f.id!, BLANK[f.type]);
  const def = contract.request(f.type);
  // служба машины помнит, кто дождался запуска; снимок в снимке не нужен. Доски сессия читает коротким списком, а страница рисует сами доски — полный ответ
  return def?.reads && def.target !== "keeper" && def.name !== pageLook.name ? ctx.ask({ ...f, ...(f.type === boardGet.name ? { full: true } : {}), trace: ctx.trace }) : fail(f.id!, "forbidden", "снимок только читает");
}

/** До первого скрипта страницы: пропуск-пустышка — по нему она знает флот — и соединение, которое отдаёт картину. Рамке в ней и чужой странице картины не дают. Строкой, а не функцией: в неё сборка вписывает своё. */
const before = (origin: string, fleet: string, roster: Frame) => `if (window === top && location.origin === ${JSON.stringify(origin)}) {
localStorage.setItem("sb2.key", ${JSON.stringify(`${fleet}:look0000:${"0".repeat(32)}`)});
localStorage.setItem("sb2.ui.pushBarHidden", "true");
window.WebSocket = class extends EventTarget {
  readyState = 0;
  constructor() { super(); setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event("open")); }); }
  send(d) { setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: d === "ping" ? "pong" : ${JSON.stringify(JSON.stringify(roster))} }))); }
  close() {}
};
}`;

/** Рамки с содержимым: у них есть имя (sb-map, sb-doc). Рисунок карточки — без имени и до прокрутки спит: вопроса к нему браузер ждал бы полминуты. */
const framesOf = async (page: Page) => (await Promise.all((await page.$$("iframe[name]")).map((e) => e.contentFrame()))).filter((f) => !!f);
/** Экраны страницы: рамка, которая листается по-своему, делает это сама (sb.turn), иначе листается самый большой прокручиваемый блок. Ответ — сколько их. */
async function turn(page: Page, n: number): Promise<number> {
  for (const frame of await framesOf(page)) {
    // лист, который молчит, снимается как стоит
    const own = Number(await within(frame.evaluate(`window.sb?.turn?.(${Math.floor(n)})`), READ_MS).catch(() => 0));
    if (own) return own;
  }
  return (await page.evaluate(turnTo(n))) as number;
}
const turnTo = (n: number) => `(() => {
  const box = [...document.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 40 && e.clientWidth > innerWidth / 2 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.clientHeight - a.clientHeight)[0];
  if (!box) return 1;
  box.scrollTop = ${Math.floor(n) - 1} * box.clientHeight; return Math.ceil(box.scrollHeight / box.clientHeight);
})()`;
/** То, что так написано или названо и нажимается: слова — те же, что видит человек, об устройстве страницы снимок не знает. Одинаковых несколько — последнее: шапка стоит раньше содержимого. */
const named = (word: string) => `[...document.querySelectorAll("*")].filter((e) => (e.getAttribute("aria-label") === ${JSON.stringify(word)} || (!e.children.length && e.textContent.trim() === ${JSON.stringify(word)})) && (e.closest("a, button, [role=button]") || getComputedStyle(e).cursor === "pointer") && e.getBoundingClientRect().width).at(-1)`;
/** Нажать мышью или пальцем. Содержимое бывает в рамке — в ней ищут раньше, чем вокруг. */
async function press(page: Page, word: string, finger?: boolean): Promise<void> {
  for (const frame of [...(await framesOf(page)), page.mainFrame()]) {
    const at = (await frame.evaluateHandle(named(word))).asElement() as ElementHandle | null;
    if (at) return finger ? at.tap() : at.click();
  }
  throw new Refusal("not_found", `на этой странице нажать «${word}» негде: называй слова, как они написаны`);
}

type Shot = { /** адрес пульта: дальше него браузер не уходит */ origin: string; url: string; /** страницы этого проекта — и только они */ own: RegExp; before: string; phone?: boolean; dark?: boolean; press?: string; screen: number; reply: (f: Frame) => Promise<unknown> };
export async function shoot(page: Page, s: Shot): Promise<OutputOf<typeof pageLook>> {
  let pressed = false;
  /** чтения страницы, на которые ещё не ответили */
  const waits = new Map<string, string>();
  const answer = async (r: HTTPRequest) => {
    const top = r.frame() === page.mainFrame(), home = (url?: string) => !!url && new URL(url).origin === s.origin;
    if (top && r.isNavigationRequest() && !home(r.url())) return r.abort();
    // после нажатия страница и её рамки ничего не отправляют мимо служб
    if (r.url() !== `${s.origin}/call`) return pressed && r.method() !== "GET" ? r.abort() : r.continue();
    // у рамки свой код: от имени просящего спрашивает только сама страница
    const f = top && home(r.frame()?.url()) ? parseFrame((await r.fetchPostData()) ?? "") : null;
    if (f?.id) waits.set(f.id, f.type);
    const body = f?.id ? await s.reply(f).finally(() => waits.delete(f.id!)) : fail("", "forbidden", "спрашивает только сама страница");
    await r.respond({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  };
  await page.setRequestInterception(true);
  page.on("request", (r) => void answer(r).catch(() => r.abort().catch(() => {})));
  const size = s.phone ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  await page.setViewport({ ...size, isMobile: !!s.phone, hasTouch: !!s.phone });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: s.dark ? "dark" : "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluateOnNewDocument(s.before);
  await page.goto(s.url, { waitUntil: "load", timeout: LOOK_MS });
  const quiet = () => page.waitForNetworkIdle({ timeout: READS_MS }).catch(() => {});
  await quiet();
  const screens = await turn(page, s.screen);
  if (s.press) { pressed = true; await press(page, s.press, s.phone); await quiet(); }
  await new Promise((go) => setTimeout(go, SETTLE_MS));
  // нажатие увело к другому проекту, в чужой разговор или на весь флот
  const { origin, hash } = new URL(page.url());
  if (origin !== s.origin || !s.own.test(hash)) throw new Refusal("forbidden", "нажатие увело со страниц твоего проекта");
  const unread = [...new Set(waits.values())];
  // Команда — самому браузеру: puppeteer снимает и за краем окна, а Chrome ради этого на миг сжимает рамки в точку, и лист теряет место, на котором стоял.
  // Телефон снимается вдвое крупнее. Плотностью экрана нельзя: рамку с другого адреса Chrome тогда рисует вполовину места
  const { data: base64 } = await (await page.createCDPSession()).send("Page.captureScreenshot", { format: "png", ...(s.phone && { clip: { x: 0, y: 0, ...size, scale: 2 } }) });
  return { files: [{ name: "page.png", base64 }], screens, ...(unread.length ? { unread } : {}) };
}

/** Адрес страницы проекта: документы живут под своим корнем, прочее — разделы мастерской. */
const pathOf = (project: string, path = "") => (/^docs(\/|$)/.test(path) ? `/docs/${project}${path.slice(4)}` : `/workshop/${project}${!path || path[0] === "?" ? path : `/${path}`}`);

export const look: Module = {
  name: "look",
  handlers: [
    handle(pageLook, async ({ project, path, screen = 1, ...view }, ctx) => {
      if (kindOf(ctx.who.addr) === "session" && project && project !== ctx.who.project) throw new Refusal("forbidden", "сессия смотрит страницу своего проекта");
      const { id } = await projectFor(ctx, project);
      if (!ctx.env.BROWSER) throw new Refusal("no_browser", "браузер есть только у флота в облаке");
      const seen = await ctx.ask({ type: fleetList.name, id: newId("r"), trace: ctx.trace, full: true });
      if (!seen.ok) throw new Refusal(seen.error!, seen.why);
      const { machines, sessions } = seen.result as OutputOf<typeof fleetList>, roster = { type: "roster", you: { addr: ctx.who.addr, person: ctx.who.person, admin: ctx.who.admin }, machines, sessions };
      const { launch } = await import("@cloudflare/puppeteer"), browser = launch(ctx.env.BROWSER);
      // не закрытый браузер стоит и считается ещё минуту
      const shot = browser.then(async (b) => shoot(await b.newPage(), { ...view, screen, origin: ctx.origin, url: `${ctx.origin}/#${pathOf(id, path)}`, own: new RegExp(`^#/(workshop|docs)/${id}([/?]|$)`), before: before(ctx.origin, ctx.fleet, roster), reply: (f) => replyTo(f, ctx) }));
      try {
        return await within(shot, LOOK_MS, "страница не открылась за минуту");
      } finally {
        ctx.after(within(browser.then((b) => b.close()), READ_MS, "браузер не закрылся"));
      }
    }),
  ],
};
