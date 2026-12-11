// Эталоны страницы записи: файл .md → HTML для человека. Источник свойств — закреплённые слова дизайна «Память проекта — папка в git»:
// «Служба читает файл из git и рисует страницу: заголовок, рисунок, короткие строки, пояснение над узлом по нажатию, выноски закреплённого».
import { describe, expect, it } from "vitest";
import { page } from "./index.ts";

const HEAD = "---\nname: Очередь выкладки\ndescription: Как сборка проходит очередь\ntype: design\ntags: [код]\n---\n";
const FIGURE = `<svg viewBox="0 0 360 120" role="img">
  <g data-tip="Сборку ставит кодер; знак > подпись не ломает."><rect x="20" y="10" width="320" height="50"/><text x="180" y="40">постановка</text></g>
</svg>`;

describe("страница записи", () => {
  it("эталон 1 · запись с рисунком: секция со знаком — блок с именем части, рисунок как в файле; начало записи — над секциями открытым, рабочие секции ниже и свёрнуты", () => {
    const p = page(`${HEAD}\n# Очередь\n\nВводный абзац.\n\n## 🟡 Путь сборки {#path held=code}\n\n${FIGURE}\n\nСборка идёт **по одной**.\n\n## Заметки {#notes}\n\nЧерновик.\n`, "d-queue");
    expect(p.title).toBe("Очередь выкладки");
    expect(p.html).toContain("<title>Очередь выкладки</title>");
    expect(p.html).toContain("<h1>Очередь выкладки</h1><p>Как сборка проходит очередь</p>");
    // блок панели: data-block со своим id и именем части; рисунок — байт в байт, пояснение узла остаётся в data-tip
    expect(p.html).toContain(`<section data-block data-part="path" id="path">\n<h2>Путь сборки</h2>\n${FIGURE}\n<p>Сборка идёт <strong>по одной</strong>.</p>`);
    // рабочее — после блоков и свёрнуто; знаков и свойств заголовка на странице нет
    const work = p.html.slice(p.html.indexOf('<details class="work">'));
    expect(p.html.indexOf("</section>")).toBeLessThan(p.html.indexOf('<details class="work">'));
    // начало записи — под заголовком и над секциями, открытым; частью оно не становится; в свёрнутом его нет
    const lead = '<div class="lead">\n<h1>Очередь</h1>\n<p>Вводный абзац.</p>\n</div>';
    expect(p.html).toContain(`</header>\n${lead}\n<section data-block data-part="path"`);
    expect(work).not.toContain("Вводный абзац");
    // в карточке одной секции и в миниатюре начала не видно
    expect(p.html).toContain(".sb-thumb .lead, .sb-only .lead { display: none; }");
    expect(work).toContain('<h2 id="notes">Заметки</h2>\n<p>Черновик.</p>');
    expect(p.html).not.toMatch(/🟡|held=code|\{#/);
    // часть для панели: текст без разметки рисунка — пояснение узла строкой, подпись строкой
    expect(p.parts).toEqual([{ id: "path", title: "Путь сборки", state: "ask", text: "· Сборку ставит кодер; знак > подпись не ломает.\nпостановка\n\nСборка идёт **по одной**." }]);
  });

  // чьё: решение сессии дизайна 11 дек. — рисунки документов несут смысл цветом («должно», «сейчас», акцент); цвет числом в тёмной теме теряется
  it("страница даёт рисунку три цвета со смыслом — хорошо, плохо, акцент — для светлой и тёмной темы; рисунок, назвавший цвет по имени, стоит на странице как в файле", () => {
    const style = page(`${HEAD}Текст.\n`, "d").html;
    const [light, dark] = [/:root \{([^}]*)\}/.exec(style)![1]!, /prefers-color-scheme: dark\) \{ :root \{([^}]*)\}/.exec(style)![1]!];
    for (const name of ["--go", "--bad", "--blue"]) {
      const of = (css: string) => new RegExp(`${name}: (#[0-9a-f]{6});`).exec(css)?.[1];
      expect(of(light), name).toBeTruthy();
      expect(of(dark), name).toBeTruthy();
      expect(of(dark), name).not.toBe(of(light));
    }
    const figure = '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="none" stroke="var(--go)"/><text fill="var(--bad)">сейчас</text></svg>';
    expect(page(`${HEAD}## 🟡 Часть {#part}\n\n${figure}\n`, "d").html).toContain(figure);
  });

  it("эталон 2 · запись без рисунка и без секций со знаком: рабочий текст и есть страница — развёрнут, частей нет", () => {
    const p = page("---\nname: Порт стенда\ndescription: Порт <первого> стенда\ntype: fact\ntags: []\n---\nСтенд слушает порт `8799`.\n\n## Откуда\n\n- из журнала\n", "stand");
    expect(p.parts).toEqual([]);
    expect(p.html).not.toContain("<details");
    expect(p.html).not.toContain("data-part");
    expect(p.html).toContain("<p>Порт &lt;первого&gt; стенда</p>");
    expect(p.html).toContain("<p>Стенд слушает порт <code>8799</code>.</p>");
    expect(p.html).toContain("<h2>Откуда</h2>\n<ul>\n<li>из журнала</li>\n</ul>");
    // файл без шапки — заголовком имя записи из пути
    expect(page("Просто текст.\n", "note-1").html).toContain("<h1>note-1</h1>");
  });

  it("эталон 3 · запись закреплена целиком: один блок — вся запись под своим именем, состояние «закреплена»", () => {
    const p = page(`---\nname: Короткие ответы\ndescription: Отвечать коротко\ntype: feedback\ntags: []\nfixed: whole\n---\nОтвечай коротко.\n\n## Зачем\n\n${FIGURE}\n`, "short-answers");
    expect(p.parts).toEqual([{ id: "short-answers", title: "Короткие ответы", state: "ok", text: "Отвечай коротко.\n\n## Зачем\n\n  · Сборку ставит кодер; знак > подпись не ломает.\nпостановка" }]);
    expect(p.html.match(/<section data-block/g)).toHaveLength(1);
    expect(p.html).toContain(`<section data-block data-part="short-answers" id="short-answers">\n<h2>Короткие ответы</h2>\n<p>Отвечай коротко.</p>\n<h2>Зачем</h2>\n${FIGURE}\n</section>`);
    expect(p.html).not.toContain("<details");
  });

  it("эталон 4 · секция с «нарушена»: часть в состоянии «нарушена» с тем, что расходится; строки «нарушена» на страницу текстом не идут", () => {
    const p = page(`${HEAD}\n## 🔒 Очередь одна {#one held=code}\nнарушена: вторая очередь в builds — check@box\nнарушена: и третья — check@box\n\nОчередь выкладки одна.\n\n## 🔒 Целая {#ok}\n\nДержится.\n`, "d-queue");
    expect(p.parts).toEqual([
      { id: "one", title: "Очередь одна", state: "bad", note: "вторая очередь в builds — check@box; и третья — check@box", text: "Очередь выкладки одна." },
      { id: "ok", title: "Целая", state: "ok", text: "Держится." },
    ]);
    expect(p.html).toContain('<section data-block data-part="one" id="one">\n<h2>Очередь одна</h2>\n<p>Очередь выкладки одна.</p>\n</section>');
    expect(p.html).not.toContain("нарушена:");
  });
});
