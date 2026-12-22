// Непрерывный режим: сессия с ключом persist работает до своего срока, ход сменяется отдыхом. Ключ документа, отдых и счёт строки — в session.ts.
import { Callsign, request, z } from "../define.ts";
import { CheckDef, Term } from "./workshop.ts";

/** Самый долгий отдых, мс. */
export const REST_MAX = 12 * 3_600_000;

/** Что разбудит раньше часа: команда на машине сессии, в её папке, — код 0 будит, 75 — «рано», спросят снова через every, иначе проверка сломана и
 *  тоже будит; либо число книги проекта, когда оно перейдёт цель — в любую сторону. */
export const RestWhen = z.union([CheckDef.omit({ at: true, cwd: true }).extend({ every: Term }), z.strictObject({ number: z.string().min(1) })]);
export type RestWhen = z.infer<typeof RestWhen>;

export const sessionRest = request("session.rest", {
  owner: "host-persist", target: "session",
  tool: "Отдохнуть до часа — в непрерывном режиме. Бери, когда ждёшь того, что наступит без тебя: сборка, выкладка, ответ, данные, — или сторожишь то, что может сломаться. Кончились цели на одной ступени — не повод: переходи на следующую. Ход после этого закончи: отдых начнётся с его концом, в срок машина разбудит тебя сообщением. to — свой позывной; in — через сколько разбудить (15m, 3h), не дольше 12h; text — чего ждёшь и что сделаешь, проснувшись. when — что разбудит раньше часа, одно из двух: {run, for, every, title} — команда на твоей машине в твоей папке, её спрашивают раз в every: код 0 — разбудит, 75 — «рано», другой — проверка сломана, разбудит с выводом; {number} — число книги метрик проекта: разбудит, когда оно уйдёт от цели или вернётся в неё. Любое сообщение будит раньше. Новый вызов заменяет прежний. Не назвала отдых — машина разбудит через час. Ответ: until — час пробуждения. Отказы: not_persist — сессия не в непрерывном режиме; not_self — отдых называет сама сессия; no_number — такого числа в книге проекта нет.",
  example: { to: "site@laptop", in: "2h", text: "слить следующий кусок", when: { run: "gh pr view 412 --json state -q .state | grep -q MERGED || exit 75", for: "30s", every: "5m", title: "запрос #412 слит" } },
  input: z.object({ to: Callsign, in: Term, text: z.string().trim().min(1), when: RestWhen.optional() }),
  /** until — час, когда машина разбудит, мс; дольше срока режима не бывает */
  output: z.object({ until: z.number() }),
});

/** Сводка непрерывного режима — для страницы: файл, который ведёт сама сессия. Сводки ещё нет — пустая строка. */
export const sessionSheet = request("session.sheet", {
  owner: "host-persist", target: "session", reads: true,
  input: z.object({ to: Callsign }),
  output: z.object({ text: z.string() }),
});
