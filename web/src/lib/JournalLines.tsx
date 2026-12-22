// Журнал машины на экранах: строка и чтение назад — одни у вкладки «Журнал» сессии, экрана машины и «Наблюдения».
import { type InputOf, machineJournal, type OutputOf } from "@sb/protocol";
import { Text } from "@mantine/core";
import { partWord } from "../common.tsx";
import { journalWord } from "./journal.ts";
import { usePages } from "./pages.ts";
import { hhmm } from "./time.ts";

/** Строки журнала: час, часть, слова; цвет — у предупреждения и ошибки. own — журнал одной сессии: её позывной в строках не повторяется. */
export const JournalLines = ({ lines, own }: { lines: OutputOf<typeof machineJournal>["lines"]; own?: boolean }) => (
  <div>
    {lines.map((l, i) => <Text key={i} size="xs" className="mono" c={l.level === "error" ? "red" : l.level === "warn" ? "orange" : undefined} style={{ overflowWrap: "anywhere", padding: "2px 0" }}>{hhmm(l.t)} {partWord(l.part)} · {journalWord(own ? { ...l, callsign: undefined } : l)}</Text>)}
  </div>
);

/** Журнал машины страницами назад; input: null — машина не выбрана. */
export function useJournal(input: InputOf<typeof machineJournal> | null) {
  const j = usePages(machineJournal, input, (r) => (r.cut && r.lines.length ? { before: r.lines.at(-1)!.t } : undefined));
  return { ...j, lines: j.pages.flatMap((r) => r.lines) };
}
