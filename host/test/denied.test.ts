// Эталоны записи результата инструмента у движка Claude: отказ человека — отметкой ответа о его решении, а не по тексту результата;
// прочитанный файл — без номеров строк Claude Code, вывод команды — дословно.
// Источник — дизайн «Договор: три формы», блок 3 (решение совета: «делай»): страница слов харнеса в тексте результата не узнаёт.
import { denialOf } from "@sb/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { callEnd, probe, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
/** Слова, которыми Claude Code называет модели отказ человека. */
const REFUSAL = "The user doesn't want to proceed with this tool use.";
const row = () => st!.link.rows(CS).at(-1)!.row as any;
/** Ответ модели с вызовом инструмента; конец вызова модели шлётся следом — результат инструмента приходит после него. */
const called = (id: string, name: string, input: Record<string, unknown>) => ({ type: "assistant", uuid: `a-${id}`, message: { id: `msg-${id}`, model: "claude-fable-5-2", content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, text: string, failed = false) => ({ type: "user", uuid: `u-${id}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text, ...(failed ? { is_error: true } : {}) }] } });
const results = () => st!.talk().flatMap((r) => (r.kind === "tool" ? [{ id: r.id, text: r.text, ...(r.error ? { error: true } : {}) }] : []));
/** Отказы человека — отметками ответов, как их читают страница и вид разговора. */
const denials = () => st!.talk().flatMap((r) => { const no = r.kind === "mark" && r.what === "answer" && denialOf(r); return no ? [[r.id, no.why]] : []; });

describe("запись результата инструмента: движок Claude", () => {
  // чьё: дизайн «Договор: три формы», блок 3 — источник отказа: решение человека по этому вызову
  it("человек отклонил вызов — отказ и причина его словами стоят в отметке ответа под номером вызова; SDK получает слова Claude Code; отказ без причины — denied без why", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site", { mode: "ask" });
    proc.send(called("p-1", "Bash", { command: "rm -rf x" })), proc.send(callEnd());
    const asked = proc.ask("Bash", { command: "rm -rf x" }, "p-1");
    await until(() => row().ask?.id === "p-1", "вопрос в строке");
    expect((await st.request("answer", { to: CS, ask: "p-1", answer: { action: "deny", message: "не надо" } }, PULT)).ok).toBe(true);
    const answer = await asked;
    expect(answer).toEqual({ behavior: "deny", message: `${REFUSAL} Reason: не надо` });
    // текст результата — каким его дал харнес
    proc.send(result("p-1", answer.message, true));

    proc.send(called("p-2", "Bash", { command: "rm -rf y" })), proc.send(callEnd());
    const second = proc.ask("Bash", { command: "rm -rf y" }, "p-2");
    await until(() => row().ask?.id === "p-2", "второй вопрос в строке");
    expect((await st.request("answer", { to: CS, ask: "p-2", answer: "deny" }, PULT)).ok).toBe(true);
    expect(await second).toEqual({ behavior: "deny", message: REFUSAL });
    proc.send(result("p-2", REFUSAL, true));
    await until(() => results().some((r) => r.id === "p-2"), "запись результата p-2");
    expect(results()).toEqual([
      { id: "p-1", text: `${REFUSAL} Reason: не надо`, error: true },
      { id: "p-2", text: REFUSAL, error: true },
    ]);
    expect(denials()).toEqual([["p-1", "не надо"], ["p-2", undefined]]);
  });

  // чьё: дизайн «Договор: три формы», блок 3 — «не отказ человека»: сбой инструмента, снятие вопроса остановкой хода, запрет точкой хода модуля
  it("сбой инструмента, вопрос, снятый остановкой хода, и запрет модуля — ошибка, а не отказ, даже когда текст результата повторяет слова отказа", async () => {
    const guard = probe("guard", { before: () => "тикет не взят" });
    st = await stand({ modules: [chat(), guard.module] });
    const { proc } = await st.open("site", { mode: "ask" });
    // сбой инструмента: текст — слова отказа Claude Code, решения человека о вызове не было
    proc.send(called("t-1", "Bash", { command: "false" })), proc.send(callEnd());
    proc.send(result("t-1", REFUSAL, true));
    // вопрос снят остановкой хода
    proc.send(called("t-2", "Bash", { command: "rm -rf x" })), proc.send(callEnd());
    const asked = proc.ask("Bash", { command: "rm -rf x" }, "t-2");
    await until(() => row().ask?.id === "t-2", "вопрос в строке");
    proc.abortAsk("t-2");
    expect(await asked).toEqual({ behavior: "deny", message: "cancelled" });
    proc.send(result("t-2", "cancelled", true));
    // запрет модуля точкой хода перед инструментом
    proc.send(called("t-3", "Edit", { file_path: "/repo/a.ts", old_string: "a", new_string: "b" })), proc.send(callEnd());
    expect(await proc.hook("PreToolUse", { tool_name: "Edit", tool_input: { file_path: "/repo/a.ts", old_string: "a", new_string: "b" } }, "t-3")).toMatchObject([{ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "тикет не взят" } }]);
    proc.send(result("t-3", "тикет не взят", true));
    await until(() => results().some((r) => r.id === "t-3"), "запись результата t-3");
    expect(results()).toEqual([
      { id: "t-1", text: REFUSAL, error: true },
      { id: "t-2", text: "cancelled", error: true },
      { id: "t-3", text: "тикет не взят", error: true },
    ]);
    expect(denials()).toEqual([]);
  });

  // чьё: дизайн «Договор: три формы», блок 3 — номера строк снимаются только у результата рода «чтение»
  it("результат чтения — текст файла без номеров строк Claude Code; вывод команды и поиска со строкой «123<TAB>текст» — дословно", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    const numbered = "     1→export const a = 1;\n     2→\n    10\tconst b = 2;";
    proc.send(called("r-1", "Read", { file_path: "/repo/a.ts" })), proc.send(callEnd());
    proc.send(result("r-1", numbered));
    // чтение без разметки с первой строки (сообщение харнеса, а ниже строки с числом и табом) — как есть
    proc.send(called("r-2", "Read", { file_path: "/repo/t.tsv" })), proc.send(callEnd());
    proc.send(result("r-2", "notebook\n7\tсемь"));
    proc.send(called("c-1", "Bash", { command: "cat -n a.ts" })), proc.send(callEnd());
    proc.send(result("c-1", "123\tтекст\n     1→стрелка"));
    proc.send(called("g-1", "Grep", { pattern: "b" })), proc.send(callEnd());
    proc.send(result("g-1", "10\tconst b = 2;"));
    await until(() => results().some((r) => r.id === "g-1"), "запись результата g-1");
    expect(results()).toEqual([
      { id: "r-1", text: "export const a = 1;\n\nconst b = 2;" },
      { id: "r-2", text: "notebook\n7\tсемь" },
      { id: "c-1", text: "123\tтекст\n     1→стрелка" },
      { id: "g-1", text: "10\tconst b = 2;" },
    ]);
  });
});
