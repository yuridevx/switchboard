// Договор памяти проекта в git: слово человека для записи памяти, сверка слова по ссылке и сигнал машины о новом коммите ветки.
// Формат записи, проверку и текст сообщения памяти знает проект памяти (@memory/core); здесь — только то, что ходит между частями флота.
import { Callsign, Done, request, z } from "../define.ts";
import { WordAt } from "./docs.ts";
import { Repo } from "./services.ts";

/** Принятое слово человека: кто сказал и его слова дословно. */
export const Said = z.object({ who: z.string(), words: z.string() });
export type Said = z.infer<typeof Said>;

/** Следующая запись памяти в этом ходе идёт по слову человека. Без ссылки — его сообщение взято в идущий ход (сверяет машина);
 *  at: session и id — его сообщение в разговоре другой сессии проекта (сверяет служба по истории флота). Слова в коммит берёт машина
 *  из сверенного сообщения. Слова нет или ссылка не сошлась — отказ no_word. */
export const memoryWord = request("memory.word", {
  owner: "host-memory", target: "session",
  tool: "Назвать слово человека для записи памяти: записи памяти до конца этого хода идут по его слову. Бери перед правкой закреплённого (секция 🔒, запись fixed: whole), когда человек сам сказал её сделать, и чтобы закрепить секцию, которой он сказал «да». Без слова такая правка получает отказ. to — твой позывной. Больше ничего — его сообщение взято в этот ход. Сказал он другой сессии проекта — at: {session, id}: её позывной и номер его сообщения в её разговоре (поле id входящей записи в session_history). Ответ: who и words — кто и что сказал; они дословно встанут в коммит. Отказы: no_word — сообщения человека в этом ходе нет или ссылка не сошлась с историей: предложи замену секцией 🟡 — она будет ждать слова; no_memory — сессия не на памяти проекта.",
  example: { to: "design@server" },
  input: z.object({ to: Callsign, at: WordAt.optional() }),
  output: Said,
});

/** Сверка слова человека по ссылке на его сообщение: запись разговора сессии session с номером id в истории флота, сессия — в проекте
 *  project. Кто и что сказал — из записи. Не сошлось — отказ no_word. Зовёт машина, которая судит запись. */
export const talkWord = request("talk.word", {
  owner: "analytics", target: "service", machineOnly: true, reads: true,
  input: z.object({ project: z.string().min(1), at: WordAt }),
  output: Said,
});

/** Секция в исходе проверки записи: файл (путь от корня репозитория), имя и заголовок. */
const Mark = z.object({ path: z.string(), name: z.string(), title: z.string(), held: z.string().optional() });
/** Машина отправила в ветку памяти новый коммит: служба шлёт машинам флота кадр «изменилось» вида memory — они получают ветку.
 *  Исход проверки записи едет тут же: что закреплено и снято словом человека, что ждёт слова, что названо нарушенным, —
 *  из него служба делает события фабрики. Номера коммита служба не хранит. */
export const memoryPushed = request("memory.pushed", {
  owner: "github", target: "service", machineOnly: true,
  input: z.object({
    repo: Repo, commit: z.string().min(1), base: z.string().min(1), project: z.string().min(1), by: Callsign, word: Said.optional(),
    paths: z.array(z.string()), fixed: z.array(Mark), dropped: z.array(Mark), asked: z.array(Mark), broken: z.array(Mark.extend({ broken: z.array(z.string()) })),
  }),
  output: Done,
});
