// Панель сайта флота. Сервер добавляет этот скрипт в каждую страницу сайта и ставит перед ним window.sbSite — настройки сайта.
// Всегда: sb.db(sql, ...params) — запрос к базе своего сайта. Если включено: комментарии к элементам страницы (клавиша C),
// «просмотрено» у блоков (клавиша A) и отправка всех комментариев одним тикетом. Комментарии и метки — строки той же базы.
// Документы проекта: страница — сам документ для человека, и правит он его комментарием. В рамке пульта (её имя — sb-doc) комментарии
// пишутся так же — у самого элемента; пульт сразу отправляет их сессии, которую выбрал человек. Своей панели у страницы в рамке нет:
// комментарий включает клавиша C или долгое нажатие пальцем на элемент — на самой странице или в пульте, который её передаёт
// ({sb: "c"}); меток «просмотрено» у страницы документа нет — они только у сайтов. Что комментарий пишут или кончили, страница говорит
// пульту ({sb: "write"}), а написав — его номер ({sb: "note", id}): отправляет его тот пульт, где он написан; что отправлены — узнаёт от
// него ({sb: "fresh"}). Элемент с data-to="at/место" или "page/имя" ведёт вглубь: нажатие
// просит пульт открыть это место или документ ({sb: "to"}); ссылку на другую страницу того же сайта в рамке тоже открывает пульт
// ({sb: "to", href}). Высоту страницы ({sb: "size"}) и место открытого пузыря ({sb: "see"}) пульт узнаёт от неё: страница стоит в полный
// рост, а листается его колонка.
// Пояснение узла или стрелки — атрибут data-tip: мышь открывает его наведением, нажатие оставляет стоять; так на документе и на сайте, и
// своего скрипта пояснений страница не несёт. Элемент и поясняет, и ведёт — в пузыре «Открыть», второе нажатие по нему открывает.
// Рамка карты (sb-map) показывает один лист — рисунок svg[data-sheet] страницы записи: его ставит sheet.js, а слова, переход и комментарии здесь.
// Страница, которая сама перерисовала свои элементы, зовёт sb.fresh() — панель расставляет метки заново.
// У сайта бывает много страниц: комментарии и метки «просмотрено» помнят свою страницу — путь файла на сайте.
// Миниатюра — та же страница с ?thumb=1 в адресе (?thumb=scheme — от неё остаётся один главный рисунок, первый; с n=2 — второй): кнопок нет; у страницы в миниатюре на <html> стоит класс sb-thumb,
// у страницы в рамке — sb-framed: по ним страница прячет второстепенное и свой заголовок.
(() => {
  const SB = window.sbSite ?? { name: "", comments: false, marks: false };
  const post = async (path, body) => {
    const r = await fetch(path, { method: "POST", body: JSON.stringify(body) });
    const j = await r.json();
    if (j.error) throw new Error(j.why ?? j.error);
    return j;
  };
  /** Запрос SQL к базе сайта; ответ — строки. */
  const db = async (sql, ...params) => (await post("/_sb/db", { sql, params })).rows;
  window.sb = { db, site: SB };
  const framed = parent !== window, MAP = framed && window.name === "sb-map";
  /** Страница — документ проекта: сайт его записей либо рамка пульта. */
  const DOC = MAP || window.name === "sb-doc" || SB.name.startsWith("docs-");
  /** Эта страница на сайте: путь файла. У карты — страница, с которой взят лист. */
  let PAGE = (() => { const p = decodeURIComponent(location.pathname.slice(1)); return p === "" || p.endsWith("/") ? p + "index.html" : p; })();
  const asked = new URLSearchParams(location.search), thumb = asked.get("thumb"), SCHEME = thumb === "scheme";
  if (thumb) SB.thumb = true;
  if (SB.thumb) document.documentElement.classList.add("sb-thumb");
  // один главный рисунок страницы — её общая схема: остальное со страницы уходит, высоту узнаёт тот, кто её показал
  if (SCHEME) {
    const PIC = "svg:not([data-narrow]), [data-pic]", main = [...document.querySelectorAll(PIC)].filter((x) => !x.parentElement.closest(PIC))[(asked.get("n") ?? 1) - 1], wide = main?.viewBox?.baseVal.width;
    document.body.replaceChildren(...(main ? [main] : []));
    if (wide) Object.assign(main.style, { maxWidth: `${Math.round(wide * 1.12)}px`, margin: "0 auto" }); // в широкой колонке растягивать его незачем: стоит посередине
  }

  // от страницы, с которой карта открылась, остаётся один адрес: лист придёт со своей
  if (MAP) {
    document.body.replaceChildren();
    for (const x of document.head.querySelectorAll("style, link[rel=stylesheet]")) x.remove();
    document.documentElement.className = "sb-map";
  }

  const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
  const style = el("style");
  style.textContent = `
:root { --sb-bg: light-dark(#fff, #1d2320); --sb-fg: light-dark(#1c211f, #e8ece9); --sb-line: light-dark(#d9d8d0, #343c38); --sb-soft: light-dark(#eceae3, #252c28); --sb-muted: light-dark(#66706b, #98a39d); --sb-go: light-dark(#1f7a63, #5fc3a6); }
.sb-framed ::-webkit-scrollbar { width: 11px; height: 11px; }
.sb-framed ::-webkit-scrollbar-track, .sb-framed ::-webkit-scrollbar-corner { background: transparent; }
.sb-framed ::-webkit-scrollbar-thumb { background-color: color-mix(in srgb, var(--sb-muted) 30%, transparent); border: 3px solid transparent; border-radius: 999px; background-clip: content-box; min-height: 36px; }
.sb-framed ::-webkit-scrollbar-thumb:hover { background-color: color-mix(in srgb, var(--sb-muted) 58%, transparent); }
@media (pointer: coarse) { .sb-hosted body { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; } .sb-hosted #sb-kit textarea { -webkit-user-select: text; user-select: text; } }
[data-block].sb-new { background-image: radial-gradient(circle at calc(100% - 9px) 9px, var(--sb-fg) 3.5px, transparent 4.5px); background-repeat: no-repeat; }
[data-block] [data-chg], [data-block][data-chg]:not(.sb-new) { background-color: transparent !important; }
body.sb-c, body.sb-c * { cursor: crosshair !important; }
.sb-hot { outline: 2px solid var(--sb-fg) !important; outline-offset: 2px; }
#sb-kit { position: absolute; top: 0; left: 0; width: 0; height: 0; z-index: 2147483000; font: 14px/1.4 Onest, system-ui, sans-serif; color: var(--sb-fg); }
/* у карты тему называет пульт, у остальных страниц панель идёт за системой, даже если сама страница о тёмной не знает */
:root:not(.sb-map) #sb-kit { color-scheme: light dark; }
#sb-kit button { font: inherit; cursor: pointer; }
.sb-pin { position: absolute; width: 28px; height: 28px; transform: translate(-8px, calc(-100% + 8px)); border-radius: 50% 50% 50% 3px; border: 2px solid var(--sb-bg); background: var(--sb-fg); color: var(--sb-bg); font-weight: 600; font-size: 13px; padding: 0; box-shadow: 0 1px 4px rgb(0 0 0 / .3); }
.sb-pin.sb-sent { background: var(--sb-muted); color: var(--sb-bg); }
.sb-pop { position: absolute; width: min(300px, calc(100vw - 16px)); box-sizing: border-box; background: var(--sb-bg); border: 1px solid var(--sb-line); border-radius: 12px; padding: 10px; display: flex; flex-direction: column; gap: 6px; box-shadow: 0 6px 24px rgb(0 0 0 / .25); }
.sb-pop { max-height: calc(100vh - 16px); overflow-y: auto; }
.sb-pop > * { flex: none; }
.sb-pop p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.sb-pop.sb-tip { width: max-content; max-width: min(340px, calc(100vw - 16px)); max-height: none; overflow: visible; background: var(--sb-fg); color: var(--sb-bg); border: 0; padding: 8px 12px; font-size: 13.5px; }
.sb-tip::after { content: ""; position: absolute; left: var(--sb-ax, 50%); margin-left: -6px; border: 6px solid transparent; }
.sb-tip.sb-up::after { top: 100%; border-top-color: var(--sb-fg); }
.sb-tip.sb-down::after { bottom: 100%; border-bottom-color: var(--sb-fg); }
[data-tip] { cursor: pointer; }
.sb-pop.sb-hint { pointer-events: none; }
.sb-pop .sb-dim { color: var(--sb-muted); font-size: 12.5px; }
.sb-pop textarea { width: 100%; box-sizing: border-box; min-height: 64px; font: inherit; color: var(--sb-fg); background: var(--sb-bg); border: 1.5px solid var(--sb-go); border-radius: 9px; padding: 8px 10px; resize: vertical; }
.sb-pop button { align-self: flex-start; color: var(--sb-fg); background: var(--sb-soft); border: none; border-radius: 8px; padding: 5px 10px; }
.sb-pop.sb-tip button { color: inherit; background: color-mix(in srgb, var(--sb-bg) 18%, transparent); font-weight: 600; }
.sb-pop button.sb-yes { background: var(--sb-fg); color: var(--sb-bg); font-weight: 600; padding: 5px 16px; }
.sb-bar { position: fixed; right: max(12px, env(safe-area-inset-right, 0px)); bottom: calc(12px + env(safe-area-inset-bottom, 0px)); display: flex; gap: 6px; align-items: center; background: var(--sb-bg); border: 1px solid var(--sb-line); border-radius: 12px; padding: 6px; box-shadow: 0 4px 16px rgb(0 0 0 / .2); max-width: calc(100vw - 24px); flex-wrap: wrap; }
.sb-bar button { color: var(--sb-fg); background: var(--sb-soft); border: 1.5px solid transparent; border-radius: 9px; padding: 6px 10px; }
.sb-bar button.sb-on { border-color: var(--sb-go); color: var(--sb-go); }
.sb-bar button.sb-go { background: var(--sb-go); color: var(--sb-bg); }
.sb-bar .sb-dim { color: var(--sb-muted); font: 12px ui-monospace, monospace; padding: 0 4px; }
.sb-bar .sb-err { color: #cf3a34; font-size: 12.5px; max-width: 260px; }
[data-to] { cursor: pointer; }
[data-to]:hover:not(svg *) { outline: 2px solid var(--sb-fg); outline-offset: 2px; }
:root:not(.sb-map) svg [data-to]:hover > :is(rect, circle) { stroke: var(--sb-fg) !important; stroke-width: 2.4; }
[data-live]:not([data-set]) { display: none !important; }
@media (max-width: 819px) { :root:not(.sb-map) svg[data-sheet]:has(+ svg[data-narrow]) { display: none !important; } }
@media (min-width: 820px) { :root:not(.sb-map) svg[data-narrow] { display: none !important; } }
`;
  document.head.append(style);

  // блок — элемент с data-block и своим id; на странице без таких блок один — вся страница
  const marked = [...document.querySelectorAll("[data-block][id]")];
  let blocks = marked.length ? marked : [document.body];
  /** Лист карты: рисунок, блок, в котором он лежит на странице записи, и имя. */
  let sheet = null;
  const idOf = (b) => (b === document.body ? "" : b.id);
  /** Блок, к которому ляжет комментарий: у документа место вне блоков — тоже место, у сайта — нет. */
  const homeOf = (t) => MAP ? sheet?.block : t.closest("[data-block][id]") ?? (marked.length && !DOC ? null : document.body);
  const blockOf = (id) => blocks.find((b) => idOf(b) === id);
  const kit = el("div"); kit.id = "sb-kit";
  const inKit = (t) => !!t.closest("#sb-kit");
  /** Правки блока: элементы с data-chg. Блок просмотрен, пока в нём нет правки, которой человек ещё не видел. */
  const chgOf = (b) => [...(b.matches("[data-chg]") ? [b] : []), ...b.querySelectorAll("[data-chg]")].filter((e) => !inKit(e)).map((e) => e.dataset.chg);
  // якорь комментария — элемент: его id либо путь от блока по номерам детей. Внутри рисунка это ближайшее, что рисовавший назвал сам
  const pick = (t) => {
    const svg = t.closest("svg"), own = svg && t.closest("[data-to], [data-tip], [id]");
    if (!svg) return sheet?.svg ?? t;
    return own && own !== svg && svg.contains(own) ? own : t.closest("g") ?? svg;
  };
  const pathOf = (b, e) => { if (e === b) return ""; if (e.id) return "#" + e.id; const p = []; for (let x = e; x && x !== b; x = x.parentElement) p.unshift([...x.parentElement.children].indexOf(x)); return p.join("/"); };
  /** Стоит ли элемент на экране: блок листа страница записи может прятать, а широкий и узкий лист сменяют друг друга. */
  const shown = (e) => e.checkVisibility?.() ?? true;
  const find = (b, path) => { if (!path) return b; if (path[0] === "#") { const all = [...document.querySelectorAll("[id]")].filter((x) => x.id === path.slice(1)); return all.find(shown) ?? all[0] ?? b; } let x = b; for (const i of path.split("/")) x = x?.children[+i]; return x ?? b; };
  // имя элемента — его текст: у группы рисунка подписи идут через пробел; у блока с заголовком это заголовок, у блока-рисунка — подпись рисунка
  const nameOf = (e) => {
    const svg = (e.namespaceURI ?? "").endsWith("/svg");
    // живое число — не имя: через час оно другое
    const words = (x) => { if (x.closest("[data-live]")) return ""; const c = x.cloneNode(true); for (const v of c.querySelectorAll("[data-live]")) v.remove(); return c.textContent.trim(); };
    const own = svg ? e.dataset?.name || (!e.matches("svg") && e.getAttribute("aria-label")) || [...(e.matches("text") ? [e] : e.querySelectorAll("text"))].map(words).filter(Boolean).join(" ") || e.dataset?.tip || words(e)
      : e.querySelector(":scope > h1, :scope > h2, :scope > h3")?.textContent ?? (e.matches("[data-block]") ? e.querySelector("svg[aria-label]")?.getAttribute("aria-label") : null) ?? e.innerText ?? e.textContent;
    return (own ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || e.tagName.toLowerCase();
  };

  let seen = new Map(), notes = [], over = null, mode = null, hot = null, error = "";
  const tell = (m) => { if (framed) parent.postMessage(m, "*"); };
  const viewed = (b) => seen.has(idOf(b)) && chgOf(b).every((c) => seen.get(idOf(b)).includes(c));
  const pop = el("div", "sb-pop"), bar = el("div", "sb-bar"), pins = el("div");
  const bC = el("button", "", "💬"), bA = el("button", "", "✓"), bGo = el("button", "sb-go"), commit = el("span", "sb-dim"), err = el("span", "sb-err");
  bC.type = bA.type = bGo.type = "button";
  bC.title = "Комментарий к элементу — клавиша C"; bA.title = "Просмотрено — клавиша A";
  if (SB.commit) commit.textContent = SB.dirty ? "не в коммите" : SB.commit;
  bar.append(...(SB.comments ? [bC] : []), ...(SB.marks ? [bA] : []), ...(SB.commit ? [commit] : []), ...(SB.comments ? [bGo] : []), err);
  // в рамке пульта своей панели у страницы нет: комментарий включает клавиша C, накопленное отправляет пульт;
  // полосы прокрутки страницы в рамке — как у пульта: тонкие, в цвет темы
  // рамка пульта «Документы» называет себя сама: в чужой рамке страница остаётся при своей панели
  const hosted = MAP || (framed && window.name === "sb-doc");
  if (hosted) document.documentElement.classList.add("sb-hosted");
  if (framed) document.documentElement.classList.add("sb-framed");
  // миниатюра показывает саму страницу: ни панели, ни меток комментариев
  kit.append(...(SB.thumb ? [] : [pins]), ...(SB.thumb || hosted || !(SB.comments || SB.marks) ? [] : [bar]));

  const light = (e) => { hot?.classList.remove("sb-hot"); hot = e; hot?.classList.add("sb-hot"); };
  // место для комментария выбирают — пульт показывает это у своей кнопки ({sb: "mode", on})
  const setMode = (m) => { mode = m; document.body.classList.toggle("sb-c", m === "c"); if (!m) light(null); if (hosted) tell({ sb: "mode", on: m === "c" }); draw(); };
  /** Человек пишет комментарий: пузырь с полем открыт. Пульт узнаёт об этом ({sb: "write", on}) и держит эту версию страницы: новая стёрла бы набранное. */
  const writing = () => pop.isConnected && !!pop.querySelector("textarea");
  /** saving — слова ещё пишутся в базу: рамка нужна живой, и что писать кончили, скажет тот, кто их пишет. */
  const closePop = (saving = false) => { const was = writing(); pop.remove(); tipOf = null; light(null); if (pinned) pin(null); if (was && !saving) tell({ sb: "write", on: false }); };
  /** Место элемента на странице: метка — у его правого верхнего угла. */
  const spot = (e) => { const r = e.getBoundingClientRect(); return { x: r.right + scrollX, top: r.top + scrollY, bottom: r.bottom + scrollY }; };
  /** Пузырь встаёт у элемента и целиком остаётся в окне: под элементом; не помещается — над ним; не помещается и там — у нижнего
   *  края окна. По ширине — под правым краем элемента, но не за краями окна. Элемент, ушедший за край окна или своей области
   *  прокрутки, сначала подтягивается на вид; у элемента больше окна пузырь стоит у его видимой части. */
  const place = (e, tip = false) => {
    const hint = tip && !pinned;
    stands = () => place(e, tip);
    pop.classList.toggle("sb-tip", tip); pop.classList.toggle("sb-hint", hint);
    if (!pop.isConnected) kit.append(pop);
    light(tip ? null : e);
    // наведение страницу не двигает; лист карты не прокручивается
    if (!hint && !MAP) e.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const r = e.getBoundingClientRect(), vw = document.documentElement.clientWidth || innerWidth, vh = innerHeight, w = pop.offsetWidth, h = pop.offsetHeight;
    const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, vh), left = Math.min(Math.max(r.left, 0), vw), right = Math.min(Math.max(r.right, 0), vw);
    const under = bottom + 8 + h <= vh - 8, above = top - 8 - h >= 8;
    // пояснение узла — над ним: глаза остаются на узле; нет места сверху — под ним. Остальное — под элементом, потом над ним
    const up = tip ? above || !under : !under && above;
    const y = up && above ? top - 8 - h : !up && under ? bottom + 8 : Math.max(8, vh - h - 8);
    // пояснение стоит по середине узла, хвостик показывает на него; остальное — под правым краем элемента
    // узел во всю высоту окна — пояснение сбоку от него, пока там есть место: слов узла оно не закрывает
    const side = !tip || above || under ? null : right + 8 + w <= vw - 8 ? right + 8 : left - 8 - w >= 8 ? left - 8 - w : null;
    const mid = tip ? (left + right) / 2 : right, x = side ?? Math.max(8, Math.min(mid - w / 2, vw - w - 8));
    pop.style.left = x + scrollX + "px";
    pop.classList.toggle("sb-up", tip && side === null && up); pop.classList.toggle("sb-down", tip && side === null && !up);
    if (tip) pop.style.setProperty("--sb-ax", Math.max(12, Math.min(mid - x, w - 12)) + "px");
    pop.style.top = y + scrollY + "px";
    if (hosted && !hint) tell({ sb: "see", top: y + scrollY, bottom: y + scrollY + h });
  };
  /** Пояснение узла или стрелки (data-tip) — тем же пузырём, над узлом: tipOf — чьё, pinned — его оставили стоять нажатием; stands — поставить
   *  открытый пузырь заново. */
  let tipOf = null, pinned = false, stands = null, onPin = () => {};
  /** Выбран элемент листа — или снят: экран пишет его имя, sheet.js обводит рисунок. */
  const pin = (e) => { pinned = !!e; if (MAP) { onPin(e); tell({ sb: "on", text: e ? nameOf(e) : "" }); } };
  /** Ссылка вглубь у узла: он сам или то, внутри чего он стоит. led — по какой ушли последней: из неё вырастает лист карты. */
  const linkOf = (e) => (framed ? e.closest("[data-to]") : null);
  /** Адрес обычной ссылки, внутри которой нажали, если она уводит с этой страницы. У ссылки рисунка href — не строка, поэтому берётся атрибут; относительный адрес листа — от его страницы. */
  const awayOf = (t) => {
    const a = t.closest("a"), raw = a?.getAttribute("href") ?? a?.getAttribute("xlink:href"), here = MAP ? new URL("/" + PAGE, location.href) : location, base = MAP ? here.href : document.baseURI;
    if (raw == null || !URL.canParse(raw, base)) return null;
    const to = new URL(raw, base);
    return /^https?:$/.test(to.protocol) && (to.origin !== here.origin || to.pathname !== here.pathname || to.search !== here.search) ? to : null;
  };
  let led = null, more = () => [];
  const lead = (e) => { closePop(); led = e; tell({ sb: "to", to: e.dataset.to }); };
  const openTip = (e, stay) => {
    closePop();
    const to = stay && linkOf(e), go = el("button", "", "Открыть"); go.type = "button"; go.onclick = () => lead(to);
    pop.replaceChildren(...[e.dataset.tip, ...more(e)].map((x) => el("p", "", x)), ...(to ? [go] : []));
    tipOf = e;
    if (stay) pin(e);
    place(e, true);
  };
  /** Узел с пояснением под нажатием; ссылка вглубь внутри узла — нажатие ведёт по ней. */
  const tipAt = (t) => {
    const e = t.closest("[data-tip]");
    if (!e?.dataset.tip) return null;
    const to = t.closest("[data-to], a[href]");
    return to && to !== e && e.contains(to) ? null : e;
  };
  const fail = (e) => { error = e.message; draw(); };
  /** Комментарий к элементу — строка базы сайта; пульт узнаёт о ней и отправляет сессии. */
  const note = async (b, e, quote, t) => {
    // у документа комментарий называет и секцию — ближайший заголовок над местом: сессия узнаёт, о какой сказано, и когда человек говорил у
    // строки внутри неё; у места на листе карты вместо секции — имя листа: заголовок перед ним на странице сказан не о нём
    const name = nameOf(e), leaf = e.closest("svg[data-sheet]"), near = DOC && !leaf && !e.matches("h1, h2") && !e.querySelector("h1, h2") ? [...document.querySelectorAll("h1, h2")].filter((h) => h.compareDocumentPosition(e) & 4 /* место — после заголовка */).at(-1) : null, head = leaf ? sheet?.title ?? (leaf.dataset.name || nameOf(document.querySelector("h1") ?? leaf)) : near && nameOf(near);
    const rows = await db("INSERT INTO sb_comments (block, el, label, quote, text, at, page) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id", idOf(b), pathOf(b, e), head && head !== name ? `${head} · ${name}`.slice(0, 120) : name, quote || null, t, Date.now(), PAGE).catch(fail);
    if (rows?.[0]) tell({ sb: "note", id: rows[0].id });
    await load();
  };
  const ask = (b, e, quote) => {
    const text = el("textarea"); text.setAttribute("aria-label", "Комментарий");
    const keep = async () => {
      const t = text.value.trim();
      closePop(true);
      if (t) await note(b, e, quote, t);
      if (!writing()) tell({ sb: "write", on: false });
    };
    text.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closePop(); if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); void keep(); } });
    // поле без кнопки отправляли наугад, а под пальцем клавиши Enter может и не быть
    const go = el("button", "sb-yes sb-send", "Отправить"); go.type = "button"; go.onclick = () => void keep();
    pop.replaceChildren(...(quote ? [el("div", "sb-dim", "«" + quote + "»")] : []), text, go);
    place(e); text.focus();
    tell({ sb: "write", on: true });
  };
  /** Виден ли элемент в своей области прокрутки: у прокрученного за её край метка не рисуется. */
  const stSeen = (e, at) => {
    for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) {
      const o = getComputedStyle(x);
      if (!/auto|scroll|hidden/.test(o.overflowX + o.overflowY)) continue;
      const r = x.getBoundingClientRect();
      if (at.x - scrollX < r.left || at.x - scrollX > r.right || at.y - scrollY < r.top || at.y - scrollY > r.bottom) return false;
    }
    return true;
  };
  const open = (n, at) => {
    closePop();
    const kids = [...(n.quote ? [el("div", "sb-dim", "«" + n.quote + "»")] : []), el("p", "", n.text)];
    if (n.reply) kids.push(el("p", "sb-dim", "↳ " + n.reply));
    if (n.ticket) kids.push(el("div", "sb-dim", n.ticket.includes("@") ? "Ушло: " + n.ticket.split("@")[0] : n.ticket));
    else { const b = el("button", "", "Удалить"); b.type = "button"; b.onclick = async () => { closePop(); await db("DELETE FROM sb_comments WHERE id = ? AND ticket IS NULL", n.id).catch(fail); await load(); }; kids.push(b); }
    pop.replaceChildren(...kids);
    place(at);
  };
  /** Где стоит метка комментария: элемента на экране нет — нигде. У карты — только на её листе; комментарий ко всему блоку — на листе целиком. */
  const seatOf = (n) => {
    const b = blockOf(n.block), e = b || !MAP ? find(b ?? document.body, n.el) : null;
    if (MAP) return !e ? null : e === b ? sheet.svg : sheet.svg.contains(e) ? e : null;
    return shown(e) ? e : null;
  };

  const draw = () => {
    // панель встаёт на страницу, когда ей есть что держать: комментарии, метки или пояснения узлов
    if (!kit.isConnected && (SB.comments || SB.marks || document.querySelector("[data-tip]"))) document.body.append(kit);
    if (SB.marks) for (const b of marked) b.classList.toggle("sb-new", !viewed(b));
    // метка комментария — у правого верхнего угла элемента и целиком на странице: не правее её края и не выше её верха; метки
    // одного элемента стоят рядом, а не друг на друге; метка элемента, прокрученного за край своей области, не рисуется
    const stack = new Map(), vw = document.documentElement.clientWidth || 600;
    pins.replaceChildren(...notes.flatMap((n, i) => {
      const e = seatOf(n);
      if (!e) return [];
      const at = spot(e), key = n.block + "|" + n.el, nth = stack.get(key) ?? 0;
      stack.set(key, nth + 1);
      const x = Math.max(10, Math.min(at.x, vw + scrollX - 22) - nth * 24), y = Math.max(at.top, 22);
      if (!stSeen(e, { x: x - 4, y: Math.max(at.top, 0) + 2 })) return [];
      const p = el("button", "sb-pin" + (n.ticket ? " sb-sent" : ""), String(i + 1)); p.type = "button";
      p.style.left = x + "px"; p.style.top = y + "px";
      p.onclick = () => open(n, e);
      return [p];
    }));
    const drafts = notes.filter((n) => !n.ticket).length;
    bGo.hidden = !drafts; bGo.textContent = "Отправить · " + drafts;
    bC.classList.toggle("sb-on", mode === "c");
    bA.classList.toggle("sb-on", mode === "a" || (!marked.length && viewed(document.body)));
    err.textContent = error;
  };
  const load = async () => {
    if (MAP && !sheet) return;
    const page = PAGE;
    try {
      if (SB.marks) seen = new Map((await db("SELECT block, seen FROM sb_marks WHERE page = ?", PAGE)).map((r) => [r.block, JSON.parse(r.seen)]));
      if (SB.comments) { const rows = await db("SELECT id, block, el, label, quote, text, ticket, reply FROM sb_comments WHERE page = ? ORDER BY id", page); if (page === PAGE) notes = rows; }
    } catch (e) { error = e.message; }
    if (page !== PAGE) return; // пока база отвечала, карта ушла на другой лист: его метки читает он сам
    draw();
  };
  // в рамке пульта страница стоит в полный рост: прокрутка одна, у пульта. Высоту он узнаёт отсюда, и о перемене — тоже
  if (((hosted && !MAP) || SCHEME) && typeof ResizeObserver !== "undefined") {
    // высота «во всё окно» в такой рамке растёт за самой рамкой без конца: здесь окна нет
    document.body.style.minHeight = "0";
    const size = () => { const s = getComputedStyle(document.body); tell({ sb: "size", h: Math.ceil(document.body.offsetHeight + parseFloat(s.marginTop || 0) + parseFloat(s.marginBottom || 0)) }); };
    new ResizeObserver(size).observe(document.body);
  }
  const mark = async (b) => {
    if (!SB.marks) return;
    await (viewed(b) ? db("DELETE FROM sb_marks WHERE block = ? AND page = ?", idOf(b), PAGE) : db("INSERT INTO sb_marks (block, seen, page) VALUES (?, ?, ?) ON CONFLICT (page, block) DO UPDATE SET seen = excluded.seen", idOf(b), JSON.stringify(chgOf(b)), PAGE)).catch(fail);
    await load();
  };
  const send = async () => {
    error = ""; closePop();
    // ответа ждать секунды: второе нажатие отправило бы сессии те же комментарии ещё раз
    bGo.disabled = true;
    await post("/_sb/submit", {}).catch(fail);
    bGo.disabled = false;
    await load();
  };

  for (const b of blocks) b.addEventListener("mouseenter", () => (over = b));
  if (!marked.length) over = document.body;
  // в режиме комментария элемент под курсором обведён
  document.addEventListener("mouseover", (e) => {
    const t = e.target;
    if (!(t instanceof Element) || inKit(t)) return;
    if (mode === "c") light(pick(t));
  });
  // мышь наводит пояснение и уводит его; оставленное нажатием и другой пузырь наведение не трогает. Палец наведения не знает
  const hint = (e, t) => {
    if (e.pointerType !== "mouse" || e.buttons || mode || pinned || (pop.isConnected && !tipOf)) return;
    const tip = t instanceof Element && !inKit(t) ? tipAt(t) : null;
    if (tip === tipOf) return;
    closePop();
    if (tip) openTip(tip, false);
  };
  document.addEventListener("pointerover", (e) => hint(e, e.target));
  document.documentElement.addEventListener("pointerleave", (e) => hint(e, null));
  // нажатие в режиме выбирает элемент и до страницы не доходит; режим «просмотрено» с панели — для телефона
  document.addEventListener("click", (e) => {
    const t = e.target;
    if (!(t instanceof Element) || inKit(t)) return;
    if (!mode) {
      // в рамке пульта ссылка рамку не меняет и пульт не уводит: чужой сайт — новой вкладкой, страницу этого сайта открывает пульт
      const inward = linkOf(t), away = hosted && !inward ? awayOf(t) : null;
      if (inward) e.preventDefault();
      if (away) {
        e.preventDefault(); e.stopPropagation(); closePop();
        return away.origin === location.origin ? tell({ sb: "to", href: away.href }) : void window.open(away.href, "_blank", "noopener");
      }
      // пояснение узла — панели: своему скрипту страницы нажатие не достаётся, двух плашек не будет
      const tip = tipAt(t);
      if (tip) {
        e.stopPropagation();
        if (tip !== tipOf || !pinned) return openTip(tip, true);
        const to = linkOf(tip);
        return to ? lead(to) : closePop();
      }
      // ссылка вглубь: место или страница, которые стоят за элементом
      if (inward) { e.stopPropagation(); return lead(inward); }
      return closePop();
    }
    const b = homeOf(t);
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const m = mode; setMode(null);
    if (m === "a") void mark(b); else ask(b, pick(t), "");
  }, true);
  // Долгое нажатие пальцем на элемент — комментарий к нему: то же, что клавиша C и нажатие. Только у страницы в рамке пульта:
  // у сайта, открытого самим, долгое нажатие остаётся телефону (выделение текста), а комментарий включает кнопка панели.
  // Своего события долгого нажатия
  // у браузера телефона нет — его мерит панель: палец стоит на месте HOLD мс. Пузырь открывается под пальцем, а курсор в поле
  // встаёт, когда палец отпущен: телефон открывает клавиатуру только по жесту человека.
  const HOLD = 500;
  // Место выбирают кнопкой экрана — палец его и называет: своё нажатие (click) телефон шлёт не всякому элементу.
  let press = 0, held = false, from = null, aim = null;
  const drop = () => { clearTimeout(press); press = 0; };
  document.addEventListener("touchstart", (e) => {
    drop(); held = false; from = aim = null;
    const t = e.target, p = e.touches[0];
    if (e.touches.length !== 1 || !(t instanceof Element) || inKit(t)) return;
    from = { x: p.screenX, y: p.screenY };
    if (!SB.comments || !hosted) return;
    if (mode) return void (aim = t);
    const b = homeOf(t);
    if (!b) return;
    press = setTimeout(() => { press = 0; held = true; ask(b, pick(t), ""); }, HOLD);
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    const p = e.touches[0];
    if ((press || aim) && from && p && Math.hypot(p.screenX - from.x, p.screenY - from.y) > 10) (drop(), aim = null);
  }, { passive: true });
  document.addEventListener("touchcancel", drop);
  document.addEventListener("touchend", (e) => {
    drop();
    const at = aim, b = at && mode === "c" && homeOf(at);
    aim = null;
    if (b) { setMode(null); held = true; ask(b, pick(at), ""); }
    if (!held) return;
    held = false;
    e.preventDefault();
    pop.querySelector("textarea")?.focus();
  }, { passive: false });
  // своё меню долгого нажатия телефон поверх пузыря не открывает
  document.addEventListener("contextmenu", (e) => { if (press || held) e.preventDefault(); });
  bC.onclick = () => setMode(mode === "c" ? null : "c");
  bA.onclick = () => (marked.length ? setMode(mode === "a" ? null : "a") : void mark(document.body));
  bGo.onclick = () => void send();
  document.addEventListener("keydown", (e) => {
    const t = e.target;
    if (e.ctrlKey || e.metaKey || e.altKey || (t instanceof Element && t.matches("input, textarea, select, [contenteditable]"))) return;
    if (e.key === "Escape") { setMode(null); return closePop(); }
    // клавиша узнаётся по месту на клавиатуре (code), а не по букве: раскладка любая
    if (e.code === "KeyA" && SB.marks && over) void mark(over);
    else if (e.code === "KeyC" && SB.comments) {
      e.preventDefault();
      // выделен текст — комментарий сразу к его элементу; иначе режим: следующее нажатие выбирает элемент
      const sel = getSelection(), quote = String(sel ?? "").trim().slice(0, 200);
      const node = quote && sel.rangeCount ? sel.getRangeAt(0).commonAncestorContainer : null;
      const at = node && (node.nodeType === 1 ? node : node.parentElement);
      const b = at && !inKit(at) ? homeOf(at) : null;
      if (b) ask(b, pick(at), quote); else setMode(mode === "c" ? null : "c");
    }
  });
  let frame = 0;
  document.addEventListener("scroll", (e) => {
    if (!notes.length || e.target === document || (e.target instanceof Element && inKit(e.target)) || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }, true);
  addEventListener("resize", draw);
  // пульт говорит странице, что комментарии отправлены, и передаёт ей клавишу C
  addEventListener("message", (e) => {
    const m = e.data;
    if (!framed || e.source !== parent || !m || typeof m.sb !== "string") return;
    if (m.sb === "fresh") void load();
    // клавиша C нажата в пульте: режим комментария на странице; Esc — выйти из него
    else if (m.sb === "c") { closePop(); setMode(m.on === false || mode === "c" ? null : "c"); }
  });
  addEventListener("load", draw);
  window.sb.fresh = () => load();
  if (!SB.thumb) void load(); // миниатюра меток не показывает: спрашивать о них незачем
  if (MAP) {
    window.sb.map = {
      el, tell, lead, nameOf, writing, closePop, led: () => led,
      /** Что дописать к словам элемента. */
      onTip: (f) => (more = f),
      /** Кого обвести, когда элемент выбран; null — снят. */
      onPin: (f) => (onPin = f),
      /** Лист встал: комментарии теперь — его страницы. */
      put: (page, next) => { PAGE = page; sheet = next; blocks = [next.block]; notes = []; draw(); void load(); },
      /** Поле остановилось: метки и открытый пузырь встают у своих элементов заново. */
      again: () => { if (pop.isConnected) stands(); draw(); },
    };
    const s = el("script"); s.src = "/_sb/sheet.js"; document.head.append(s);
  }
})();
