// Заглушка служб для страниц-образцов прототипа: за сайт (/_sb/db, /_sb/submit) отвечает мок
// флота в пульте — страница в рамке спрашивает его сообщениями окна. Комментарии человека лежат у него
// в «базе сайта»: они переживают переход между страницами, а пульт видит комментарии все и отправляет сессии разом. У базы
// настоящего сайта страницы в ключе комментариев ещё нет — здесь её к каждому запросу подставляет эта заглушка.
// Данные частей страница несёт в себе (script#sb-parts), как настоящая страница записи: заглушка кладёт их из ответа мока.
// Без пульта (страница открыта сама) комментарии — в памяти, частей нет.
// Страница задаёт window.sbPage = { site, page, place, title } до этого скрипта; page — имя документа.
// Часть документа, которой страница не дала своего элемента, встаёт карточкой в конце страницы (блок #parts): у настоящей страницы
// каждую часть рисует агент — здесь за него эта заглушка.
// В рамке пульта страница не повторяет свой заголовок (он стоит в пульте); thumb=1 в адресе — страница показана миниатюрой.
(() => {
  const P = window.sbPage ?? { site: "bot" };
  // имя страницы — из её адреса, если она сама его не назвала
  P.page ??= new URLSearchParams(location.search).get("page") ?? P.title ?? location.pathname;
  const framed = parent !== window, thumb = new URLSearchParams(location.search).get("thumb") === "1";
  if (framed) document.documentElement.classList.add("framed");
  if (thumb) document.documentElement.classList.add("thumb");
  window.sbSite = { name: P.site, comments: !thumb, marks: false, thumb, commit: "9f3c2ab" };
  const style = document.createElement("style");
  style.textContent = `
#parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 10px; }
#parts[hidden] { display: none; }
.pcard { border: 1px solid var(--line); border-radius: 10px; padding: 11px 13px 11px 15px; font-weight: 600; line-height: 1.35; background: var(--card); }
.pcard h3 { margin: 0; font: inherit; }
.ppic { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 12px; font-weight: 400; }
.ppic div { display: flex; gap: 10px; align-items: flex-start; border: 1.5px solid var(--line); border-radius: 10px; padding: 12px 14px; background: var(--bg); }
.ppic b { flex: none; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-size: 14px; }
.ppic .pno { border-color: color-mix(in srgb, var(--bad) 45%, var(--line)); } .ppic .pno b { background: var(--bad); }
.ppic .pyes { border-color: color-mix(in srgb, var(--good) 45%, var(--line)); } .ppic .pyes b { background: var(--good); }
.thumb .ppic { display: none; }
@media (max-width: 480px) { .ppic { grid-template-columns: 1fr; } }
.thumb body:not(.cards) #parts { display: none; }
.thumb .pcard { font-size: 26px; padding: 22px 26px; border-radius: 16px; }
.thumb #parts { gap: 18px; grid-template-columns: 1fr 1fr; }`;
  document.head.append(style);
  // блок для частей без своего элемента стоит с самого начала: панель сайта знает его как блок страницы
  const box = document.createElement("section");
  box.id = "parts"; box.dataset.block = ""; box.hidden = true;
  (document.querySelector("main") ?? document.body).append(box);

  // без пульта: база сайта в памяти
  const comments = [];
  let seq = 0, ticket = 0, asks = 0;
  const run = (sql, a) => {
    if (/^INSERT INTO sb_comments/.test(sql)) return comments.push({ id: ++seq, block: a[0], el: a[1], label: a[2], quote: a[3], text: a[4], at: a[5], ticket: null, reply: null }), [];
    if (/^DELETE FROM sb_comments/.test(sql)) return comments.splice(comments.findIndex((c) => c.id === a[0] && !c.ticket), 1), [];
    if (/^SELECT id, block/.test(sql)) return comments.map((c) => ({ ...c }));
    throw new Error("заглушка базы не знает запроса: " + sql.slice(0, 40));
  };
  /** Вопрос пульту: ответ придёт сообщением с тем же номером. Без пульта (страница открыта сама) частей нет. */
  const ask = (body) => new Promise((done) => {
    if (!framed) return done({ rows: [] });
    const n = ++asks;
    const on = (e) => { if (e.data?.sbReply === n) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    parent.postMessage({ sbAsk: n, site: P.site, page: P.page, place: P.place, ...body }, "*");
  });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // образец записи (record.html) данные частей уже принёс
  const data = document.getElementById("sb-parts") ? null : document.createElement("script");
  if (data) { data.type = "application/json"; data.id = "sb-parts"; data.textContent = JSON.stringify({ rows: [] }); document.body.append(data); }
  /** Части документа, которым страница не дала своего элемента, — карточками в конце; данные всех частей страницы — в ней самой. */
  const drawOwn = async () => {
    const { rows = [] } = await ask({ own: true });
    const drawn = new Set([...document.querySelectorAll("[data-part]")].filter((e) => !box.contains(e)).map((e) => e.dataset.part));
    const rest = rows.filter((r) => !drawn.has(r.id));
    box.hidden = !rest.length;
    // секция, которую агент перерисовал, несёт рисунок: слева — как нельзя, справа — как надо
    const pic = (p) => (p ? `<div class="ppic"><div class="pno"><b>✕</b><span>${esc(p[0])}</span></div><div class="pyes"><b>✓</b><span>${esc(p[1])}</span></div></div>` : "");
    box.innerHTML = rest.map((r) => `<div class="pcard" data-part="${esc(r.id)}"><h3>${esc(r.text)}</h3>${pic(r.pic)}</div>`).join("");
    if (data) {
      const { rows: all = [], own } = await ask({ ids: [...new Set([...document.querySelectorAll("[data-part]")].map((e) => e.dataset.part))] });
      data.textContent = JSON.stringify({ rows: all, own });
    }
    window.sb?.fresh?.();
  };
  if (framed) {
    void drawOwn();
    addEventListener("message", (e) => { if (e.source === parent && e.data?.sb === "fresh") void drawOwn(); });
  }
  const real = window.fetch.bind(window);
  const json = (body) => new Response(JSON.stringify(body));
  window.fetch = async (path, init) => {
    if (path === "/_sb/db") {
      const { sql, params } = JSON.parse(init.body);
      if (!framed) return json({ rows: run(sql, params ?? []) });
      // база сайта — у мока флота
      const rows = (await ask({ db: { sql, params: params ?? [] } })).rows ?? [];
      return json({ rows });
    }
    if (path === "/_sb/submit") {
      const drafts = comments.filter((c) => !c.ticket);
      const id = "t-" + (131 + ticket++);
      for (const c of drafts) c.ticket = id;
      return json({ ticket: id });
    }
    return real(path, init);
  };
})();
