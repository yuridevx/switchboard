/// <reference types="node" />
// Эталоны общего вида страниц записей (public/_sb/page.css): его отдаёт каждый сайт, им рисованы и нарисованные страницы, и страницы из текста.
import fs from "node:fs";
import { expect, it } from "vitest";

const DIR = `${import.meta.dirname}/../public/_sb`, css = fs.readFileSync(`${DIR}/page.css`, "utf8");

// чьё: решение сессии дизайна 11 дек. — рисунки записей несут смысл цветом («должно», «сейчас», акцент); цвет числом в тёмной теме теряется
it("цвета со смыслом есть в обеих темах и различаются", () => {
  const [light, dark] = [/:root \{([^}]*)\}/.exec(css)![1], /prefers-color-scheme: dark\) \{ :root \{([^}]*)\}/.exec(css)![1]];
  for (const name of ["--fg", "--muted", "--line", "--soft", "--go", "--bad", "--blue", "--amber"]) {
    const of = (block: string) => new RegExp(`${name}: (#[0-9a-f]{3,6});`).exec(block)?.[1];
    expect([name, !!of(light), !!of(dark), of(dark) !== of(light)]).toEqual([name, true, true, true]);
  }
});

// чьё: page/d-atlas, «Краски» — сцены рисуют только этими именами, и каждое видно в обеих схемах
it("краски сцен: у каждого имени два цвета, дневной и ночной, и они разные", () => {
  const art = [...fs.readFileSync(`${DIR}/art.css`, "utf8").matchAll(/(--art-[a-z]+): light-dark\((#[0-9a-f]{6}|rgba\([^)]*\)), (#[0-9a-f]{6}|rgba\([^)]*\))\);/g)];
  expect(art.map((m) => m[1].slice(6)).sort()).toEqual(["bone", "ice", "ink", "land", "lite", "mute", "near", "sand", "shade", "steel", "teal", "wire"]);
  expect(art.filter((m) => m[2] === m[3])).toEqual([]);
});

it("шрифты, которые стиль называет, лежат рядом с ним", () => {
  const files = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
  expect(files.length).toBeGreaterThan(0);
  expect(files.filter((f) => !fs.existsSync(`${DIR}/${f}`))).toEqual([]);
});
