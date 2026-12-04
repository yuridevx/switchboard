// Вывод go test -json по ходу: go test отдаёт события сразу, а текстом при нескольких пакетах копит вывод до конца пакета.
// В журнал идут строки вывода тестов — те же, что у go test -v; по событиям ведётся, какие тесты упали и какие начались и не кончились:
// зависший тест назван в журнале до того, как команду или работу CI снимет предел.

/** Разбор одного прогона go test -json. */
export function goTest() {
  const running = new Set();
  const failed = [];
  return {
    /** Строка вывода команды → текст в журнал; строка не событие (ошибка самой команды go) идёт как есть. */
    line(l) {
      let e;
      try {
        e = JSON.parse(l);
      } catch {
        return l + "\n";
      }
      if (e.Test && e.Action === "run") running.add(e.Test);
      if (e.Test && ["pass", "fail", "skip"].includes(e.Action)) running.delete(e.Test);
      if (e.Test && e.Action === "fail") failed.push(e.Test);
      return e.Output ?? "";
    },
    /** Итог сбоя: упавшие тесты и тесты без конца — их вывод выше в журнале. */
    summary() {
      return [failed.length ? `упали: ${failed.join(", ")}` : "", running.size ? `не кончились: ${[...running].join(", ")}` : ""].filter(Boolean).join("\n");
    },
  };
}
