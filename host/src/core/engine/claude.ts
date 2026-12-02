// Движок Claude Code: сообщения процесса → записи разговора, живые куски ленты и строки журнала о бедах.
// Записи и куски строит общий переводчик Claude Code из договора; здесь — то, что знает только машина: таблица бед, строка о запуске процесса и режим разрешений.
import { claudeTranslator as translate, type EngineRecord, type Live } from "@sb/protocol";
import { MODES } from "../flags.ts";
import { troubles, type Line } from "./troubles.ts";

/** Что одно сообщение SDK дало флоту: записи разговора, живые куски ленты и строки журнала машины. */
export type Step = { records: EngineRecord[]; live: Live[]; lines: Line[] };

/** Переводчик одного процесса сессии. sent — номера сообщений, которые ядро само положило во ввод: их запись ведёт ядро. now — часы машины. */
export function claudeTranslator(sent: (id: string) => boolean, now: () => number) {
  const t = translate(sent, now);
  /** init приходит на каждый ход: строка о процессе — один раз на процесс */
  let inited = false;
  return {
    /** Ядро прервало ход: его конец — «прерван», а не ошибка. */
    interrupt: (): void => t.interrupt(),
    step(m: any): Step {
      const init = m?.type === "system" && m.subtype === "init";
      // init приходит на каждый ход: строка о процессе и беды его запуска — один раз на процесс
      const lines = !m || typeof m !== "object" || (init && inited) ? [] : troubles(m);
      if (init && !inited) {
        inited = true;
        lines.unshift({ level: "info", msg: "sdk.init", why: `claude ${m.claude_code_version} · ${m.model} · ${m.cwd} · ${m.permissionMode}` });
      }
      const { records, live } = t.step(m);
      // режим сменили в самой сессии: имя режима — как в документе сессии
      const mode = typeof m?.permissionMode === "string" && !m.isReplay ? Object.keys(MODES).find((name) => MODES[name] === m.permissionMode) : undefined;
      return { records, live: mode ? [{ t: "mode", mode }, ...live] : live, lines };
    },
  };
}
export type Translator = ReturnType<typeof claudeTranslator>;
