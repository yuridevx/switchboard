import { describe, expect, it } from "vitest";
import { contract, z } from "../index.ts";

/** Имена конверта кадра, которые вход срезает до разбора ввода: поле с таким именем до обработчика не доходит. */
const ENVELOPE = ["type", "id", "trace"];

/** Имена полей ввода верхнего уровня: у объекта — его поля, у объединения и пересечения — поля всех ветвей. */
function names(schema: unknown): string[] {
  const s = z.toJSONSchema(schema as z.ZodType, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  const walk = (n: Record<string, unknown>): string[] => [
    ...Object.keys((n.properties as object | undefined) ?? {}),
    ...["anyOf", "oneOf", "allOf"].flatMap((k) => ((n[k] as Record<string, unknown>[] | undefined) ?? []).flatMap(walk)),
  ];
  return walk(s);
}

describe("схемы ввода запросов", () => {
  it("ни одна не объявляет имён конверта: вход срезает type, id и trace до разбора", () => {
    const requests = contract.all().filter((d) => d.kind === "request");
    expect(requests.length).toBeGreaterThan(100);
    expect(names(z.union([z.object({ id: z.string() }), z.object({ a: z.string() }).and(z.object({ trace: z.string() }))]))).toEqual(["id", "a", "trace"]);
    const taken = requests.flatMap((d) => names(d.input).filter((n) => ENVELOPE.includes(n)).map((n) => `${d.name}: ${n}`));
    expect(taken).toEqual([]);
  });
});
