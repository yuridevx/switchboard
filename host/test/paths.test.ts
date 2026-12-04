// Пути ядра Host (карточка coverage host/core/paths): папка от клиента и обратно. Источник свойств — нынешнее поведение кода, «чьё: код».
// Тест идёт на Linux и Windows: домашняя папка и ожидания, зависящие от системы, выбраны по process.platform — таблица своя у каждой системы, пропусков нет.
import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import { clientPath, tildePath } from "../src/core/paths.ts";

const win = process.platform === "win32";
const HOME = win ? "C:\\Users\\u" : "/home/u";

describe("clientPath: папка от клиента", () => {
  const rows: Array<[string, string, string | null]> = win
    ? [
        ["«~»", "~", "C:\\Users\\u"],
        ["«~/x»", "~/x", "C:\\Users\\u\\x"],
        ["«~/x/y» — косая черта клиента становится чертой Windows", "~/x/y", "C:\\Users\\u\\x\\y"],
        ["«~/» — сама домашняя", "~/", "C:\\Users\\u"],
        ["полный путь с диском — как есть", "D:\\work\\site", "D:\\work\\site"],
        ["полный путь с прямой чертой — как есть", "C:/work/site", "C:/work/site"],
        ["полный путь от корня диска — как есть", "\\work", "\\work"],
        ["неполный путь", "work\\site", null],
        ["неполный путь с диском", "C:work", null],
        ["«~x» — не домашняя", "~x", null],
        ["пустая строка", "", null],
      ]
    : [
        ["«~»", "~", "/home/u"],
        ["«~/x»", "~/x", "/home/u/x"],
        ["«~/x/y»", "~/x/y", "/home/u/x/y"],
        ["«~/» — сама домашняя", "~/", "/home/u"],
        ["полный путь — как есть", "/srv/site", "/srv/site"],
        ["полный путь с чертой в конце — как есть", "/srv/site/", "/srv/site/"],
        ["неполный путь", "work/site", null],
        ["путь Windows с диском — на Linux неполный", "C:\\work", null],
        ["«~x» — не домашняя", "~x", null],
        ["пустая строка", "", null],
      ];
  it.each(rows)("%s", (_name, path, want) => {
    expect(clientPath(path, HOME)).toBe(want);
  });

  it("домашняя не названа — домашняя папка пользователя ОС", () => {
    expect(clientPath("~")).toBe(homedir());
  });
});

describe("tildePath: обратно — папка внутри домашней от «~» через «/»", () => {
  const rows: Array<[string, string, string]> = win
    ? [
        ["домашняя", "C:\\Users\\u", "~"],
        ["домашняя в другом регистре и с прямой чертой", "c:/users/U", "~"],
        ["домашняя с чертой в конце", "C:\\Users\\u\\", "~"],
        ["папка внутри: обратная черта становится прямой", "C:\\Users\\u\\Work\\site", "~/Work/site"],
        ["папка внутри в другом регистре: регистр остатка сохранён", "c:\\USERS\\U\\Work\\Site", "~/Work/Site"],
        ["папка внутри с прямой чертой", "C:/Users/u/work", "~/work"],
        ["сосед с тем же началом имени — как есть", "C:\\Users\\u2\\work", "C:\\Users\\u2\\work"],
        ["другой диск — как есть", "D:\\Users\\u\\work", "D:\\Users\\u\\work"],
      ]
    : [
        ["домашняя", "/home/u", "~"],
        ["домашняя с чертой в конце", "/home/u/", "~"],
        ["папка внутри", "/home/u/work/site", "~/work/site"],
        ["папка внутри с чертой в конце", "/home/u/work/", "~/work"],
        ["другой регистр — на Linux другая папка, как есть", "/HOME/U/work", "/HOME/U/work"],
        ["обратная черта — на Linux часть имени, как есть", "/home/u\\work", "/home/u\\work"],
        ["сосед с тем же началом имени — как есть", "/home/u2/work", "/home/u2/work"],
        ["вне домашней — как есть", "/srv/site", "/srv/site"],
      ];
  it.each(rows)("%s", (_name, path, want) => {
    expect(tildePath(path, HOME)).toBe(want);
  });

  it("туда и обратно: «~» и «~/x/y» возвращаются теми же словами", () => {
    for (const p of ["~", "~/x", "~/x/y"]) expect(tildePath(clientPath(p, HOME)!, HOME)).toBe(p);
  });

  it("домашняя не названа — домашняя папка пользователя ОС", () => {
    expect(tildePath(homedir())).toBe("~");
  });
});
