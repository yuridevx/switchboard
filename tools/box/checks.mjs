// Определение фабрики четвёртого проекта коробки — «проверяющие»: пост-автор, пост-проверяющий и правило входа с событием работы
// «документ положен». Лежит в папке кусочка того же репозитория (checks/factory.json); применяет и гоняет живая проверка
// «проверяющие» (tools/fleet/live-checkers.mjs). Шаги сессий — сценарии хода: автор пишет файл страницы, кладёт документ и сдаёт
// тикет; проверяющий ждёт ворот проверки и сдаёт тикет проверки с замечанием.
import { say, tool, turn } from "../fleet/turn.mjs";

/** Проект, папка кусочка с его определением, пост автора, пост проверяющего, правило-проверка, вид документа и сам документ. */
export const PROJECT = "checks", FOLDER = "checks", WRITER = "writer", CHECKER = "checker", RULE = "card", KIND = "design", DOC = "checked";
/** Замечание, которым проверяющий сдаёт тикет проверки. */
export const PROBLEM = { at: "секция «Суть»", text: "смысл остался в тексте — нарисуй его: владелец смотрит рисунок" };

const page = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Проверяемый дизайн</title><meta name="description" content="Страница, которую читает проверяющий"><meta name="doc-place" content=""><meta name="doc-kind" content="${KIND}"></head><body><main><section id="gist" data-block><h2>Суть</h2><p>Длинный текст вместо рисунка.</p></section></main></body></html>`;

/** Правило, которым проверка даёт автору работу: его зовут по имени. */
export const WRITE = "write";
/** Папки сессий постов в папке коробки и файл-ворота проверяющего: он сдаёт тикет проверки, когда проверка положила этот файл,
 *  и убирает его — так порядок «сначала „сдал“ автора, потом ответ проверяющего» держит проверка, а не скорость сессий. */
export const dirs = (state) => { const dir = state.replaceAll("\\", "/"); return { writer: dir + "/writer", checker: dir + "/checker", gate: dir + "/checker/go" }; };

/** Файл определения: всё на первой машине — проверка идёт на тихой дорожке. Автор одним ходом пишет файл страницы, кладёт документ
 *  и сдаёт тикет; {id} — номер тикета. */
export function definition({ state, key, model, machines }) {
  const d = dirs(state), at = "@" + machines[0];
  const wait = `node -e "const fs=require('fs');(function w(){if(fs.existsSync('${d.gate}')){fs.unlinkSync('${d.gate}');console.log('иди')}else setTimeout(w,200)})()"`;
  return {
    project: PROJECT,
    posts: {
      [WRITER]: { title: "Автор", at, cwd: d.writer, key, model, for: "5m" },
      [CHECKER]: { title: "Проверяющий", at, cwd: d.checker, key, model, for: "5m" },
    },
    on: [
      { name: WRITE, to: WRITER, title: "Положить документ", text: turn(
        tool("Write", { file_path: `${d.writer}/${DOC}.html`, content: page }),
        tool("mcp__fleet__doc_put", { to: `${WRITER}@${machines[0]}`, path: `${DOC}.html`, why: "версия для проверки" }),
        tool("mcp__fleet__ticket_set", { ticket: "{id}", verdict: "done", note: "документ положен" }),
        say("сдано"),
      ) },
      { name: RULE, when: "doc", kinds: [KIND], posts: [WRITER], to: CHECKER, title: "Сверка страницы", text: turn(tool("Bash", { command: wait }), tool("mcp__fleet__ticket_set", { ticket: "{id}", verdict: "done", problems: [PROBLEM] }), say("замечание отдано")) },
    ],
    kinds: [{ name: KIND, title: "Дизайны", one: "дизайн", about: "Решение до кода" }],
  };
}
