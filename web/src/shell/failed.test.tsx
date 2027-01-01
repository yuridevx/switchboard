/// <reference types="node" />
// Эталоны страницы дизайна «Ошибки на виду», запросы: у отказа запроса один показ — блок на месте, полоса наверху или тост.
// Источник свойства — над каждым эталоном.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { CallError, CHATGPT, CLAUDE, hireRelease, keysModels, obsReport, sessionStop, whoami } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act as settle, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { Failed, useCall } from "../common.tsx";
import { askSays } from "../lib/asks.ts";
import { useProjectBoards } from "../lib/boards.ts";
import { useModelWord, useOffers } from "../lib/ModelPicker.tsx";
import { useFleet } from "../store/fleet.ts";
import { FailedBar } from "./FailedBar.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
afterEach(() => (cleanup(), vi.restoreAllMocks()));

let qc: QueryClient;
/** ответ флота на запрос: по имени запроса */
let answers: Record<string, () => unknown>;
beforeEach(() => {
  localStorage.clear();
  apiModule.connect();
  useFleet.setState({ sessions: {} });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  answers = {};
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: { name: string }) => answers[def.name]()) as never);
});
const page = (ui: ReactNode) => render(<MantineProvider><QueryClientProvider client={qc}><FailedBar />{ui}</QueryClientProvider></MantineProvider>);
const refuse = (word: string, why: string) => () => { throw new CallError(word, why); };
const bar = () => screen.queryAllByRole("alert").filter((el) => el.className.includes("banner")).map((el) => el.textContent);

/** Экран, который читает каталог моделей и своего блока с причиной не имеет. */
function Models({ name }: { name: string }) {
  const q = useCall(keysModels, { name });
  return <div>моделей {q.data?.models.length ?? "нет"}</div>;
}
/** Экран со своим блоком «Повторить». */
function ModelsWithBlock({ name }: { name: string }) {
  const q = useCall(keysModels, { name });
  return q.error ? <Failed error={q.error} retry={() => void q.refetch()} /> : <div>моделей {q.data?.models.length ?? "нет"}</div>;
}

