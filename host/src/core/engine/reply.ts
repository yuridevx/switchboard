// Ответ модели, который ещё собирается, — общее у движков, чей харнес шлёт его кусками (agy, Codex): куски → части, части → записи.
import type { EnginePic, EngineRecord, Live, OutPart, Usage } from "@sb/protocol";
import type { ToolCall } from "../contract.ts";
import type { Step } from "./engine.ts";

export class Reply {
  /** слова модели после последнего вызова: ими кончается ход; said — была ли в ходе её реплика */
  last = "";
  said = false;
  /** расход: уходит с ближайшей записью ответа */
  usage: Usage | undefined;
  /** вызовы хода, которые отклонил человек, и его причина */
  readonly denied = new Map<string, { why?: string }>();
  private parts: OutPart[] = [];
  /** готовое в собираемом ответе и слово модели при нём: к ним ответ возвращается, когда вызов оборван */
  private done: { parts: OutPart[]; last: string } = { parts: [], last: "" };
  private harness: string;
  private model: () => string | undefined;

  constructor(harness: string, model: () => string | undefined) {
    this.harness = harness;
    this.model = model;
  }

  /** Разговор начат заново — слова нет; ход подхвачен у прежнего Host — его слово. */
  start(last = "", said = false): void {
    this.last = last;
    this.said = said;
    this.whole();
  }

  /** Собранное до этого места готово: повтор оборванного вызова его не несёт. */
  whole(): void {
    this.done = { parts: this.parts.map((p) => ({ ...p })), last: this.last };
  }

  /** Вызов модели оборван, и харнес повторяет его сам: недописанное ни в запись, ни на экран не идёт, готовое остаётся. */
  again(why = ""): Live[] {
    this.parts = this.done.parts;
    this.last = this.done.last;
    this.whole();
    return [
      { t: "note", what: "retry", text: `вызов модели оборван, ответ идёт заново${why && ` · ${why}`}` },
      ...this.parts.flatMap((p): Live[] => (p.t === "call" ? [] : [{ t: "delta", part: p.t, text: p.text }])),
    ];
  }

  /** Все части уже стали записями. */
  get empty(): boolean {
    return !this.parts.length;
  }

  chunk(t: "text" | "think", text: string): Live[] {
    if (!text) return [];
    const cur = this.parts.at(-1);
    if (cur && cur.t === t) cur.text += text;
    else this.parts.push({ t, text });
    if (t === "text") (this.last += text), (this.said = true);
    return [{ t: "delta", part: t, text }];
  }

  out(): EngineRecord[] {
    const { parts, usage } = this, model = this.model();
    if (!parts.length && !usage) return [];
    this.parts = [];
    this.usage = undefined;
    this.whole();
    return [{ kind: "out", harness: this.harness, ...(model ? { model } : {}), parts, ...(usage ? { usage } : {}) }];
  }

  /** Вызов инструмента закрывает запись ответа: части до него и сам вызов. */
  call(id: string, call: ToolCall): EngineRecord[] {
    this.parts.push({ t: "call", id, ...call });
    this.last = "";
    return this.out();
  }

  /** Итог вызова — своя запись; отклонённый человеком несёт его причину. */
  result(id: string, text: string, failed: boolean, pics: EnginePic[] = []): EngineRecord {
    const no = failed ? this.denied.get(id) : undefined;
    return { kind: "tool", id, text, ...(pics.length ? { pics } : {}), ...(failed ? { error: true } : {}), ...(no ? { denied: true, ...(no.why ? { why: no.why } : {}) } : {}) };
  }

  /** Конец хода: остаток ответа и запись конца. */
  end(stop: "done" | "interrupted" | "refused" | "error", why: string): Partial<Step> {
    const { last, said } = this, records: EngineRecord[] = [...this.out(), { kind: "end", stop, ...(last ? { text: last } : {}), ...(stop === "error" ? { why } : {}) }];
    this.start();
    this.denied.clear();
    return { records, ended: true, ...(said ? { answered: true } : {}), state: "idle" };
  }
}
