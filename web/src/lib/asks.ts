// Чего просит страница у флота — словами человека: ими полоса отказов называет чтение, которое не прошло, а тост — действие, которое не вышло.
// Запрос без слова здесь не соберётся: чтения и действия страницы принимают только имена этого словаря, ключ кэша чтений начинается с такого же.
import { KIND_WORD, nameOfRow, type RequestDef, type SdkMethod } from "@sb/protocol";
import { machineOfCall, useFleet } from "../store/fleet.ts";

const ASKS = {
  // сессии
  answer: "ответ на вопрос", message: "сообщение", "message.cancel": "отмена сообщения", "session.call": "просьба к сессии", "session.history": "разговор", "session.open": "открытие сессии", "session.read": "отметка о прочитанном",
  "session.remove": "удаление сессии", "session.rewind": "откат разговора", "session.sheet": "сводка сессии", "session.start": "запуск сессии", "session.stop": "остановка сессии", "session.update": "правка сессии",
  "memory.skills": "список скилов", "talk.find": "поиск по архиву", "points.list": "точки архива", "points.stats": "размер архива", "points.save": "сохранение в архив",
  // проект
  "people.list": "список людей и проектов", "project.set": "правка проекта", "project.remove": "удаление проекта", "workshop.get": "настройка мастерской", "workshop.pause": "пауза мастерской", "board.get": "доски", "board.do": "действие с тикетом", "yard.get": "цели и дела", "yard.do": "действие с делом",
  "book.get": "книга метрик", "book.history": "история чисел", "work.dictionary": "словарь тегов", "use.get": "счёт использования",
  "memory.book": "записи проекта", "memory.text": "текст записи", "memory.log": "история записей", "memory.grep": "поиск по записям", "memory.md": "текст записи", "files.bytes": "файл", "site.get": "сайт проекта", "site.db": "комментарии сайта", "sites.fresh": "свежие сайты",
  "secret.list": "сейф проекта", "secret.put": "запись в сейф", "secret.deny": "отказ дать секрет", "secret.remove": "удаление из сейфа",
  // флот
  "machine.dirs": "папки машины", "machine.journal": "журнал машины", "keeper.state": "состояние машины", "part.restart": "перезапуск службы машины", "builds.list": "список выпусков", "builds.keeper": "команда установки",
  "hire.get": "заказанные компьютеры", "hire.order": "заказ компьютера", "hire.release": "снятие компьютера", "ledger.read": "журнал флота", "log.query": "журнал", "analytics.query": "расход", "analytics.state": "состояние аналитики",
  "obs.health": "здоровье частей", "obs.recent": "последние события", "obs.series": "график", "obs.stats": "числа наблюдения",
  // аккаунты и ключи
  "keys.list": "список аккаунтов", "keys.models": "список моделей", "keys.set": "запись аккаунта", "keys.remove": "удаление аккаунта", "keys.fresh": "сверка лимитов", "keys.pool": "правка пула", "keys.route": "аккаунты проекта",
  "strategy.get": "план ресурсов", "page.look": "снимок страницы", "strategy.set": "правка плана", "strategy.bill": "запись счёта", "prices.get": "цены моделей", "prices.set": "запись цен", "rewrite.get": "правила замены", "rewrite.set": "запись правил замены", "rules.test": "проверка правила",
  // настройки
  "prefs.get": "ваши настройки", "prefs.set": "запись настройки", "alerts.get": "правила уведомлений", "alerts.set": "запись правил уведомлений", "reach.bot": "бот Telegram", "reach.telegram": "привязка Telegram", "reach.devices": "устройства уведомлений", "reach.remove": "отписка устройства",
  "github.app": "приложение GitHub", "github.setup": "подключение GitHub", "repos.get": "список репозиториев", "repos.set": "запись репозиториев",
  passes: "список пропусков", invite: "приглашение", revoke: "отзыв пропуска", "people.set": "правка человека", "people.remove": "удаление человека",
} as const satisfies Record<string, string>;
export type AskName = keyof typeof ASKS;
/** Запрос, у которого есть слово: другого чтения и действия у страницы нет. */
export type Asked = RequestDef<any, any, AskName>;
declare module "@tanstack/react-query" { interface Register { queryKey: readonly [AskName, ...unknown[]] } }

/** Просьба к живой сессии — по методу. */
const CALLS: Record<SdkMethod, string> = {
  interrupt: "остановка хода", compact: "сжатие разговора", restart: "перезапуск сессии", mcpToggle: "переключение сервера инструментов", mcpReconnect: "переподключение сервера инструментов", mcpAuthenticate: "вход на сервер инструментов",
  tasks: "перевод в фон", taskStop: "остановка фоновой работы", taskOutput: "вывод фоновой работы", contextUsage: "занятость контекста", mcpStatus: "серверы инструментов", permissionRules: "правила разрешений", hooks: "хуки", agents: "список агентов", commands: "список команд", status: "состояние программы", sideQuestion: "вопрос сбоку",
};

/** Чего просили и у кого: «список моделей xai», «запуск сессии · Имя сессии». */
export function askSays(name: AskName, input: unknown): string {
  const { to, method, name: which } = (input ?? {}) as { to?: unknown; method?: SdkMethod; name?: string };
  const what = name === "session.call" && method ? CALLS[method] : name === "keys.models" && which ? `${ASKS[name]} ${KIND_WORD[which as keyof typeof KIND_WORD] ?? which}` : ASKS[name];
  return typeof to === "string" ? `${what} · ${whom(to)}` : what;
}
/** Адресат: сессия — именем, как в списке; машина и её служба — именем машины. */
const whom = (to: string): string => {
  const row = useFleet.getState().sessions[to];
  return row ? nameOfRow(row) : /^(\.\w+)?@/.test(to) ? machineOfCall(to) : to;
};
