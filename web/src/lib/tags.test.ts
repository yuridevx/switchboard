// Словарь тегов проекта: проект без определения фабрики — не сбой чтения. Факт: 6 дек. сессия проекта без определения красила страницу
// полосой «Не загрузилось: factory.get» (живая проверка «разделы страницы» в коробке).
import { describe, expect, it } from "vitest";
import { CallError, type OutputOf, type factoryGet } from "@sb/protocol";
import { tagsOf } from "./tags.ts";

describe("словарь тегов проекта", () => {
  it("у проекта без определения фабрики словарь пуст и отказа нет; другой отказ чтения остаётся отказом; словарь — из определения", async () => {
    expect(await tagsOf(Promise.reject(new CallError("no_factory", "у проекта live определения нет")))).toEqual([]);
    await expect(tagsOf(Promise.reject(new CallError("module_failed", "службы упали")))).rejects.toMatchObject({ word: "module_failed" });
    const tags = [{ name: "ядро", title: "Ядро" }];
    expect(await tagsOf(Promise.resolve({ factory: { def: { tags } } } as unknown as OutputOf<typeof factoryGet>))).toEqual(tags);
  });
});
