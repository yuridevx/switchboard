// Словарь страницы знает каждое слово отказа частей флота.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SAY, sayWord } from "./words.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("слова отказов", () => {
  it("каждое слово, которое умеет сказать часть флота, есть в словаре страницы", () => {
    const root = path.resolve(process.cwd(), "..");
    const found = new Set<string>();
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) for (const m of fs.readFileSync(p, "utf8").matchAll(/(?:Refusal|refuse|refused)\("([a-z_]+)"|fail\([^,()]+, "([a-z_]+)"|shut\([a-z]+, "([a-z_]+)"|return \{ word: "([a-z_]+)", why/g)) found.add(m[1] ?? m[2] ?? m[3] ?? m[4]);
      }
    };
    // мок говорит словами флота: своё слово мока на снимке выглядело бы дырой словаря
    for (const part of ["host/src", "services/src", "platform/src", "protocol/src", "web/src/mock"]) walk(path.join(root, part));
    expect(found.size).toBeGreaterThan(40);
    expect([...found].filter((w) => !SAY[w])).toEqual([]);
    expect(sayWord("offline")).toBe("Машина не на связи");
    expect(sayWord("такого_нет")).toBe("такого_нет");
  });
});
