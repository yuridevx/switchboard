/// <reference types="node" />
// Эталоны страницы дизайна «Усилие у каждого харнеса»: уровни — из каталога модели сессии; у Antigravity уровень — модель линии;
// смена модели переносит уровень правилом договора; кнопка ряда и форма новой сессии дают одно и то же.
import { prefsSet, sessionOpen, sessionUpdate } from "@sb/protocol";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { NewForm } from "../shell/NewSession.tsx";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";
import { Inspector } from "./Inspector.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
const patches = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((c) => c[0] === sessionUpdate).map((c) => (c[1] as { patch: Record<string, unknown> }).patch);
/** Ряд значений сессии; ждём, пока каталог модели встал — у кнопки «Усилие» ступенек столько, сколько уровней. */
async function row(callsign: string) {
  page(<Conversation callsign={callsign} />, `/work/${callsign}`);
  return screen.findByRole("group", { name: "Документ сессии" });
}
const bars = (b: HTMLElement) => b.querySelectorAll("svg.effort rect").length;
/** Пункты меню «Усилие» словами. */
async function levels(r: HTMLElement) {
  fireEvent.click(await within(r).findByRole("button", { name: "Усилие" }));
  return (await screen.findAllByRole("menuitem")).map((x) => x.textContent);
}
/** Кадр картины флота в сторе страницы; waitFor двигает часы теста, пока он не придёт. */
const frame = () => waitFor(() => new Promise<void>((done) => {
  const link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), link.close(), done()) });
}));
/** Документ сессии до отрисовки — как его уже правили раньше. */
const spec = (to: string, patch: Record<string, unknown>) => (Object.assign(mock.state.sessions[to].spec, patch), frame());
async function pickModel(r: HTMLElement, offer: string) {
  fireEvent.click(within(r).getByLabelText("Модель"));
  const list = await screen.findByRole("listbox", { name: "Модели" });
  fireEvent.click(await waitFor(() => { const el = list.querySelector(`[data-offer="${offer}"] .mp-pick`); expect(el).toBeTruthy(); return el as HTMLElement; }));
}