describe("отказ чтения", () => {
  // чьё: слово пользователя 16 нояб. — «показ ошибок пользователю вместо скрытия»: чтение без своего блока больше не молчит
  it("отказ чтения — в полосе: чтение отказало — строка: чего нет и почему; прошло — строки нет", async () => {
    answers["keys.models"] = refuse("catalog_failed", "сервер ответил 502");
    page(<Models name="xai-down" />);
    await waitFor(() => expect(bar()).toEqual(["Не загрузилось: список моделей xai-down — Каталог моделей не получен: сервер ответил 502"]));
    answers["keys.models"] = () => ({ models: [{ id: "grok-4.5" }] });
    await settle(() => qc.refetchQueries({ queryKey: ["keys.models"] }));
    await waitFor(() => expect(screen.getByText("моделей 1")).toBeTruthy());
    expect(bar()).toEqual([]);
  });

  // чьё: решение слепого архитектора — полоса смотрит в кэш чтений: строка не висит после ухода с экрана
  it("экран с отказавшим чтением закрыт — строка ушла: своего списка у полосы нет", async () => {
    answers["keys.models"] = refuse("catalog_failed", "сервер молчит");
    const shown = page(<Models name="xai-down" />);
    await waitFor(() => expect(bar()).toHaveLength(1));
    shown.rerender(<MantineProvider><QueryClientProvider client={qc}><FailedBar /></QueryClientProvider></MantineProvider>);
    await waitFor(() => expect(bar()).toEqual([]));
  });

  // чьё: решение слепого архитектора — у отказа один показ: причину пишет блок на месте, полоса её не повторяет
  it("чтение со своим блоком «Повторить»: причина в блоке, в полосе строк 0; чтение без блока рядом — в полосе", async () => {
    answers["keys.models"] = refuse("catalog_failed", "сервер молчит");
    page(<><ModelsWithBlock name="xai-down" /></>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Повторить" })).toBeTruthy());
    expect(screen.getByText("Каталог моделей не получен: сервер молчит")).toBeTruthy();
    expect(bar()).toEqual([]);
  });

  // чьё: выключенный рычагом провайдер — выбор человека, а не сбой (живой случай 16 дек.: полоса на «Работе» при выключенных аккаунтах ChatGPT)
  it("все аккаунты ChatGPT выключены — каталог не спрашивается, полосы нет, модели Claude на месте; включён хоть один — отказ каталога в полосе", async () => {
    const gpt = (mode: "off" | "auto") => ({ name: "chatgpt/owl@example.com", protocol: CHATGPT, channels: { codex: { mode } } });
    const claude = { name: "claude/owl@example.com", protocol: CLAUDE, channels: { fable: { mode: "off" }, other: { mode: "auto" } } };
    const asked: string[] = [];
    let keys: unknown[] = [claude, gpt("off")];
    vi.mocked(apiModule.api.call).mockImplementation((async (def: { name: string }, input: { name: string }) => {
      if (def.name === "keys.list") return { keys, pools: [], routes: [] };
      asked.push(input.name);
      if (input.name === CHATGPT) throw new CallError("no_account", "отказ каталога ChatGPT");
      return { models: [{ id: "claude-opus-5-5" }] };
    }) as never);
    function Offers() { return <div>{useOffers().map((o) => o.model).join()}</div>; }
    page(<Offers />);
    await waitFor(() => expect(screen.getByText("claude-opus-5-5")).toBeTruthy());
    expect([asked, bar()]).toEqual([[CLAUDE], []]);
    keys = [claude, gpt("off"), { ...gpt("auto"), name: "chatgpt/fox@example.com" }];
    await settle(() => qc.refetchQueries({ queryKey: ["keys.list"] }));
    await waitFor(() => expect(bar()).toEqual([expect.stringContaining("отказ каталога ChatGPT")]));
  });

  // чьё: приёмка хозяйки доски «Уборка», 22 дек., тикет pmx6r0757-w526 — на «Расход» приходят не за моделями
  it("каталог читают ради имени модели — отказ молчит, имя по правилу договора; рядом список моделей — отказ в полосе", async () => {
    answers["keys.list"] = () => ({ keys: [{ name: "xai-down", protocol: "openai" }], pools: [], routes: [] });
    answers["keys.models"] = refuse("catalog_failed", "сервер молчит");
    function Word() { return <div>{useModelWord()("claude-fable-5-2")}</div>; }
    function Offers() { return <div>моделей {useOffers().length}</div>; }
    const shown = page(<Word />);
    await waitFor(() => expect(qc.getQueryCache().find({ queryKey: ["keys.models", { name: "xai-down" }] })?.state.status).toBe("error"));
    expect([screen.getByText("Fable 5.2") !== null, bar()]).toEqual([true, []]);
    shown.rerender(<MantineProvider><QueryClientProvider client={qc}><FailedBar /><Word /><Offers /></QueryClientProvider></MantineProvider>);
    await waitFor(() => expect(bar()).toEqual([expect.stringContaining("сервер молчит")]));
  });

  // чьё: слово владельца 1 янв. 2027 — «Не загрузилось: доски» у проекта на Верфи: досок у него нет, и отказ их — ответ, а не поломка
  it("проект на Верфи: доски отказали — строки нет, отказала сама Верфь — есть; у проекта на мастерской отказ досок на виду", async () => {
    useFleet.setState({ sessions: { "site@laptop": { callsign: "site@laptop", spec: { name: "site", project: "sb" } } as never } });
    answers["board.get"] = refuse("other_model", "проект sb — на Верфи");
    answers["yard.get"] = refuse("unavailable", "база не ответила");
    function Boards() { const { ready } = useProjectBoards([{ id: "sb", name: "Сайт", members: [] }]); return <div>{ready ? "готово" : "ждём"}</div>; }
    page(<Boards />);
    await waitFor(() => expect(bar()).toEqual([expect.stringContaining("база не ответила")]));
    answers["board.get"] = refuse("unavailable", "доски не ответили");
    await settle(() => qc.refetchQueries({ queryKey: ["board.get"] }));
    await waitFor(() => expect(bar().join()).toContain("доски не ответили"));
  });

  // чьё: код — так было и до дизайна: когда связи нет, говорит одна полоса связи, а не каждый запрос
  it("связи нет: отказ словом offline в полосу отказов не идёт", async () => {
    answers["keys.models"] = refuse("offline", "нет связи");
    page(<Models name="xai-down" />);
    await waitFor(() => expect(qc.getQueryCache().find({ queryKey: ["keys.models", { name: "xai-down" }] })?.state.status).toBe("error"));
    expect(bar()).toEqual([]);
  });
});

// чьё: тикет pmx6r0757-w1187 — «Полоса называет вещь словами, имя запроса — только в журнале; у чтения без своего слова сборка не проходит»
describe("слова вместо имён запросов", () => {
  it("сессия названа именем из списка, машина и её служба — именем машины, просьба к сессии — по методу", () => {
    useFleet.setState({ sessions: { "site@laptop": { callsign: "site@laptop", title: "Сайт", spec: { name: "site" } } as never } });
    expect([
      askSays("session.call", { to: "site@laptop", method: "compact" }), askSays("session.history", { to: "gone@laptop" }),
      askSays("keeper.state", { to: ".keeper@laptop" }), askSays("machine.dirs", { to: "@laptop" }), askSays("keys.models", { name: CLAUDE }), askSays("people.list", undefined),
    ]).toEqual(["сжатие разговора · Сайт", "разговор · gone@laptop", "состояние машины · laptop", "папки машины · laptop", "список моделей Claude", "список людей и проектов"]);
  });

  it("чтение и действие, у которых нет слова, не собираются", () => {
    // @ts-expect-error — у whoami слова нет: сними ошибку, и сборка скажет, что гейта больше нет
    const Read = () => (useCall(whoami, {}), null);
    // @ts-expect-error — то же у ключа чтения мимо useCall
    const Raw = () => (useQuery({ queryKey: ["whoami"], queryFn: () => 1 }), null);
    // @ts-expect-error — и у действия
    const act = () => apiModule.act(whoami, {});
    expect([Read, Raw, act]).toHaveLength(3);
  });
});

describe("отказ действия", () => {
  // чьё: слово владельца 24 дек. (w1467) — всплывающих уведомлений нет, отказ молча не пропадает; что не вышло и у кого — дизайн «Ошибки на виду»
  it("отказ действия — строкой наверху: что не вышло, у кого и почему; уходит по нажатию и с удачей того же действия, а чужая его не стирает", async () => {
    page(null);
    const said = () => screen.queryAllByRole("alert").map((x) => x.textContent);
    const fail = async () => { answers["session.stop"] = refuse("stopped", "сессия уже остановлена"); await settle(async () => expect(await apiModule.act(sessionStop, { to: "site@laptop" })).toBeUndefined()); };
    await fail();
    expect(said()).toEqual(["Не получилось: остановка сессии · site@laptop — Остановлено: сессия уже остановлена"]);
    fireEvent.click(screen.getByRole("button", { name: "Скрыть" }));
    expect(said()).toEqual([]);
    await fail();
    // чьё: совет о поезде 85 (w1475) — следом за отказом «открыть» сама прошла отмена заказа, и отказа никто не увидел
    answers["hire.release"] = () => ({});
    await settle(async () => void (await apiModule.act(hireRelease, { name: "box" })));
    expect(said()).toHaveLength(1);
    answers["session.stop"] = () => ({});
    await settle(async () => void (await apiModule.act(sessionStop, { to: "site@laptop" })));
    expect(said()).toEqual([]);
  });

  // чьё: код — полоса связи одна на всё
  it("связи нет и полоса связи на виду — строки нет; связь есть, а запрос не дошёл — есть", async () => {
    answers["session.stop"] = refuse("offline", "fetch failed");
    useFleet.setState({ link: "closed" });
    await apiModule.act(sessionStop, { to: "site@laptop" });
    expect(apiModule.useRefused.getState().text).toBe("");
    useFleet.setState({ link: "open" });
    await apiModule.act(sessionStop, { to: "site@laptop" });
    expect(apiModule.useRefused.getState().text).toMatch(/^Не получилось: остановка сессии/);
  });

  // чьё: слово пользователя 16 нояб. — «вместо скрытия»: молчать можно только о двух запросах, список один
  it("молчат два запроса: отчёт об ошибке страницы и отписка от ленты; о любом другом молчать нельзя", () => {
    answers["obs.report"] = refuse("offline", "нет связи");
    expect(() => apiModule.quietly(obsReport, { part: "web", level: "error", msg: "x" })).not.toThrow();
    expect(() => apiModule.quietly(sessionStop, { to: "site@laptop" })).toThrow(/молчать об отказе этого запроса нельзя/);
  });

  // чьё: слово пользователя 16 нояб. — «вместо скрытия»: пустых обработчиков отказа у запросов страницы нет
  it("в коде страницы нет запроса к флоту с пустым обработчиком отказа: молчит только quietly", () => {
    const src = join(__dirname, "..");
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));
    /** запрос к флоту, чей отказ пойман и выброшен: .catch(() => {}), .catch(() => null), второй обработчик then — пустой */
    const EMPTY = /\.catch\(\(\)\s*=>\s*(\{\s*\}|null|undefined)\)|,\s*\(\)\s*=>\s*\{\s*\}\)/;
    const silent = files(src).filter((f) => !f.includes(join("src", "mock"))).flatMap((f) => readFileSync(f, "utf8").split("\n").filter((line) => EMPTY.test(line)).map(() => relative(src, f).replaceAll("\\", "/"))).sort();
    // api.ts — quietly: одно место на два молчащих запроса; lib/push.ts — подписка браузера на уведомления, не запрос к флоту
    expect(silent).toEqual(["api.ts", "lib/push.ts"]);
  });
});
