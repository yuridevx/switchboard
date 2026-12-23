// Эталоны страницы записи: файл .md → HTML для человека. Источник свойств — закреплённые слова дизайна «Память проекта — папка в git»:
// «Служба читает файл из git и рисует страницу: заголовок, рисунок, короткие строки, пояснение над узлом по нажатию».
import { describe, expect, it } from "vitest";
import { page } from "./index.ts";

const HEAD = "---\nname: Очередь выкладки\ndescription: Как сборка проходит очередь\ntype: design\ntags: [код]\n---\n";
const FIGURE = `<svg viewBox="0 0 360 120" role="img">
  <g data-tip="Сборку ставит кодер; знак > подпись не ломает."><rect x="20" y="10" width="320" height="50"/><text x="180" y="40">постановка</text></g>
</svg>`;

describe("страница записи", () => {
  it("эталон 1 · каждая секция — блок с id своего имени, а без него — заголовка, начало записи — блок над ними: на блок ставят комментарий; рисунок как в файле", () => {
    const p = page(`${HEAD}\n# Очередь\n\nВводный абзац.\n\n## Путь сборки {#path held=code}\n\n${FIGURE}\n\nСборка идёт **по одной**.\n\n## Заметки "дня"\n\nЧерновик.\n`, "d-queue");
    expect(p.title).toBe("Очередь выкладки");
    expect(p.html).toContain("<title>Очередь выкладки</title>");
    // рисунок — байт в байт, пояснение узла остаётся в data-tip
    const lead = '<div data-block class="lead" id="lead">\n<h1>Очередь</h1>\n<p>Вводный абзац.</p>\n</div>';
    expect(p.html.slice(p.html.indexOf("<header>"), p.html.indexOf("</body>"))).toBe(`<header><h1>Очередь выкладки</h1><p>Как сборка проходит очередь</p></header>\n${lead}\n`
      + `<section data-block id="path">\n<h2>Путь сборки</h2>\n${FIGURE}\n<p>Сборка идёт <strong>по одной</strong>.</p>\n</section>\n`
      + `<section data-block id="Заметки &quot;дня&quot;">\n<h2>Заметки &quot;дня&quot;</h2>\n<p>Черновик.</p>\n</section>\n`);
    // в карточке одной секции и в миниатюре начала не видно
    expect(p.html).toContain(".sb-thumb .lead, .sb-only .lead { display: none; }");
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
    expect(page(`${HEAD}## Часть {#part}\n\n${figure}\n`, "d").html).toContain(figure);
  });

  it("эталон 2 · запись без секций — текст под заголовком одним блоком; файл без шапки — заголовком имя записи из пути", () => {
    const p = page("---\nname: Порт стенда\ndescription: Порт <первого> стенда\ntype: fact\ntags: []\n---\nСтенд слушает порт `8799`.\n\n- из журнала\n", "stand");
    expect(p.html.match(/data-block(?= )/g)).toHaveLength(1);
    expect(p.html).toContain("<p>Порт &lt;первого&gt; стенда</p>");
    expect(p.html).toContain("<p>Стенд слушает порт <code>8799</code>.</p>\n<ul>\n<li>из журнала</li>\n</ul>");
    expect(page("Просто текст.\n", "note-1").html).toContain("<h1>note-1</h1>");
  });
});
