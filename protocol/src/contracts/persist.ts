// Непрерывный режим: сессия с ключом persist работает до своего срока, ход сменяется отдыхом. Ключ документа, отдых и счёт строки — в session.ts.
import { Callsign, request, z } from "../define.ts";
import { Term } from "./workshop.ts";

/** Самый долгий отдых, мс. */
export const REST_MAX = 12 * 3_600_000;

export const sessionRest = request("session.rest", {
  owner: "host-persist", target: "session",
  tool: "Отдохнуть до часа — в непрерывном режиме. Бери, когда полезного сейчас нет: ожидание сборки, ответа, данных. Ход после этого закончи: отдых начнётся с его концом, в срок машина разбудит тебя сообщением. to — свой позывной; in — через сколько разбудить (15m, 3h), не дольше 12h; text — что проверить, проснувшись. Любое сообщение будит раньше. Новый вызов заменяет прежний. Не назвала отдых — машина разбудит через час. Ответ: until — час пробуждения. Отказы: not_persist — сессия не в непрерывном режиме; not_owner — отдых называет сама сессия.",
  example: { to: "site@laptop", in: "15m", text: "проверить, слит ли запрос #412" },
  input: z.object({ to: Callsign, in: Term, text: z.string().trim().min(1) }),
  /** until — час, когда машина разбудит, мс; дольше срока режима не бывает */
  output: z.object({ until: z.number() }),
});

/** Сводка непрерывного режима — для страницы: файл, который ведёт сама сессия. Сводки ещё нет — пустая строка. */
export const sessionSheet = request("session.sheet", {
  owner: "host-persist", target: "session", reads: true,
  input: z.object({ to: Callsign }),
  output: z.object({ text: z.string() }),
});
