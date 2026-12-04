// Определение фабрики второго проекта коробки — «очередь»: пост на две сессии, пост на одну, пост «по предмету», пост-надзиратель и вход с адресом. Его несёт тот же репозиторий
// кусочков, в папке кусочка (queue/factory.json): один репозиторий ролей держит определения двух проектов. Применяет и гоняет живая проверка
// «очередь поста» (tools/fleet/live-queue.ts). Рядом, в папке queue-one, — то же определение с постом на одну сессию: шаг «уборка сессии»
// применяет его и возвращает первое. В репозиторий проверка не пишет: его в то же время правят соседние проверки.

import { say, tool, turn } from "../fleet/turn.mjs";
import { REPO } from "./github.mjs";

/** Проект, папка кусочка с его определением, пост на две сессии, пост на одну и правило входа с адресом. */
export const PROJECT = "queue", FOLDER = "queue", FOLDER_ONE = "queue-one", PAIR = "pair", DESK = "desk", GATE = "gate";
/** Пост «по предмету» и пост-надзиратель: ему правило stop отдаёт тикеты, вставшие от платформы. */
// имя не «watch»: так зовётся пост первого проекта коробки (tools/box/factory.mjs) на той же машине — сессии постов спорили бы за позывной
export const LANE = "lane", WATCH = "warden";
/** Постов в определении. */
export const POSTS = 4;
/** Сессий у поста PAIR. */
export const PAIR_SIZE = 2;

/** Файл определения: папки сессий — в папке коробки, уходят вместе с ней. Всё — на первой машине: проверка идёт на тихой дорожке. */
export function definition({ state, key, model, machines }, size = PAIR_SIZE) {
  const dir = state.replaceAll("\\", "/");
  const at = "@" + machines[0];
  return {
    project: PROJECT,
    posts: {
      [PAIR]: { title: "Двое", at, cwd: dir + "/pair", key, model, for: "5m", size },
      // «Стол» сдаёт работу PR в репозиторий коробки: «сдал» с PR в заметке ждёт слияния
      [DESK]: { title: "Стол", at, cwd: dir + "/desk", key, model, for: "5m", pr: REPO },
      [LANE]: { title: "Полоса", at, cwd: dir + "/lane", key, model, for: "5m", context: "thread" },
      [WATCH]: { title: "Надзиратель", at, cwd: dir + "/warden", key, model, for: "5m", context: "fresh" },
    },
    on: [
      { name: GATE, hook: true, to: DESK, title: "Событие проверки очереди" },
      // надзиратель коробки свой тикет сразу сдаёт: вставший возвращает проверка — от имени человека
      { name: "stop", to: WATCH, title: "Тикет встал", text: turn(tool("mcp__fleet__ticket_set", { ticket: "{id}", verdict: "done", note: "разобрано" }), say("разобрано")) },
    ],
  };
}
