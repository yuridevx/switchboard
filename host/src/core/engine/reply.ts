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
  private harness: string;
  private model: () => string | undefined;

  constructor(harness: string, model: () => string | undefined) {
    this.harness = harness;
    this.model = model;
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
    this.last = "";
    this.said = false;
    this.denied.clear();
    return { records, ended: true, ...(said ? { answered: true } : {}), state: "idle" };
  }
}
