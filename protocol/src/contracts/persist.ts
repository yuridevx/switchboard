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
  owner: "host-persist", target: "session", hidden: ["to"],
  tool: "Отдохнуть до часа — в непрерывном режиме. Бери, когда ждёшь того, что наступит без тебя (сборка, выкладка, ответ, данные), или сторожишь то, что может сломаться. Кончились цели на одной ступени — не повод: переходи на следующую. Ход после этого закончи: отдых начнётся с его концом. to — свой позывной; in — через сколько разбудить (15m, 3h), не дольше 12h; text — чего ждёшь и что сделаешь, проснувшись. when — что разбудит раньше, одно из двух: {run, for, every, title} — команда на твоей машине в твоей папке раз в every: код 0 — разбудит, 75 — «рано», другой — проверка сломана, разбудит с выводом; {number} — число книги проекта: разбудит, когда уйдёт от цели или вернётся в неё. Любое сообщение будит раньше. Новый вызов заменяет прежний; отдых не назван — разбудят через час. Отказы: not_persist — сессия не в непрерывном режиме; not_self — отдых называет сама сессия; no_number — такого числа в книге нет.",
  example: { to: "site@laptop", in: "2h", text: "слить следующий кусок", when: { run: "gh pr view 412 --json state -q .state | grep -q MERGED || exit 75", for: "30s", every: "5m", title: "запрос #412 слит" } },
  input: z.object({ to: Callsign, in: Term, text: z.string().trim().min(1), when: RestWhen.optional() }),
  /** until — час, когда машина разбудит, мс; дольше срока режима не бывает */
  output: z.object({ until: z.number() }),
});

/** Сводка непрерывного режима — файл, который ведёт сама сессия: читают страница и другие сессии. Сводки ещё нет — пустая строка. Живёт, пока сессию не убрали,
 *  и после снятия режима. */
export const sessionSheet = request("session.sheet", {
  owner: "host-persist", target: "session", reads: true,
  tool: "Прочитать сводку сессии непрерывного режима: к чему она пришла, что сделано, что не сработало, что дальше. Бери раньше, чем спрашивать её письмом или читать разговор. У кого сводка есть — sheet: true в fleet_list. Ведёт её сама сессия. Ответ: text; пусто — ещё не написана. Отказы: not_persist — сводки у сессии нет; offline — её машина без связи: разговор читает session_history.",
  example: { to: "site@laptop" },
  input: z.object({ to: Callsign }),
  output: z.object({ text: z.string() }),
});
