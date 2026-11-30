// Заглушка служб для страниц-образцов прототипа: за сайт (/_sb/db, /_sb/submit) и за службу документов (/_sb/parts) отвечает мок
// флота в пульте — страница в рамке спрашивает его сообщениями окна. Комментарии человека и метки «прочитано» лежат у него
// в «базе сайта»: они переживают переход между страницами, а пульт видит комментарии все и отправляет сессии разом. У базы
// настоящего сайта страницы в ключе комментариев и меток ещё нет — здесь её к каждому запросу подставляет эта заглушка.
// Без пульта (страница открыта сама) комментарии и метки — в памяти, частей нет.
// Страница задаёт window.sbPage = { site, page, place, title } до этого скрипта; page — имя документа.
// Часть документа, которой страница не дала своего элемента, встаёт карточкой в конце страницы (блок #parts): у настоящей страницы
// каждую часть рисует агент — здесь за него эта заглушка. Блок, которого человек ещё не видел, несёт data-chg и стоит жёлтым.
// В рамке пульта страница не повторяет свой заголовок (он стоит в пульте); thumb=1 в адресе — страница показана миниатюрой.
(() => {
  const P = window.sbPage ?? { site: "bot" };
  // имя страницы — из её адреса, если она сама его не назвала
  P.page ??= new URLSearchParams(location.search).get("page") ?? P.title ?? location.pathname;
  const framed = parent !== window, thumb = new URLSearchParams(location.search).get("thumb") === "1";
  if (framed) document.documentElement.classList.add("framed");
  if (thumb) document.documentElement.classList.add("thumb");
  window.sbSite = { name: P.site, comments: !thumb, marks: !thumb, thumb, commit: "9f3c2ab" };
  const style = document.createElement("style");
  style.textContent = `
#parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 10px; }
#parts[hidden] { display: none; }
.pcard { border: 1px solid var(--line); border-radius: 10px; padding: 11px 13px 11px 15px; font-weight: 600; line-height: 1.35; background: var(--card); }
.thumb body:not(.cards) #parts { display: none; }
.thumb .pcard { font-size: 26px; padding: 22px 26px; border-radius: 16px; }
.thumb #parts { gap: 18px; grid-template-columns: 1fr 1fr; }`;
  document.head.append(style);
  // блок для частей без своего элемента стоит с самого начала: панель сайта знает его как блок страницы
  const box = document.createElement("section");
  box.id = "parts"; box.dataset.block = ""; box.hidden = true;
  (document.querySelector("main") ?? document.body).append(box);

  // без пульта: база сайта в памяти
  const comments = [], marks = new Map();
  let seq = 0, ticket = 0, asks = 0;
  const run = (sql, a) => {
    if (/^INSERT INTO sb_comments/.test(sql)) return comments.push({ id: ++seq, block: a[0], el: a[1], label: a[2], quote: a[3], text: a[4], at: a[5], ticket: null, reply: null }), [];
    if (/^DELETE FROM sb_comments/.test(sql)) return comments.splice(comments.findIndex((c) => c.id === a[0] && !c.ticket), 1), [];
    if (/^SELECT id, block/.test(sql)) return comments.map((c) => ({ ...c }));
    if (/^SELECT block, seen/.test(sql)) return [...marks].map(([block, seen]) => ({ block, seen }));
    if (/^DELETE FROM sb_marks/.test(sql)) return marks.delete(a[0]), [];
    if (/^INSERT INTO sb_marks/.test(sql)) return marks.set(a[0], a[1]), [];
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
  /** Части документа, которым страница не дала своего элемента, — карточками в конце. rev — номер перерисовки: блок с новой
   *  частью жёлтый, пока человек не отметил его прочитанным. */
  const drawOwn = async () => {
    const { rows = [], rev = 0 } = await ask({ own: true });
    const drawn = new Set([...document.querySelectorAll("[data-part]")].filter((e) => !box.contains(e)).map((e) => e.dataset.part));
    const rest = rows.filter((r) => !drawn.has(r.id));
    box.hidden = !rest.length;
    box.innerHTML = rest.map((r) => `<div class="pcard" data-part="${esc(r.id)}">${esc(r.text)}</div>`).join("");
    if (rev) box.dataset.chg = "rev-" + rev; else delete box.dataset.chg;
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
      // блок, о котором база ничего не знает, человек уже видел: жёлтым стоит только то, что агент поменял после
      if (/^SELECT block, seen/.test(sql)) for (const b of document.querySelectorAll("[data-block][id]")) if (!rows.some((r) => r.block === b.id)) rows.push({ block: b.id, seen: "[]" });
      return json({ rows });
    }
    // части на странице — у службы документов: слова, состояние, документ, где показана, что отклонено
    if (path === "/_sb/parts") { const { sbReply: _n, ...answer } = await ask({ ids: JSON.parse(init.body).ids }); return json(answer); }
    if (path === "/_sb/submit") {
      const drafts = comments.filter((c) => !c.ticket);
      const id = "t-" + (131 + ticket++);
      for (const c of drafts) c.ticket = id;
      return json({ ticket: id });
    }
    return real(path, init);
  };
})();