beforeEach(async () => void (mock = await fleetUp()));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("эталоны страницы «Усилие у каждого харнеса»", () => {
  it("настройки самого Claude Code — размышления, быстрый режим, стиль — стоят только у его сессий: форма и «Обзор»", async () => {
    // чьё: слово владельца 21 дек. — «в юай должны быть видны уровни мылшения только под модель без мусора»; у Codex и Antigravity машина на них отказывает
    const own = ["Размышлять перед ответом", "Быстрый режим", "Стиль ответа"];
    const shown = () => own.filter((label) => screen.queryByLabelText(label));
    page(<NewForm />, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site"));
    for (const [offer, want] of [["chatgpt/gpt-6.3-astra", []], ["claude/claude-opus-5-5", own], ["gemini/gemini-4-neon-low", []]] as const) {
      fireEvent.click(await screen.findByRole("button", { name: /Модель/ }));
      const list = await screen.findByRole("listbox", { name: "Модели" });
      fireEvent.click(await waitFor(() => { const el = list.querySelector(`[data-offer="${offer}"] .mp-pick`); expect(el).toBeTruthy(); return el as HTMLElement; }));
      await waitFor(() => expect([offer, shown()]).toEqual([offer, want]));
    }
    for (const [key, model, want] of [["claude", "claude-opus-5-5", own], ["chatgpt", "gpt-6.3-astra", []], ["gemini", "gemini-4-neon-high", []]] as const) {
      cleanup();
      await spec("docs@laptop", { key, model });
      page(<Inspector s={mock.state.sessions["docs@laptop"]} tab="doc" />);
      await screen.findByLabelText("Заголовок");
      expect([key, shown()]).toEqual([key, want]);
    }
  });

  it("4 · у модели без уровней кнопки «Усилие» нет", async () => {
    // чьё: дизайн — уровни из каталога провайдера; Haiku 4.5 параметра усилия не берёт
    await spec("docs@laptop", { model: "claude-haiku-4-5-20251001", effort: undefined });
    const r = await row("docs@laptop");
    await waitFor(() => expect(within(r).getByLabelText("Модель").textContent).toContain("Haiku 4.5"));
    expect(within(r).queryByRole("button", { name: "Усилие" })).toBeNull();
  });

  it("уровень не выбран: каталог его назвал — слово и ступеньки его, в ряду и в форме; не назвал — в ряду «как у модели», а в форме «высокое»: на нём новая и встанет", async () => {
    // чьё: слово code-chief 23 дек. — «как у модели» не говорит, какое усилие; источник один — каталог провайдера; 24 дек. — новая без уровня встаёт на высоком
    for (const [key, model, word, on, fresh] of [["chatgpt", "gpt-6.3-astra", "низкое", 1, "низкое"], ["claude", "claude-opus-5-5", "как у модели", 0, "высокое"]] as const) {
      cleanup();
      await spec("docs@laptop", { key, model, effort: undefined });
      const b = await within(await row("docs@laptop")).findByRole("button", { name: "Усилие" });
      await waitFor(() => expect([b.title, b.querySelectorAll("rect.on").length]).toEqual([`Усилие: ${word}`, on]));
      cleanup();
      page(<NewForm />, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site"));
      fireEvent.click(await screen.findByRole("button", { name: /Модель/ }));
      const list = await screen.findByRole("listbox", { name: "Модели" });
      fireEvent.click(await waitFor(() => { const el = list.querySelector(`[data-offer="${key}/${model}"] .mp-pick`); expect(el).toBeTruthy(); return el as HTMLElement; }));
      await waitFor(() => { const x = screen.getAllByLabelText<HTMLInputElement>("Усилие").find((e) => e.tagName === "INPUT")!; expect([x.placeholder, x.value]).toEqual([fresh, ""]); });
    }
  });

  it("6 · выбор уровня у Claude — effort документа; у линии Antigravity — смена модели линии, effort не идёт", async () => {
    // чьё: дизайн — у Antigravity уровень — модель линии
    const spy = vi.spyOn(apiModule.api, "call");
    let r = await row("docs@laptop");
    await waitFor(() => expect(bars(within(r).getByRole("button", { name: "Усилие" }))).toBe(5));
    expect(await levels(r)).toEqual(["низкое", "среднее", "высокое", "очень высокое", "предельное"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /низкое/ }));
    await waitFor(() => expect(patches(spy)).toEqual([{ effort: "low" }]));
    cleanup();
    r = await row("shots-diff@laptop");
    await waitFor(() => expect(bars(within(r).getByRole("button", { name: "Усилие" }))).toBe(4));
    expect(within(r).getByRole("button", { name: "Усилие" }).getAttribute("title")).toBe("Усилие: высокое");
    expect(await levels(r)).toEqual(["низкое", "среднее", "высокое", "очень высокое"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /низкое/ }));
    await waitFor(() => expect(patches(spy)).toHaveLength(2));
    expect(patches(spy)[1]).toEqual({ model: "gemini-4-neon-low" });
  });

  it("6 · линия Antigravity — одна строка списка моделей; выбор линии держит уровень, если он у неё есть", async () => {
    // чьё: дизайн — «23 строки → 8»; смена линии — тот же уровень, иначе уровень линии по умолчанию
    const spy = vi.spyOn(apiModule.api, "call");
    const r = await row("shots-diff@laptop");
    fireEvent.click(within(r).getByLabelText("Модель"));
    const list = await screen.findByRole("listbox", { name: "Модели" });
    await waitFor(() => expect(list.querySelectorAll('[data-offer^="gemini/"]').length).toBeGreaterThan(0));
    expect([...list.querySelectorAll('[data-offer^="gemini/"] .mp-pick .trunc')].map((x) => x.textContent)).toEqual(["Gemini 4 Neon", "Gemini 4 Hydrogen", "Claude Sonnet 5.5"]);
    // на Neon High → Hydrogen: у Hydrogen есть high — тот же уровень
    fireEvent.click(list.querySelector('[data-offer^="gemini/gemini-4-hydrogen"] .mp-pick')!);
    await waitFor(() => expect(patches(spy)).toHaveLength(1));
    expect(patches(spy)[0]).toEqual({ key: "gemini", model: "gemini-4-hydrogen-high" });
  });

  it("6 · смена модели снимает уровень, которого у новой нет, и держит тот, что есть", async () => {
    // чьё: дизайн — чужой уровень не понижается, а снимается; правило договора effortCarry
    const spy = vi.spyOn(apiModule.api, "call");
    /** Сессия на Fable с уровнем was выбирает модель offer: какой запрос уходит. */
    const change = async (was: string, offer: string) => {
      cleanup(), spy.mockClear();
      await spec("docs@laptop", { key: "claude", model: "claude-fable-5-2", effort: was });
      const r = await row("docs@laptop");
      await waitFor(() => expect(within(r).getByRole("button", { name: "Усилие" }).getAttribute("title")).not.toBe("Усилие: как у модели"));
      await pickModel(r, offer);
      await waitFor(() => expect(patches(spy)).toHaveLength(1));
      // мок записал правку: следующая сессия начинается не раньше
      await waitFor(() => spy.mock.results[spy.mock.calls.findIndex((c) => (c[0] as unknown) === sessionUpdate)].value);
      return patches(spy)[0];
    };
    // Opus 4.6 — low, medium, high, max: xhigh снят тем же запросом
    expect(await change("xhigh", "claude/claude-opus-4-6")).toEqual({ key: "claude", model: "claude-opus-4-6", effort: null });
    // уровень есть у новой модели — не трогается
    expect(await change("high", "claude/claude-opus-5-5")).toEqual({ key: "claude", model: "claude-opus-5-5" });
    // модель Claude → линия Antigravity: уровень high становится моделью линии, effort снят
    expect(await change("high", "gemini/gemini-4-neon-low")).toEqual({ key: "gemini", model: "gemini-4-neon-high", effort: null });
  });

  it("6 · форма новой сессии даёт то же, что кнопка: уровень линии — модель, уровень параметром — effort", async () => {
    // чьё: дизайн — кнопка и форма зовут одно правило договора
    page(<NewForm />, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site"));
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(await screen.findByRole("button", { name: /Модель/ }));
    const list = await screen.findByRole("listbox", { name: "Модели" });
    fireEvent.click(await waitFor(() => { const el = list.querySelector('[data-offer^="gemini/gemini-4-neon"] .mp-pick'); expect(el).toBeTruthy(); return el as HTMLElement; }));
    const effort = (await screen.findAllByLabelText("Усилие")).find((x) => x.tagName === "INPUT")!;
    await waitFor(() => expect((effort as HTMLInputElement).value).toBe("высокое"));
    fireEvent.click(effort);
    fireEvent.click(await screen.findByRole("option", { name: "низкое" }));
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "neon" } });
    fireEvent.click(screen.getByRole("button", { name: "Открыть сессию" }));
    await waitFor(() => expect(spy.mock.calls.filter((c) => c[0] === sessionOpen)).toHaveLength(1));
    const spec = (spy.mock.calls.find((c) => c[0] === sessionOpen)![1] as { spec: Record<string, unknown> }).spec;
    expect(spec).toMatchObject({ key: "gemini", model: "gemini-4-neon-low" });
    expect("effort" in spec).toBe(false);
    // настроек Claude Code у Antigravity нет: форма их не показывает и в документ не кладёт
    expect(Object.keys(spec).filter((k) => ["thinking", "fast", "style"].includes(k))).toEqual([]);
  });

  // чьё: находки совета о сборке 58 (21 дек.) — уровень на странице всегда тот, что примет машина
  it("совет 58 · у сессии Antigravity с прежним effort выбор уровня линии снимает его тем же запросом", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    await spec("shots-diff@laptop", { effort: "high" });
    const r = await row("shots-diff@laptop");
    await waitFor(() => expect(bars(within(r).getByRole("button", { name: "Усилие" }))).toBe(4));
    await levels(r);
    fireEvent.click(screen.getByRole("menuitem", { name: /низкое/ }));
    await waitFor(() => expect(patches(spy)).toHaveLength(1));
    expect(patches(spy)[0]).toEqual({ model: "gemini-4-neon-low", effort: null });
  });

  it("совет 58 · закреп модели линии, что стоит в ней не первой, держит строку линии наверху списка", async () => {
    await waitFor(() => apiModule.api.call(prefsSet, { name: "models.pins", value: ["gemini/gemini-4-neon-high"] }));
    const r = await row("docs@laptop");
    fireEvent.click(within(r).getByLabelText("Модель"));
    const list = await screen.findByRole("listbox", { name: "Модели" });
    await waitFor(() => expect(list.querySelector("[data-offer]")?.getAttribute("data-offer")).toMatch(/^gemini\/gemini-4-neon-/));
    const first = list.querySelector<HTMLElement>("[data-offer]")!;
    expect(first.querySelector(".mp-pin")!.getAttribute("aria-pressed")).toBe("true");
    expect(list.querySelector(".mp-rule")).not.toBeNull();
  });

  it("совет 58 · форма: машина сменилась, модель с ней — уровень, которого у новой модели нет, в документ не идёт", async () => {
    // последняя сессия server — на модели провайдера без уровней: её модель форма и возьмёт
    mock.state.sessions["audit@server"].last = Date.now() + 3_600_000;
    await frame();
    page(<NewForm />, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site"));
    const spy = vi.spyOn(apiModule.api, "call");
    const effort = await waitFor(() => { const el = screen.getAllByLabelText("Усилие").find((x) => x.tagName === "INPUT"); expect(el).toBeTruthy(); return el!; });
    fireEvent.click(effort);
    fireEvent.click(await screen.findByRole("option", { name: "высокое" }));
    await waitFor(() => expect((effort as HTMLInputElement).value).toBe("высокое"));
    fireEvent.click(screen.getByText("server", { selector: "span.mono" }));
    fireEvent.change(screen.getByLabelText("Папка"), { target: { value: "~/projects/ingest" } });
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "moved" } });
    await waitFor(() => expect(screen.queryAllByLabelText("Усилие").find((x) => x.tagName === "INPUT")).toBeUndefined());
    fireEvent.click(screen.getByRole("button", { name: /Открыть сессию|Создать папку/ }));
    await waitFor(() => expect(spy.mock.calls.filter((c) => c[0] === sessionOpen)).toHaveLength(1));
    const sent = (spy.mock.calls.find((c) => c[0] === sessionOpen)![1] as { to: string; spec: Record<string, unknown> });
    expect(sent.to).toBe("@server");
    expect(sent.spec).toMatchObject({ key: "orca", model: "glm-5.3" });
    expect("effort" in sent.spec).toBe(false);
  });
});
