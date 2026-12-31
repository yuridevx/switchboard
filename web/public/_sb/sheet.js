// Лист карты: рисунок svg[data-sheet] со страницы записи — во всю рамку sb-map. Его ставит эта часть панели, а слова у элемента, переход и
// комментарии даёт kit.js. Рамка одна на всю карту: пульт называет лист ({sb: "sheet", page, name, back}), страница читается с того же сайта, и
// новый лист вырастает из элемента, который к нему привёл; back — возвращаемся, и прежний уходит в свой элемент. Ответ — {sb: "shown", page,
// name, title}: title null — такого листа нет, error — страница не прочлась; прежний лист тогда остаётся. Приближают колесом, щипком, «+» и
// «−»: элемент с data-to занял больше OPEN окна — открыть его; лист стал меньше LEAVE от целого — лист выше. Куда открыть, решает пульт.
// Тему называет пульт ({sb: "dark", on}): сама рамка знает только систему.
// Живые числа приходят словом {sb: "live", self, of} и встают туда, где их отметил рисовавший: data-live, data-of, data-value. У проекта на Верфи вместо счётов — слово цели
// у её места: оно встаёт в ту же строку text[data-of], нажатие отвечает {sb: "by", tag}.
(() => {
  const K = window.sb.map, { el, tell } = K;
  const OPEN = 0.6, LEAVE = 0.74, NEAREST = 8, NARROW = 700;
  /** Перелёт с листа на лист, мс; сколько после него хвост того же движения не приближает; сколько молчат, чтобы движение считалось конченным; сколько
   *  ждать пульта: лист он называет сразу, а молчит — вести некуда, и прежний снова в руках; сколько ждать страницу. */
  const FLY = 420, TAIL = 230, STILL = 160, ANSWER = 400, READ = 15_000;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  for (const href of ["/_sb/page.css", "/_sb/art.css"]) { const l = el("link"); l.rel = "stylesheet"; l.href = href; document.head.prepend(l); }
  const style = el("style");
  style.textContent = `
html.sb-map, .sb-map body { height: 100%; margin: 0; padding: 0; max-width: none; overflow: hidden; background: none; }
#sb-stage { position: fixed; inset: 0; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; cursor: grab; }
#sb-stage.held, #sb-stage.held * { cursor: grabbing !important; }
.sb-leaf { position: absolute; inset: 0; z-index: 1; transition: opacity ${FLY}ms; } .sb-leaf.sb-gone { pointer-events: none; }
.sb-leaf div { display: contents; }
.sb-leaf svg[data-sheet] { position: absolute; left: 0; top: 0; margin: 0 !important; max-width: none !important; overflow: visible; transform-origin: 0 0; }
:root:not([data-still]) .sb-leaf svg[data-sheet] { will-change: transform; } :root:not([data-still]) #sb-kit { visibility: hidden; }
#sb-stage [tabindex]:focus:not(:focus-visible) { outline: none; }
`;
  document.head.append(style);
  const root = document.documentElement, stage = el("div"); stage.id = "sb-stage";
  // контур выбранного — фильтром рисунка: css-тень на узлах внутри svg Safari не рисует
  const tools = el("div"); tools.innerHTML = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="sb-edge" filterUnits="userSpaceOnUse"><feMorphology in="SourceAlpha" operator="dilate" result="wide"/><feFlood style="flood-color: var(--sb-go)"/><feComposite in2="wide" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></svg>`;
  const edge = tools.querySelector("filter");
  document.body.prepend(stage, tools);

  /** Лист на экране: box — его слой, svg — рисунок, w и h — размер целиком в окне, view — где он стоит и во сколько раз приближен. */
  let now = null;
  /** Какой лист просили последним, числа для него и адрес элемента, который привёл к листу. */
  let asked = null, live = { of: {} }, turn = 0, coming = false, landed = 0;
  /** Движение сейчас не слушают: лист уже попросили, он в пути или ещё летит; приближение — и хвост прежнего движения. */
  const deaf = (tail = 0) => !now || left || coming || K.writing() || performance.now() < landed + tail;
  const grew = new Map();

  const size = () => ({ W: stage.clientWidth, H: stage.clientHeight });
  /** Лист целиком в окне; slice — закрывает окно, как в самом svg, и лишнее возят. */
  const measure = (s) => {
    const { W, H } = size(), [, , w, h] = (s.svg.getAttribute("viewBox") ?? "0 0 1 1").trim().split(/[\s,]+/).map(Number);
    const k = /slice/.test(s.svg.getAttribute("preserveAspectRatio") ?? "") ? Math.max(W / w, H / h) : Math.min(W / w, H / h);
    s.w = w * k; s.h = h * k;
    s.svg.style.width = s.w + "px"; s.svg.style.height = s.h + "px";
  };
  /** Лист меньше окна стоит посередине, больше — края за окно не заезжают. */
  const hold = (s, { x, y, k }) => {
    const { W, H } = size(), one = (at, len, box) => (len <= box ? (box - len) / 2 : Math.min(0, Math.max(box - len, at)));
    return { x: one(x, s.w * k, W), y: one(y, s.h * k, H), k };
  };
  const whole = (s) => hold(s, { x: (size().W - s.w) / 2, y: 0, k: 1 });
  const set = (s, view, ms = 0) => {
    s.view = view;
    s.svg.style.transition = ms ? `transform ${ms}ms cubic-bezier(.3, .7, .2, 1)` : "none";
    s.svg.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
  };
  let timer = 0, left = false;
  /** Поле двинулось: метки и пузырь прячутся и встают заново, когда оно остановится; недоотдалённый лист возвращается целиком. Стоит ли лист,
   *  говорит data-still у корня документа: по нему ждут те, кто смотрит карту снимком. */
  const moving = (ms = 0) => {
    root.removeAttribute("data-still");
    clearTimeout(timer);
    timer = setTimeout(() => {
      left = false;
      if (now.view.k < 1 && !points.size) { set(now, whole(now), FLY / 2); return moving(FLY / 2); }
      root.setAttribute("data-still", "");
      outline(lit?.e);
      K.again();
    }, ms + (left ? ANSWER : STILL));
  };

  /** Рисунки элемента без его слов: контур по буквам их не дал бы прочесть. */
  const picsOf = (e) => (e.matches("text") ? [] : e.querySelector("text") ? [...e.children].flatMap(picsOf) : e.getBBox ? [e] : []);
  let lit = null;
  const outline = (e) => {
    for (const { g, was } of lit?.pics ?? []) if (was === null) g.removeAttribute("filter"); else g.setAttribute("filter", was);
    lit = null;
    if (!e?.getBBox || e === now.svg) return;
    const pics = picsOf(e);
    // место фильтра — в своих мерах каждого рисунка: фильтр у каждого свой
    const own = (pics.length ? pics : [e]).map((g, i) => {
      const b = g.getBBox(), m = g.getScreenCTM(), px = 1 / (Math.hypot(m.a, m.b) || 1), pad = 10 * px + Math.max(b.width, b.height) * 0.04, f = edge.cloneNode(true), was = g.getAttribute("filter");
      for (const [k, v] of [["id", `sb-edge-${i}`], ["x", b.x - pad], ["y", b.y - pad], ["width", b.width + 2 * pad], ["height", b.height + 2 * pad]]) f.setAttribute(k, v);
      f.firstElementChild.setAttribute("radius", 2.5 * px);
      g.setAttribute("filter", `url(#sb-edge-${i})`);
      return { g, was, f };
    });
    tools.firstElementChild.replaceChildren(...own.map((x) => x.f));
    lit = { e, pics: own };
  };
  K.onPin(outline);

  /** Чьё живое значение у элемента: названное им, места, куда он ведёт, или самого листа. */
  const valuesOf = (e) => live.of?.[(e.dataset.of ?? e.closest("[data-to]")?.dataset.to ?? "").split("#")[0] || live.self] ?? {};
  // цель и ответственный — слова длинные: на рисунке стоят знаки, а сами слова — в подробностях элемента
  K.onTip((e) => { const { goal, owner } = valuesOf(e.dataset.to ? e : e.querySelector("[data-live]") ?? e); return [goal && `Цель: ${goal}`, owner && `Отвечает: ${owner}`].filter(Boolean); });
  /** Числа — в отмеченные места: нет значения — места не видно. */
  const fill = () => {
    for (const e of now.svg.querySelectorAll("[data-live]")) {
      const v = valuesOf(e)[e.dataset.live];
      e.toggleAttribute("data-set", !!v);
      if (v && v !== true) for (const x of e.matches("[data-value]") ? [e] : e.querySelectorAll("[data-value]")) x.textContent = v;
    }
    words(now.svg);
  };
  const NS = "http://www.w3.org/2000/svg", node = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v !== undefined) e.setAttribute(k, v); if (text) e.textContent = text; return e; };
  const INK = "text, path, rect, circle, ellipse, line, polygon, polyline, use, image";
  /** Слова целей: of — адрес места → {bits, say, tag, glow?, lit?}. bits — куски слова: text, tint — имя краски, bold, dot — рука; say — оно же вслух; tag — чья цель; glow — место
   *  зажжено этой краской, lit — просто не гаснет: есть хоть одно такое — прочее на листе гаснет. Строку под слово отвёл рисовавший; не отвёл — оно стоит под последним
   *  словом элемента, который сюда ведёт, а легло бы на чужое слово или за край — его на листе нет. Перо — в мерах листа: перелёт и приближение его не сбивают. */
  function words(svg) {
    svg.querySelectorAll("[data-mk]").forEach((e) => e.remove());
    svg.querySelectorAll("[data-dim]").forEach((e) => e.removeAttribute("data-dim"));
    const marks = Object.entries(live.of ?? {}).filter(([, m]) => m.bits), stay = [], base = marks.length && svg.getScreenCTM?.()?.inverse();
    if (!base) return;
    const [left, top, wide, tall] = (svg.getAttribute("viewBox") ?? "0 0 1 1").trim().split(/[\s,]+/).map(Number);
    const rectOf = (e) => { const r = e.getBBox(), c = base.multiply(e.getScreenCTM()); return { x: r.x * c.a + c.e, y: r.y * c.d + c.f, width: r.width * c.a, height: r.height * c.d }; };
    // рамка слова выше букв: сверху и снизу по пятой части — воздух
    const over = (a, b) => { const v = 0.2 * Math.min(a.height, b.height); return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height - v && a.y + a.height > b.y + v; };
    const taken = [...svg.querySelectorAll("text")].filter((e) => e.getClientRects().length && e.textContent.trim()).map(rectOf);
    svg.prepend(node("style", { "data-mk": "" }, "[data-dim]{opacity:.13}[data-mk]:focus:not(:focus-visible){outline:none}"));
    for (const [to, m] of marks) {
      const at = to.replace(/["\\]/g, "\\$&"), slot = svg.querySelector(`text[data-of="${at}"]`), seat = slot?.closest("[data-to]") ?? [...svg.querySelectorAll(`[data-to="${at}"]`)].find((e) => e.querySelector("text")), name = slot ?? [...(seat?.querySelectorAll("text") ?? [])].at(-1);
      if (!name) continue;
      const k = base.multiply(name.getScreenCTM()), box = name.getBBox(), px = parseFloat(getComputedStyle(name).fontSize) || 12, size = px * k.a;
      const x = (slot ? Number(slot.getAttribute("x")) : box.x + box.width / 2) * k.a + k.e, y = slot ? Number(slot.getAttribute("y")) * k.d + k.f : (box.y + box.height) * k.d + k.f + size * 0.95;
      if (m.glow || m.lit) stay.push(...svg.querySelectorAll(`[data-to="${at}"]`));
      const mark = node("g", { "data-mk": to, role: "button", tabindex: 0, style: "cursor:pointer", "aria-label": m.say }), text = node("text", { x, y, "font-size": size * 1.1, "text-anchor": "middle", class: "mk-t" });
      m.bits.forEach((b, i) => text.append(node("tspan", { dx: i ? size * (b.dot && m.bits[i - 1].dot ? 0.08 : 0.32) : undefined, "font-size": b.dot ? size * 0.8 : undefined, style: `fill:var(--${b.tint ?? "fg"});font-weight:${b.bold ? 700 : 500}` }, b.text)));
      mark.append(text);
      svg.append(mark);
      const b = text.getBBox(), side = size * 0.9, off = Math.max(left - b.x, 0) || Math.min(left + wide - b.x - b.width, 0);
      if (off) { text.setAttribute("x", x + off); b.x += off; }
      if (!slot && (b.y + b.height > top + tall || taken.some((r) => over(r, b)))) { mark.remove(); continue; }
      taken.push(b);
      if (m.glow && seat) {
        const s = seat.getBBox(), c = base.multiply(seat.getScreenCTM()), pad = size * 0.5, l = Math.min(s.x * c.a + c.e, b.x) - pad, r = Math.max((s.x + s.width) * c.a + c.e, b.x + b.width) + pad, u = s.y * c.d + c.f - pad, d = Math.max((s.y + s.height) * c.d + c.f, b.y + b.height) + pad;
        svg.insertBefore(node("rect", { "data-mk": "", x: l, y: u, width: r - l, height: d - u, rx: size * 0.9, style: `fill:var(--${m.glow});stroke:var(--${m.glow});pointer-events:none`, "fill-opacity": 0.12, "stroke-opacity": 0.6, "stroke-width": size * 0.08 }), mark);
      }
      // палец толще строки: поле больше вниз, сверху подпись места
      mark.prepend(node("rect", { x: b.x - side, y: b.y - size * 0.1, width: b.width + side * 2, height: b.height + size * 1.1, fill: "transparent" }));
    }
    if (stay.length) for (const e of svg.querySelectorAll(INK)) if (!e.closest("defs, clipPath, mask, symbol, [data-mk]") && !stay.some((s) => s.contains(e))) e.setAttribute("data-dim", "");
  }
  // слово нажимают раньше места под ним: оно о цели, а картинка ведёт внутрь
  addEventListener("click", (e) => {
    const mark = e.target.closest?.("g[data-mk]"), m = mark && live.of?.[mark.dataset.mk];
    if (!m || dragged) return;
    e.preventDefault(); e.stopPropagation();
    tell({ sb: "by", tag: m.tag });
  }, true);

  /** Лист со страницы записи. Вокруг него — пустой остов его блока: путь комментария тот же, что на самой странице. */
  const read = async ({ page: path, name }) => {
    const r = await fetch("/" + path.split("/").map(encodeURIComponent).join("/"), { signal: AbortSignal.timeout(READ) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`сайт ответил ${r.status}`);
    const page = new DOMParser().parseFromString(await r.text(), "text/html");
    const all = [...page.querySelectorAll("svg[data-sheet]")].filter((x) => x.dataset.sheet === name), wide = all.find((x) => !("narrow" in x.dataset)), slim = all.find((x) => "narrow" in x.dataset);
    const from = innerWidth < NARROW ? slim ?? wide : wide ?? slim;
    if (!from) return null;
    const home = from.closest("[data-block][id]") ?? page.body, svg = document.importNode(from, true);
    let block = svg;
    for (let x = from; x !== home; x = x.parentElement) {
      const shell = el("div"); shell.id = x.parentElement.id;
      shell.append(...[...x.parentElement.children].map((c) => { if (c === x) return block; const gap = el("i"); gap.hidden = true; return gap; }));
      block = shell;
    }
    for (const e of svg.querySelectorAll("[data-to], [data-tip]")) { e.setAttribute("tabindex", "0"); e.setAttribute("role", "button"); if (!e.hasAttribute("aria-label")) e.setAttribute("aria-label", K.nameOf(e)); }
    const box = el("div", "sb-leaf"); box.append(block);
    const title = svg.dataset.name || (page.querySelector("h1")?.textContent ?? page.title).trim();
    return { key: `${path}#${name}`, path, name, svg, box, block, narrow: innerWidth < NARROW, title };
  };

  /** Вид листа, при котором место r закрывает всё окно, и вид, при котором весь лист стоит в месте r. */
  const inside = ({ x, y, k }, r) => { const { W, H } = size(), f = Math.min(W / r.width, H / r.height, 40); return { k: k * f, x: W / 2 - (r.x + r.width / 2 - x) * f, y: H / 2 - (r.y + r.height / 2 - y) * f }; };
  const within = (s, r) => { const k = Math.max(0.02, Math.min(r.width / s.w, r.height / s.h)); return { k, x: r.x + (r.width - s.w * k) / 2, y: r.y + (r.height - s.h * k) / 2 }; };

  const show = async ({ page, name = "", back: up }) => {
    coming = true; asked = `${page}#${name}`;
    const mine = ++turn, next = await read({ page, name }).catch((e) => (e.name === "TimeoutError" ? "страница не ответила за 15 секунд" : e.message));
    if (mine !== turn) return;
    left = coming = false;
    if (!next?.svg) { asked = now?.key; return tell({ sb: "shown", page, name, title: null, ...(next ? { error: next } : {}) }); }
    const old = now, same = old?.key === next.key, by = up ? null : K.led();
    K.closePop();
    // откуда расти: вглубь — из элемента, который привёл; назад — прежний лист уходит в свой элемент
    const seat = !same && by && old?.svg.contains(by) ? by.getBoundingClientRect() : null;
    if (seat) grew.set(next.key, by.dataset.to);
    now = next;
    // новый — первым: имена красок у листов бывают одни, и url(#…) берёт первую в документе
    stage.prepend(next.box);
    measure(next);
    set(next, same && old.narrow === next.narrow ? hold(next, old.view) : whole(next));
    fill();
    K.put(page, next);
    tell({ sb: "shown", page, name, title: next.title });
    if (!old) return moving();
    const r = seat ?? (up && [...next.svg.querySelectorAll("[data-to]")].find((e) => e.dataset.to === grew.get(old.key))?.getBoundingClientRect());
    if (same || !r?.width || !r.height || calm.matches) { old.box.remove(); return moving(); }
    landed = performance.now() + FLY;
    const end = next.view, was = old.view;
    old.box.classList.add("sb-gone");
    old.box.style.zIndex = up ? 2 : 0;
    set(next, up ? inside(end, r) : within(next, r));
    next.box.style.opacity = up ? 1 : 0;
    next.svg.getBoundingClientRect(); // начало перелёта — на экран, и только потом его конец
    set(next, end, FLY); next.box.style.opacity = 1;
    set(old, up ? within(old, r) : inside(was, r), FLY); old.box.style.opacity = 0;
    setTimeout(() => old.box.remove(), FLY);
    moving(FLY);
  };

  /** Что под рукой ведёт вглубь: меньший из элементов, на чьём месте она стоит. */
  const under = (px, py) => {
    let best = null;
    for (const e of now.svg.querySelectorAll("[data-to]")) {
      const r = e.getBoundingClientRect(), area = r.width * r.height;
      if (e.dataset.to !== "up" && area && px >= r.left && px <= r.right && py >= r.top && py <= r.bottom && (!best || area < best.area)) best = { e, r, area };
    }
    return best;
  };
  const zoom = (f, px, py, ms = 0) => {
    if (deaf(TAIL)) return;
    const { x, y, k } = now.view, { W, H } = size(), aim = f > 1 ? under(px, py) : null;
    // доля окна, которую элемент занимает на целом листе; занял много уже там — открывается, только когда его приблизили
    const share = aim ? Math.max(aim.r.width / W, aim.r.height / H) / k : 0, door = aim ? Math.max(OPEN, share * 1.5) / share : Infinity;
    const to = Math.min(k * f, Math.max(k, NEAREST, aim ? door : 0));
    if (f < 1 && to < LEAVE) { left = true; tell({ sb: "to", to: "up" }); return moving(); }
    set(now, hold(now, { k: to, x: px - ((px - x) * to) / k, y: py - ((py - y) * to) / k }), ms);
    moving(ms);
    if (aim && to >= door) { left = true; K.lead(aim.e); }
  };

  // Возят и щиплют указателями: они одни у мыши и пальца. Долгое нажатие слушает kit.js.
  const points = new Map();
  let start = null, dragged = false;
  const middle = () => { const [a, b] = [...points.values()]; return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : { ...a, d: 0 }; };
  const grip = () => { start = points.size ? { ...middle(), view: now?.view } : null; };
  stage.addEventListener("pointerdown", (e) => {
    // первый палец — счёт заново
    if (e.isPrimary) points.clear();
    if (e.button || points.size > 1) return;
    if (!points.size) dragged = false;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // щипок сменит лист, пока пальцы на экране: рисунок под ними исчезнет, а поле останется — их держит оно
    if (points.size > 1) for (const id of points.keys()) stage.setPointerCapture(id);
    grip();
  });
  addEventListener("pointermove", (e) => {
    if (!points.has(e.pointerId) || !now) return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (K.writing()) return grip();
    const at = middle();
    if (points.size === 1) {
      if (!dragged && Math.hypot(at.x - start.x, at.y - start.y) <= (e.pointerType === "mouse" ? 5 : 10)) return;
      if (!dragged) { dragged = true; stage.classList.add("held"); stage.setPointerCapture(e.pointerId); grip(); }
      if (deaf()) return grip();
      // сдвиг — от места, где взяли: у края лист стоит, а рука возвращается к той же точке
      set(now, hold(now, { ...start.view, x: start.view.x + at.x - start.x, y: start.view.y + at.y - start.y }));
      return moving();
    }
    dragged = true;
    if (start.d && at.d) {
      const { x, y, k } = now.view;
      if (!deaf()) set(now, hold(now, { k, x: x + at.x - start.x, y: y + at.y - start.y }));
      zoom(at.d / start.d, at.x, at.y);
    }
    grip();
  });
  const release = (e) => {
    if (!points.delete(e.pointerId)) return;
    grip();
    if (points.size) return;
    stage.classList.remove("held");
    if (now && now.view.k < 1) moving();
    // нажатие приходит следом за отпусканием: возили — это не нажатие
    setTimeout(() => (dragged = false), 60);
  };
  addEventListener("pointerup", release); addEventListener("pointercancel", release);
  addEventListener("click", (e) => { if (dragged && stage.contains(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true);
  stage.addEventListener("dragstart", (e) => e.preventDefault());
  addEventListener("wheel", (e) => {
    if (K.writing()) return;
    e.preventDefault();
    const by = e.deltaY * (e.deltaMode ? 16 : 1);
    zoom(Math.exp(-Math.max(-60, Math.min(60, by)) * (e.ctrlKey ? 0.012 : 0.003)), e.clientX, e.clientY);
  }, { passive: false });
  // щипок на тачпаде: Safari шлёт его своими событиями, остальные — колесом с ctrl; на телефоне щипок уже посчитан указателями
  let pinch = 1;
  addEventListener("gesturestart", (e) => { e.preventDefault(); pinch = 1; }, { passive: false });
  addEventListener("gesturechange", (e) => { e.preventDefault(); if (!points.size) zoom(e.scale / pinch, e.clientX, e.clientY); pinch = e.scale; }, { passive: false });
  addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || K.writing()) return;
    if (e.key === "Enter" && stage.contains(e.target)) return e.preventDefault(), void e.target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    const f = e.key === "+" || e.key === "=" ? 1.5 : e.key === "-" ? 1 / 1.5 : 0;
    if (!f) return;
    const { W, H } = size(), r = lit?.e.getBoundingClientRect();
    zoom(f, r ? r.x + r.width / 2 : W / 2, r ? r.y + r.height / 2 : H / 2, 180);
  });
  addEventListener("resize", () => {
    if (!now || K.writing()) return;
    // узкое окно стало широким — лист другой: за ним на страницу
    if ((innerWidth < NARROW) !== now.narrow) return void show({ page: now.path, name: now.name });
    measure(now); set(now, hold(now, now.view)); moving();
  });

  addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== parent || !m) return;
    if (m.sb === "sheet") void show(m);
    // числа нового листа приходят раньше него самого: его слово self прежнему не достаётся
    else if (m.sb === "live") { live = m; if (now && now.key === asked) fill(); }
    else if (m.sb === "dark") root.style.colorScheme = m.on ? "dark" : "light";
  });
  /** Для снимка страницы (page.look): лист возят, а не листают. Экран 1 — как открылся; не вошёл целиком — дальше его куски слева направо и сверху вниз.
   *  Ответ — сколько экранов. */
  window.sb.turn = (n) => {
    if (!now) return 1;
    const { W, H } = size(), { k } = now.view, parts = (len, box) => Math.max(1, Math.ceil(len / box - 0.05)), cols = parts(now.w * k, W), all = cols * parts(now.h * k, H);
    if (n > 1 && all > 1) { set(now, hold(now, { x: -((n - 2) % cols) * W, y: -Math.floor((n - 2) / cols) * H, k })); moving(); }
    return all > 1 ? all + 1 : 1;
  };
  tell({ sb: "ready" });
})();
