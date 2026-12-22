// Перечитывание страницы при сбое загрузки её файла сборки: скрипт стоит в разметке (index.html), тест исполняет его как есть.
import { describe, expect, it } from "vitest";
import html from "../index.html?raw";

const code = /<script>([\s\S]*?)<\/script>/.exec(html)![1];

/** Вкладка: её память живёт между перечитываниями; load — страница загружена со скриптом сборки entry. */
function tab() {
  const kept = new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  let reloads = 0, drawn = false;
  return {
    get reloads() { return reloads; },
    load(entry: string) {
      const on = new Map<string, (e: unknown) => void>();
      const location = { origin: "https://fleet.example", reload: () => void reloads++ };
      const document = { querySelector: () => ({ src: location.origin + entry }), getElementById: () => ({ childElementCount: drawn ? 1 : 0 }) };
      drawn = false;
      new Function("sessionStorage", "location", "document", "addEventListener", code)(sessionStorage, location, document, (type: string, fn: (e: unknown) => void) => void on.set(type, fn));
      return {
        /** Файл по адресу не загрузился: событие error у его элемента. */
        failed: (url: string) => on.get("error")!({ target: { src: url.startsWith("/") ? location.origin + url : url } }),
        /** Страница нарисована. */
        draw: () => void (drawn = true),
        /** Кусок сборки не загрузился при переходе на экран: страница просит сама (lib/chunk.tsx). */
        chunkFailed: () => on.get("sb:reload")!({}),
      };
    },
  };
}

describe("страница: сбой загрузки своего скрипта", () => {
  // слово владельца 5 дек.: страница при сбое загрузки своего скрипта один раз перечитывает себя
  it("скрипт сборки не загрузился — страница перечитывает себя один раз; второй сбой той же сборки — без перечитывания", () => {
    const t = tab();
    t.load("/assets/index-new.js").failed("/assets/files-old.js");
    expect(t.reloads).toBe(1);
    const page = t.load("/assets/index-new.js");
    page.failed("/assets/files-old.js");
    page.chunkFailed();
    expect(t.reloads).toBe(1);
  });

  it("кусок сборки не загрузился при переходе на экран — перечитывание; следующая сборка в той же вкладке перечитывается своим разом", () => {
    const t = tab();
    t.load("/assets/index-a.js").chunkFailed();
    expect(t.reloads).toBe(1);
    t.load("/assets/index-b.js").chunkFailed();
    expect(t.reloads).toBe(2);
    // сборки чередуются (две версии вперемежку): по кругу страница себя не перечитывает
    t.load("/assets/index-a.js").chunkFailed();
    expect(t.reloads).toBe(2);
  });

  it("нарисованная страница: файл куска не загрузился — сама разметка её не перечитывает, по просьбе страницы — перечитывает", () => {
    const t = tab(), page = t.load("/assets/index-a.js");
    page.draw();
    page.failed("/assets/Mermaid-old.js");
    expect(t.reloads).toBe(0);
    page.chunkFailed();
    expect(t.reloads).toBe(1);
  });

  it("чужой файл (шрифт с другого адреса) не загрузился — страница остаётся", () => {
    const t = tab();
    t.load("/assets/index-a.js").failed("https://fonts.example/css2");
    expect(t.reloads).toBe(0);
  });
});
