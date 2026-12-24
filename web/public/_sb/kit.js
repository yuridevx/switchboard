// Панель сайта флота. Сервер добавляет этот скрипт в каждую страницу сайта и ставит перед ним window.sbSite — настройки сайта.
// Всегда: sb.db(sql, ...params) — запрос к базе своего сайта. Если включено: комментарии к элементам страницы (клавиша C),
// «просмотрено» у блоков (клавиша A) и отправка всех комментариев одним тикетом. Комментарии и метки — строки той же базы.
// Документы проекта: страница — сам документ для человека. Элемент с data-part="имя" стоит за частью документа: закреплённой
// (её меняет только слово человека) или предложенной — правкой агента, которая ждёт слова. Если такие элементы на странице
// есть, панель берёт данные о них из самой страницы (script#sb-parts: его несёт страница записи из git) — всё, что нужно пузырю:
// имя и текст части, её состояние, что видит проверка, имя документа части и документ самой страницы. Панель ставит на элемент выноску
// с номером: у ждущей слова — основным цветом текста, у закреплённой — зелёным, у нарушенной — красным; полосы и заливки
// у секции нет — на её фоне стоит рисунок. Нажатие на элемент или
// выноску открывает у него пузырь. В рамке пульта (её имя — sb-doc) там же слово человека: «Да» — закрепить, у закреплённой —
// «Снять». Слово применяет пульт сразу ({sb: "word"}). Панель говорит пульту, что выноски расставлены ({sb: "ready"}), а от него
// узнаёт, какую часть показать ({sb: "sel"}) и что закреплённое изменилось ({sb: "fresh"}). Элемент с data-to="at/место" или "page/имя" ведёт вглубь:
// нажатие просит пульт открыть это место или документ ({sb: "to"}). Комментарии в рамке пульта пишутся так же — у самого
// элемента; пульт сразу отправляет их сессии, которую выбрал человек. Своей панели у страницы в рамке нет: комментарий
// включает клавиша C или долгое нажатие пальцем на элемент — на самой странице или в пульте, который её передаёт ({sb: "c"});
// меток «просмотрено» у страницы документа нет — они только у сайтов; о каждой перемене в комментариях страница говорит пульту ({sb: "notes"}). Ссылку на другую страницу того же
// сайта в рамке тоже открывает пульт ({sb: "to", href}).
// Пояснение узла или стрелки — атрибут data-tip: нажатие открывает его пузырём над узлом; так на документе, в карточке одной
// секции и на сайте, и своего скрипта пояснений страница не несёт.
// Страница, которая сама перерисовала свои элементы, зовёт sb.fresh() — панель перечитывает части.
// У сайта бывает много страниц: комментарии и метки «просмотрено» помнят свою страницу — путь файла на сайте.
// Миниатюра — та же страница с ?thumb=1 в адресе: выноски есть, кнопок нет; у страницы в миниатюре на <html> стоит класс sb-thumb,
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
  /** Эта страница на сайте: путь файла. */
  const PAGE = (() => { const p = decodeURIComponent(location.pathname.slice(1)); return p === "" || p.endsWith("/") ? p + "index.html" : p; })();
  if (new URLSearchParams(location.search).get("thumb") === "1") SB.thumb = true;
  if (SB.thumb) document.documentElement.classList.add("sb-thumb");
  // Одна секция: страница с part=имя в адресе показывает только эту часть — карточкой разбора в пульте. Всё, что не на пути
  // к её элементу, спрятано; выносок и пузыря нет — слово человек говорит кнопками пульта; высоту карточки страница говорит
  // пульту ({sb: "size"}).
  // Имён может быть несколько (part=а&part=б): карточка документа показывает его секции, что ждут слова, в порядке страницы.
  const ONLYS = new URLSearchParams(location.search).getAll("part");
  const ONLY = ONLYS.length > 0;
  if (ONLY) document.documentElement.classList.add("sb-only");

  const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
  const style = el("style");
  style.textContent = `
:root { --sb-bg: #fff; --sb-fg: #1c211f; --sb-line: #d9d8d0; --sb-soft: #eceae3; --sb-muted: #66706b; --sb-go: #1f7a63; --sb-bad: #cf3a34; --sb-work: #2f6fde; }
@media (prefers-color-scheme: dark) { :root { --sb-bg: #1d2320; --sb-fg: #e8ece9; --sb-line: #343c38; --sb-soft: #252c28; --sb-muted: #98a39d; --sb-go: #5fc3a6; --sb-bad: #ef8a80; --sb-work: #7aa7ff; } }
.sb-framed ::-webkit-scrollbar { width: 11px; height: 11px; }
.sb-framed ::-webkit-scrollbar-track, .sb-framed ::-webkit-scrollbar-corner { background: transparent; }
.sb-framed ::-webkit-scrollbar-thumb { background-color: color-mix(in srgb, var(--sb-muted) 30%, transparent); border: 3px solid transparent; border-radius: 999px; background-clip: content-box; min-height: 36px; }
.sb-framed ::-webkit-scrollbar-thumb:hover { background-color: color-mix(in srgb, var(--sb-muted) 58%, transparent); }
.sb-only body { visibility: hidden; min-height: 0 !important; height: auto !important; margin: 0 !important; padding: 12px !important; }
.sb-only.sb-at body { visibility: visible; }
.sb-only .sb-off { display: none !important; }
@media (pointer: coarse) { .sb-hosted body { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; } .sb-hosted #sb-kit textarea { -webkit-user-select: text; user-select: text; } }
.sb-card, .sb-card body { touch-action: pan-y; overscroll-behavior-x: none; }
.sb-only .sb-path { border: 0 !important; background: none !important; box-shadow: none !important; padding: 0 !important; margin: 0 !important; }
[data-block].sb-new { background-image: radial-gradient(circle at calc(100% - 9px) 9px, var(--sb-fg) 3.5px, transparent 4.5px); background-repeat: no-repeat; }
[data-block] [data-chg], [data-block][data-chg]:not(.sb-new) { background-color: transparent !important; }
body.sb-c, body.sb-c * { cursor: crosshair !important; }
.sb-hot { outline: 2px solid var(--sb-fg) !important; outline-offset: 2px; }
#sb-kit { position: absolute; top: 0; left: 0; width: 0; height: 0; z-index: 2147483000; font: 14px/1.4 system-ui, sans-serif; color: var(--sb-fg); }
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
.sb-pop .sb-dim { color: var(--sb-muted); font-size: 12.5px; }
.sb-pop textarea { width: 100%; box-sizing: border-box; min-height: 64px; font: inherit; color: var(--sb-fg); background: var(--sb-bg); border: 1.5px solid var(--sb-go); border-radius: 9px; padding: 8px 10px; resize: vertical; }
.sb-pop button { align-self: flex-start; color: var(--sb-fg); background: var(--sb-soft); border: none; border-radius: 8px; padding: 5px 10px; }
.sb-pop .sb-b { font-weight: 600; font-size: 14.5px; line-height: 1.34; }
.sb-pop .sb-state b { color: var(--sb-st, var(--sb-fg)); font-weight: 600; }
.sb-pop .sb-acts { display: flex; gap: 6px; align-items: center; margin-top: 2px; }
.sb-pop .sb-acts b { font-weight: 600; margin-right: 4px; }
.sb-pop button.sb-yes { background: var(--sb-fg); color: var(--sb-bg); font-weight: 600; padding: 5px 16px; }
.sb-pop button.sb-link { background: none; padding: 0; color: var(--sb-muted); font-size: 12.5px; text-decoration: underline; text-underline-offset: 3px; }
.sb-pop button.sb-link:hover { color: var(--sb-fg); }
.sb-pop .sb-links { display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: baseline; font-size: 12.5px; color: var(--sb-muted); }
.sb-bar { position: fixed; right: max(12px, env(safe-area-inset-right, 0px)); bottom: calc(12px + env(safe-area-inset-bottom, 0px)); display: flex; gap: 6px; align-items: center; background: var(--sb-bg); border: 1px solid var(--sb-line); border-radius: 12px; padding: 6px; box-shadow: 0 4px 16px rgb(0 0 0 / .2); max-width: calc(100vw - 24px); flex-wrap: wrap; }
.sb-bar button { color: var(--sb-fg); background: var(--sb-soft); border: 1.5px solid transparent; border-radius: 9px; padding: 6px 10px; }
.sb-bar button.sb-on { border-color: var(--sb-go); color: var(--sb-go); }
.sb-bar button.sb-go { background: var(--sb-go); color: var(--sb-bg); }
.sb-bar .sb-dim { color: var(--sb-muted); font: 12px ui-monospace, monospace; padding: 0 4px; }
.sb-bar .sb-err { color: #cf3a34; font-size: 12.5px; max-width: 260px; }
[data-part] { cursor: pointer; }
[data-part-state="ask"] { --sb-st: var(--sb-fg); }
[data-part-state="ok"] { --sb-st: var(--sb-go); }
[data-part-state="bad"] { --sb-st: var(--sb-bad); }
[data-part-state="work"] { --sb-st: var(--sb-work); }
[data-part-state="none"] { --sb-st: var(--sb-muted); }
svg [data-part].sb-hot { outline: none !important; }
.sb-st { position: absolute; min-width: 24px; height: 24px; box-sizing: border-box; transform: translate(-50%, -50%); border-radius: 12px; border: 2px solid var(--sb-bg); background: var(--sb-st); color: var(--sb-bg); padding: 0 5px; font-weight: 700; font-size: 12.5px; line-height: 1; box-shadow: 0 1px 4px rgb(0 0 0 / .3); }
.sb-st[data-part-state="ask"] { background: var(--sb-bg); color: var(--sb-fg); border-color: var(--sb-fg); }
.sb-st.sb-sel { box-shadow: 0 0 0 2px var(--sb-fg), 0 1px 4px rgb(0 0 0 / .3); }
[data-to] { cursor: pointer; }
[data-to]:hover:not(svg *) { outline: 2px solid var(--sb-fg); outline-offset: 2px; }
svg [data-to]:hover > rect, svg [data-to]:hover > circle { stroke: var(--sb-fg) !important; stroke-width: 2.4; }
`;
  document.head.append(style);

  // блок — элемент с data-block и своим id; на странице без таких блок один — вся страница
  const marked = [...document.querySelectorAll("[data-block][id]")];
  const blocks = marked.length ? marked : [document.body];
  const idOf = (b) => (b === document.body ? "" : b.id);
  const blockOf = (id) => blocks.find((b) => idOf(b) === id);
  const kit = el("div"); kit.id = "sb-kit";
  const inKit = (t) => !!t.closest("#sb-kit");
  /** Правки блока: элементы с data-chg. Блок просмотрен, пока в нём нет правки, которой человек ещё не видел. */
  const chgOf = (b) => [...(b.matches("[data-chg]") ? [b] : []), ...b.querySelectorAll("[data-chg]")].filter((e) => !inKit(e)).map((e) => e.dataset.chg);
  // якорь комментария — элемент: его id либо путь от блока по номерам детей
  const pick = (t) => (t.closest("svg") && !t.matches("svg") ? t.closest("g") ?? t.closest("svg") : t);
  const pathOf = (b, e) => { if (e === b) return ""; if (e.id) return "#" + e.id; const p = []; for (let x = e; x && x !== b; x = x.parentElement) p.unshift([...x.parentElement.children].indexOf(x)); return p.join("/"); };
  const find = (b, path) => { if (!path) return b; if (path[0] === "#") return document.getElementById(path.slice(1)) ?? b; let x = b; for (const i of path.split("/")) x = x?.children[+i]; return x ?? b; };
  // имя элемента — его текст: у группы рисунка подписи идут через пробел; у блока с заголовком это заголовок, у блока-рисунка — подпись рисунка
  const nameOf = (e) => {
    const svg = (e.namespaceURI ?? "").endsWith("/svg");
    const own = svg ? [...e.querySelectorAll("text")].map((x) => x.textContent.trim()).filter(Boolean).join(" ") || e.textContent
      : e.querySelector(":scope > h1, :scope > h2, :scope > h3")?.textContent ?? (e.matches("[data-block]") ? e.querySelector("svg[aria-label]")?.getAttribute("aria-label") : null) ?? e.innerText ?? e.textContent;
    return (own ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || e.tagName.toLowerCase();
  };

  let seen = new Map(), notes = [], over = null, mode = null, hot = null, error = "";
  // части документов на странице — от службы: слова, состояние словами, документ части, где ещё показана; own — документ самой
  // страницы.
  // sel — выбранная часть
  let parts = new Map(), own = null, sel = null, told = null;
  // loaded — части уже спрошены у службы; wanted — часть, которую пульт просил показать, пока её элемента ещё не было
  let loaded = false, wanted = null;
  const framed = parent !== window;
  const tell = (m) => { if (framed) parent.postMessage(m, "*"); };
  const stEls = () => [...document.querySelectorAll("[data-part]")].filter((e) => !e.closest("#sb-kit") && parts.has(e.dataset.part));
  /** Номер выноски — по месту на странице: слева направо, сверху вниз. Считается при загрузке и смене ширины: прокрутка номеров не меняет. */
  let stOrder = null;
  const stNums = () => {
    const at = new Map();
    for (const e of stEls()) if (!at.has(e.dataset.part)) at.set(e.dataset.part, stSpot(e));
    if (!stOrder || stOrder.size !== at.size || [...at.keys()].some((id) => !stOrder.has(id)))
      stOrder = new Map([...at].sort(([, a], [, b]) => Math.round(a.x / 60) - Math.round(b.x / 60) || a.y - b.y).map(([id], i) => [id, i + 1]));
    return stOrder;
  };
  const stEl = (id) => stEls().find((e) => e.dataset.part === id);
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
  // карточка разбора — рамка с именем sb-card: всё как у страницы в рамке пульта, и её ведут пальцем вбок
  const CARD = framed && window.name === "sb-card", hosted = framed && (window.name === "sb-doc" || CARD);
  if (CARD) document.documentElement.classList.add("sb-card");
  if (hosted) document.documentElement.classList.add("sb-hosted");
  if (framed) document.documentElement.classList.add("sb-framed");
  kit.append(pins, ...(SB.thumb || hosted || !(SB.comments || SB.marks) ? [] : [bar]));

  const light = (e) => { hot?.classList.remove("sb-hot"); hot = e; hot?.classList.add("sb-hot"); };
  const setMode = (m) => { mode = m; document.body.classList.toggle("sb-c", m === "c"); if (!m) light(null); draw(); };
  /** Человек пишет комментарий: пузырь с полем открыт. Пульт узнаёт об этом ({sb: "write", on}) и держит эту версию страницы: новая стёрла бы набранное. */
  const writing = () => pop.isConnected && !!pop.querySelector("textarea");
  /** saving — слова ещё пишутся в базу: рамка нужна живой, и что писать кончили, скажет тот, кто их пишет. */
  const closePop = (saving = false) => { const was = writing(); pop.remove(); delete pop.dataset.part; tipOf = null; light(null); if (ONLY) height(); if (was && !saving) tell({ sb: "write", on: false }); };
  /** Место элемента на странице: метка — у его правого верхнего угла. */
  const spot = (e) => { const r = e.getBoundingClientRect(); return { x: r.right + scrollX, top: r.top + scrollY, bottom: r.bottom + scrollY }; };
  /** Пузырь встаёт у элемента и целиком остаётся в окне: под элементом; не помещается — над ним; не помещается и там — у нижнего
   *  края окна. По ширине — под правым краем элемента, но не за краями окна. Элемент, ушедший за край окна или своей области
   *  прокрутки, сначала подтягивается на вид; у элемента больше окна пузырь стоит у его видимой части. */
  const place = (e, at = e, tip = false) => {
    pop.classList.toggle("sb-tip", tip);
    kit.append(pop); light(tip ? null : e);
    e.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const r = at.getBoundingClientRect(), vw = document.documentElement.clientWidth || innerWidth, vh = innerHeight, w = pop.offsetWidth, h = pop.offsetHeight;
    const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, vh), left = Math.min(Math.max(r.left, 0), vw), right = Math.min(Math.max(r.right, 0), vw);
    const under = bottom + 8 + h <= vh - 8, above = top - 8 - h >= 8;
    // пояснение узла — над ним: глаза остаются на узле; нет места сверху — под ним. Остальное — под элементом, потом над ним
    const up = tip ? above || !under : !under && above;
    const y = up && above ? top - 8 - h : !up && under ? bottom + 8 : Math.max(8, vh - h - 8);
    // пояснение стоит по середине узла, хвостик показывает на него; остальное — под правым краем элемента
    const mid = tip ? (left + right) / 2 : right, x = Math.max(8, Math.min(mid - w / 2, vw - w - 8));
    pop.style.left = x + scrollX + "px";
    pop.classList.toggle("sb-up", tip && up); pop.classList.toggle("sb-down", tip && !up);
    if (tip) pop.style.setProperty("--sb-ax", Math.max(12, Math.min(mid - x, w - 12)) + "px");
    // в карточке одной секции комментарий встаёт под секцией, и карточка вырастает на него; пояснение — у своего узла
    pop.style.top = (ONLY && !tip ? Math.ceil(document.body.getBoundingClientRect().bottom) : y) + scrollY + "px";
    if (ONLY) height();
  };
  /** Пояснение узла или стрелки (data-tip) — тем же пузырём, над узлом. Повторное нажатие на тот же узел закрывает. */
  let tipOf = null;
  const openTip = (e) => {
    if (tipOf === e) return closePop();
    closePop(); sel = null;
    pop.replaceChildren(el("p", "", e.dataset.tip));
    tipOf = e;
    place(e, e, true);
  };
  /** Узел с пояснением под нажатием. Не узел: элемент, который сам часть документа, — у него пузырь части с теми же словами;
   *  ссылка вглубь внутри узла — нажатие ведёт по ней. */
  const tipAt = (t) => {
    const e = t.closest("[data-tip]");
    if (!e || !e.dataset.tip || (e.dataset.part && parts.has(e.dataset.part))) return null;
    const to = t.closest("[data-to], a[href]");
    return to && to !== e && e.contains(to) ? null : e;
  };
  const fail = (e) => { error = e.message; draw(); };
  /** Комментарий к элементу — строка базы сайта; пульт узнаёт о ней и отправляет сессии. */
  const note = async (b, e, quote, t) => {
    // комментарий называет секцию-часть её заголовком — тем, что отдала служба: сессия узнаёт, о какой секции сказано, и когда
    // человек говорил у строки внутри неё
    const sec = e.closest?.("[data-part]"), title = sec && !inKit(sec) ? parts.get(sec.dataset.part)?.title : null, own = nameOf(e);
    await db("INSERT INTO sb_comments (block, el, label, quote, text, at, page) VALUES (?, ?, ?, ?, ?, ?, ?)", idOf(b), pathOf(b, e), title && e !== sec && own !== title ? `${title} · ${own}`.slice(0, 120) : title ?? own, quote || null, t, Date.now(), PAGE).catch(fail);
    await load();
    tell({ sb: "notes", new: true, ...(title ? { part: sec.dataset.part } : {}) });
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
    // под пальцем клавиши Enter может не быть: отправляет кнопка
    const go = el("button", "sb-yes sb-send", "Отправить"); go.type = "button"; go.onclick = () => void keep();
    pop.replaceChildren(...(quote ? [el("div", "sb-dim", "«" + quote + "»")] : []), text, ...(navigator.maxTouchPoints > 0 ? [go] : []));
    place(e); text.focus();
    tell({ sb: "write", on: true });
  };
  /** Место выноски: точка, названная страницей (data-part-pin), иначе левый верхний угол элемента. */
  const stSeen = (e, at) => {
    for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) {
      const o = getComputedStyle(x);
      if (!/auto|scroll|hidden/.test(o.overflowX + o.overflowY)) continue;
      const r = x.getBoundingClientRect();
      if (at.x - scrollX < r.left || at.x - scrollX > r.right || at.y - scrollY < r.top || at.y - scrollY > r.bottom) return false;
    }
    return true;
  };
  const stSpot = (e) => { const pin = e.querySelector("[data-part-pin]"), r = (pin ?? e).getBoundingClientRect(); return pin ? { x: r.left + r.width / 2 + scrollX, y: r.top + r.height / 2 + scrollY } : { x: r.left + scrollX + 2, y: r.top + scrollY + 2 }; };
  /** Пузырь части у её элемента — только то, чего на странице не видно: у нарушенной — что видит проверка; у части из другого
   *  документа — переход к нему; в рамке пульта — слово человека: «Да» предложенному, «Снять» закреплённому. Имя части — только
   *  у части на отдельном элементе: секция со своим заголовком видна на странице целиком. Состояние показывает цвет выноски. */
  const openSt = (id) => {
    const r = parts.get(id), e = stEl(id);
    if (!r || !e) return;
    const kids = e.matches("[data-block]") ? [] : [el("p", "sb-b", r.title ?? r.text)];
    if (r.state === "bad") { const bad = el("div", "sb-dim sb-state"); bad.dataset.partState = r.state; bad.append(el("b", "", "нарушено"), r.note ? ": " + r.note : ""); kids.push(bad); }
    const link = (text, to) => { const a = el("button", "sb-link", text); a.type = "button"; a.dataset.go = to; a.onclick = (ev) => { ev.stopPropagation(); tell({ sb: "to", to }); }; return a; };
    if (hosted && r.doc && own && r.doc !== own) kids.push(link(r.docTitle ?? r.doc, "page/" + r.doc));
    if (hosted) {
      const row = el("div", "sb-acts");
      const btn = (text, word, cls) => { const b = el("button", cls ?? "", text); b.type = "button"; b.dataset.word = word; b.onclick = () => { closePop(); tell({ sb: "word", id, word }); }; row.append(b); };
      if (r.state === "ask") btn("Да", "yes", "sb-yes");
      else btn("Снять", "drop");
      kids.push(row);
    }
    pop.replaceChildren(...kids);
    pop.dataset.part = id;
    place(e, e.querySelector("[data-part-pin]") ?? e);
  };
  /** Выбрать часть: со страницы — сказать пульту; из пульта — показать её место на странице. У выбранной открыт её пузырь. */
  const select = (id, fromHost) => {
    sel = id; closePop(); draw();
    const e = id ? stEl(id) : null;
    if (fromHost) e?.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    light(e ?? null);
    if (id) openSt(id);
  };
  const open = (n) => {
    closePop();
    const kids = [...(n.quote ? [el("div", "sb-dim", "«" + n.quote + "»")] : []), el("p", "", n.text)];
    if (n.reply) kids.push(el("p", "sb-dim", "↳ " + n.reply));
    if (n.ticket) kids.push(el("div", "sb-dim", n.ticket));
    else { const b = el("button", "", "Удалить"); b.type = "button"; b.onclick = async () => { closePop(); await db("DELETE FROM sb_comments WHERE id = ? AND ticket IS NULL", n.id).catch(fail); await load(); tell({ sb: "notes" }); }; kids.push(b); }
    pop.replaceChildren(...kids);
    place(find(blockOf(n.block) ?? document.body, n.el));
  };

  const draw = () => {
    // панель встаёт на страницу, когда ей есть что держать: комментарии, метки, части документа или пояснения узлов
    if (!kit.isConnected && (SB.comments || SB.marks || parts.size || document.querySelector("[data-tip]"))) document.body.append(kit);
    if (SB.marks) for (const b of marked) b.classList.toggle("sb-new", !viewed(b));
    // часть сняли — элемент снова обычный
    for (const e of document.querySelectorAll("[data-part-state]")) if (!inKit(e) && !parts.has(e.dataset.part)) delete e.dataset.partState;
    const nums = stNums();
    if (sel && !nums.has(sel)) sel = null;
    const marks = stEls().flatMap((e) => {
      const id = e.dataset.part, at = stSpot(e), b = el("button", "sb-st" + (sel === id ? " sb-sel" : ""), String(nums.get(id))); b.type = "button";
      e.dataset.partState = b.dataset.partState = parts.get(id).state;
      b.dataset.for = id;
      if (ONLY || !stSeen(e, at)) return [];
      b.title = parts.get(id).text;
      b.style.left = at.x + "px"; b.style.top = at.y + "px";
      b.onclick = () => select(id, false);
      return [b];
    });
    // пульт узнаёт, что выноски расставлены: теперь странице можно сказать, какую часть показать
    const now = JSON.stringify([...nums]);
    if (loaded && now !== told) { told = now; tell({ sb: "ready" }); }
    // метка комментария — у правого верхнего угла элемента и целиком на странице: не правее её края и не выше её верха; метки
    // одного элемента стоят рядом, а не друг на друге; метка элемента, прокрученного за край своей области, не рисуется
    const stack = new Map(), vw = document.documentElement.clientWidth || 600;
    pins.replaceChildren(...marks, ...notes.flatMap((n, i) => {
      const e = find(blockOf(n.block) ?? document.body, n.el), at = spot(e), key = n.block + "|" + n.el, nth = stack.get(key) ?? 0;
      stack.set(key, nth + 1);
      const x = Math.max(10, Math.min(at.x, vw + scrollX - 22) - nth * 24), y = Math.max(at.top, 22);
      if (!stSeen(e, { x: x - 4, y: Math.max(at.top, 0) + 2 })) return [];
      const p = el("button", "sb-pin" + (n.ticket ? " sb-sent" : ""), String(i + 1)); p.type = "button";
      p.style.left = x + "px"; p.style.top = y + "px";
      p.onclick = () => open(n);
      return [p];
    }));
    const drafts = notes.filter((n) => !n.ticket).length;
    bGo.hidden = !drafts; bGo.textContent = "Отправить · " + drafts;
    bC.classList.toggle("sb-on", mode === "c");
    bA.classList.toggle("sb-on", mode === "a" || (!marked.length && viewed(document.body)));
    err.textContent = error;
    // часть, которую пульт просил показать, появилась на странице — показываем
    if (wanted && stEl(wanted)) { const id = wanted; wanted = null; select(id, true); }
  };
  const load = async () => {
    try {
      if (SB.marks) seen = new Map((await db("SELECT block, seen FROM sb_marks WHERE page = ?", PAGE)).map((r) => [r.block, JSON.parse(r.seen)]));
      if (SB.comments) notes = await db("SELECT id, block, el, label, quote, text, ticket, reply FROM sb_comments WHERE page = ? ORDER BY id", PAGE);
      // данные секций страница записи несёт в себе
      const inPage = document.getElementById("sb-parts");
      const got = inPage ? JSON.parse(inPage.textContent) : { rows: [] };
      parts = new Map(got.rows.map((r) => [r.id, r]));
      own = got.own ?? null;
      loaded = true;
    } catch (e) { error = e.message; }
    if (ONLY) focus();
    draw();
  };
  /** Названные секции на странице: их элементы остаются, остальное прячется, обёртки на пути к ним теряют рамки и поля. Часть
   *  на элементе рисунка показывается своим блоком: линия без рисунка ничего не говорит. */
  const height = () => { const h = Math.ceil(document.body.getBoundingClientRect().height); tell({ sb: "size", h: pop.isConnected ? Math.max(h, pop.offsetTop + pop.offsetHeight + 8) : h }); };
  const focus = () => {
    const keeps = ONLYS.map(stEl).filter(Boolean).map((e) => ((e.namespaceURI ?? "").endsWith("/svg") ? e.closest("[data-block]") ?? e : e));
    // ни одной названной секции на странице нет — страница показывается целиком: пустая карточка ничего бы не сказала
    if (!keeps.length) { document.documentElement.classList.remove("sb-only"); return height(); }
    const on = new Set(keeps);
    for (const k of keeps) for (let x = k.parentElement; x && x !== document.body && x !== document.documentElement; x = x.parentElement) on.add(x);
    for (const x of on) {
      x.classList.toggle("sb-path", !keeps.includes(x));
      for (const s of x.parentElement.children) s.classList.toggle("sb-off", !on.has(s) && s !== kit && !/^(SCRIPT|STYLE|LINK)$/.test(s.tagName));
    }
    document.documentElement.classList.add("sb-at");
    height();
  };
  if (ONLY && typeof ResizeObserver !== "undefined") new ResizeObserver(() => document.documentElement.classList.contains("sb-at") && height()).observe(document.body);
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
    // утверждение под курсором подсвечено: за этим элементом стоит слово
    else if (!mode && !pop.isConnected) { const st = t.closest("[data-part]"); light(st && parts.has(st.dataset.part) ? st : sel ? stEl(sel) ?? null : null); }
  });
  // нажатие в режиме выбирает элемент и до страницы не доходит; режим «просмотрено» с панели — для телефона
  document.addEventListener("click", (e) => {
    const t = e.target;
    if (!(t instanceof Element) || inKit(t)) return;
    if (!mode) {
      // пояснение узла — панели: своему скрипту страницы нажатие не достаётся, двух плашек не будет
      const tip = tipAt(t);
      if (tip) { e.stopPropagation(); return openTip(tip); }
      const st = t.closest("[data-part]");
      if (!ONLY && st && parts.has(st.dataset.part)) { e.preventDefault(); e.stopPropagation(); return select(st.dataset.part, false); }
      // ссылка вглубь: место или страница, которые стоят за элементом
      const to = t.closest("[data-to]");
      if (to && framed) { e.preventDefault(); e.stopPropagation(); return tell({ sb: "to", to: to.dataset.to }); }
      const link = t.closest("a[href]");
      if (link && hosted && link.origin === location.origin && (link.pathname !== location.pathname || link.search !== location.search)) { e.preventDefault(); e.stopPropagation(); return tell({ sb: "to", href: link.href }); }
      if (sel) { sel = null; draw(); }
      return closePop();
    }
    const b = t.closest("[data-block][id]") ?? (marked.length ? null : document.body);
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
  // Карточку разбора палец ведёт вбок — вправо «Да», влево «Не закреплять»: страница сама не едет, а говорит пульту, насколько
  // её увели ({sb: "drag", dx}), и что палец отпущен ({sb: "drop", dx}); вверх и вниз — обычная прокрутка. Место пальца берётся
  // по экрану: карточка едет под пальцем, и место внутри неё при этом меняется.
  let press = 0, held = false, from = null, pull = null;
  const drop = () => { clearTimeout(press); press = 0; };
  document.addEventListener("touchstart", (e) => {
    drop(); held = false; from = pull = null;
    const t = e.target, p = e.touches[0];
    if (e.touches.length !== 1 || !(t instanceof Element) || inKit(t)) return;
    from = { x: p.screenX, y: p.screenY };
    if (!SB.comments || !hosted || mode) return;
    const b = t.closest("[data-block][id]") ?? (marked.length ? null : document.body);
    if (!b) return;
    press = setTimeout(() => { press = 0; held = true; ask(b, pick(t), ""); }, HOLD);
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    const p = e.touches[0];
    if (!from || !p) return;
    const dx = p.screenX - from.x, dy = p.screenY - from.y;
    if (press && Math.hypot(dx, dy) > 10) drop();
    if (CARD && !held && pull === null && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) pull = 0;
    if (pull === null) return;
    // жест вбок страница забирает у браузера: иначе тот счёл бы его прокруткой и съел следующее касание
    if (e.cancelable) e.preventDefault();
    tell({ sb: "drag", dx: (pull = dx) });
  }, { passive: false });
  document.addEventListener("touchcancel", () => { drop(); if (pull !== null) tell({ sb: "drop", dx: 0 }); from = pull = null; });
  document.addEventListener("touchend", (e) => {
    drop();
    // нажатие после жеста до страницы не доходит: оно открыло бы выноску или закрыло пузырь
    if (pull !== null) { tell({ sb: "drop", dx: pull }); pull = null; e.preventDefault(); return; }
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
    if (e.key === "Escape") { sel = null; setMode(null); return closePop(); }
    // клавиша узнаётся по месту на клавиатуре (code), а не по букве: раскладка любая
    if (e.code === "KeyA" && SB.marks && over) void mark(over);
    else if (e.code === "KeyC" && SB.comments) {
      e.preventDefault();
      // выделен текст — комментарий сразу к его элементу; иначе режим: следующее нажатие выбирает элемент
      const sel = getSelection(), quote = String(sel ?? "").trim().slice(0, 200);
      const node = quote && sel.rangeCount ? sel.getRangeAt(0).commonAncestorContainer : null;
      const at = node && (node.nodeType === 1 ? node : node.parentElement);
      const b = at && !inKit(at) ? at.closest("[data-block][id]") ?? (marked.length ? null : document.body) : null;
      if (b) ask(b, pick(at), quote); else setMode(mode === "c" ? null : "c");
    }
    // остальные клавиши — пульту: в разборе слово говорится клавишей, где бы ни стоял курсор
    else if (hosted) tell({ sb: "key", code: e.code });
  });
  let frame = 0;
  document.addEventListener("scroll", (e) => {
    if ((!parts.size && !notes.length) || e.target === document || (e.target instanceof Element && inKit(e.target)) || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }, true);
  addEventListener("resize", () => { stOrder = null; draw(); });
  // пульт говорит странице, какую часть показать, что человек решил и что закреплённое изменилось
  addEventListener("message", (e) => {
    const m = e.data;
    if (!framed || e.source !== parent || !m || typeof m.sb !== "string") return;
    if (m.sb === "sel") { if (m.id && !stEl(m.id)) wanted = m.id; else select(m.id ?? null, true); }
    else if (m.sb === "fresh") void load();
    // клавиша C нажата в пульте: режим комментария на странице; Esc — выйти из него
    else if (m.sb === "c") { closePop(); setMode(m.on === false || mode === "c" ? null : "c"); }
    // слово человека о части из пульта: комментарий к её секции; части нет — ко всей странице
    else if (m.sb === "note" && m.text) { const e = (m.id && stEl(m.id)) || blocks[0]; void note(e.closest("[data-block][id]") ?? blocks[0], e, "", m.text); }

  });
  addEventListener("load", draw);
  window.sb.fresh = () => load();
  void load();
})();
