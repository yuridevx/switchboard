// Цвета библиотеки — токены styles.css.
import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { look } from "./theme.ts";

afterEach(cleanup);

// чьё: тикет pmx6r0757-w1072 — фон из styles.css перебивало правило библиотеки с большим весом: тёмная страница стояла на #242424 вместо #0f1413
it("фон, серый, рамка и поверхность в обеих темах — переменными страницы, в правиле самой библиотеки", () => {
  render(<MantineProvider {...look}>x</MantineProvider>);
  const css = [...document.querySelectorAll("style")].map((s) => s.textContent).join("\n");
  for (const scheme of ["light", "dark"]) {
    const rule = css.slice(css.indexOf(`:root[data-mantine-color-scheme="${scheme}"]`)).split("}")[0];
    const last = (name: string) => [...rule.matchAll(new RegExp(`--mantine-color-${name}: ?([^;]+);`, "g"))].at(-1)?.[1];
    expect([scheme, last("body"), last("dimmed"), last("default"), last("default-border")]).toEqual([scheme, "var(--bg)", "var(--muted)", "var(--surface)", "var(--line)"]);
  }
});
