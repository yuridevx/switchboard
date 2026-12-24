// «Чем пользуются люди» в «Документах»: обзор по фичам и строка в записи фичи. Числа — из ответа службы, экран их не пересчитывает.
// чьё: дизайн «чем пользуются люди» (d-usage), 23 дек. 2026
import { useGet, type UseRow } from "@sb/protocol";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { failedReads } from "../shell/FailedBar.tsx";
import { useFleet } from "../store/fleet.ts";
import { all, at, docs, one } from "../test-docs.tsx";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

const none = { stuck: 0, refused: 0, again: 0, slow: 0, left: 0 }, ME = "~yuri@example.com";
const by = (person: string, n: number, days: number, phone = 0) => ({ person, n, days, phone, last: 1 });
/** Служба ответила этим; Error — отказала. */
function answers(r: { of: number; rows: UseRow[] } | Error) {
  const call = apiModule.api.call.bind(apiModule.api);
  return vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, i: never, o: never) => { if (def !== useGet) return call(def as never, i, o); if (r instanceof Error) throw r; return r; }) as never);
}
const group = (sign: string) => one(`[data-sign="${sign}"]`), names = (sign: string) => [...(group(sign)?.querySelectorAll("[data-page]") ?? [])].map((x) => (x.querySelector("b") ?? x).textContent);
const line = () => one("[data-use-line]")?.textContent?.replace(/\s+/g, " ").trim();

beforeEach(() => fleetUp());
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("обзор «Чем пользуются люди»", () => {
  it("четыре группы; фича с тегом «держим» — не в «Никто»; строка — столбцом на человека и словами о запинках", async () => {
    docs("/docs/sb/page/use");
    await waitFor(() => expect(names("stuck")).toEqual(["Новая сессия", "Откат разговора"]));
    expect([names("none"), names("keep")]).toEqual([["Копия разговора", "Голос", "Расход"], ["Telegram"]]);
    expect(names("ok")).toEqual(["Список сессий", "Сообщение сессии", "Ответ на вопрос", "Смена модели"]);
    const row = one('[data-page="rewind"]')!;
    // полоска меряет дни — рядом с ней дни, разы мельче: «45» с полоской как у «5» читали ошибкой
    expect([...row.querySelectorAll(".ucell")].map((x) => x.textContent)).toEqual(["3 дня6 раз", "1 день1 раз"]);
    expect([...row.querySelectorAll(".ucell")].map((x) => !!x.querySelector("svg"))).toEqual([false, true]);
    expect(row.querySelectorAll(".ucell")[1].getAttribute("title")).toBe("1 раз, 1 день из 30, с телефона 1")
    expect(row.querySelector(".ustuck")!.textContent).toBe("1 отказ · 2 долгих ожидания");
    expect(one('[data-page="session-open"] .ucell.no')!.textContent).toBe("—");
  });
  it("нажали на фичу — открылась её запись", async () => {
    docs("/docs/sb/page/use");
    await waitFor(() => expect(names("none")).toHaveLength(3));
    fireEvent.click(one('[data-page="voice"]')!);
    await waitFor(() => expect(at().textContent).toBe("/docs/sb/page/voice"));
  });
  it("есть только там, где есть записи фич", async () => {
    docs("/docs/bot/page/log");
    await waitFor(() => expect(one('.tviews [data-page="log"]')).toBeTruthy());
    expect(one('.tviews [data-page="use"]')).toBeNull();
  });
  it("не админ видит свои действия — и заголовки говорят о нём, а не «никто»", async () => {
    answers({ of: 12, rows: [{ page: "fork", sign: "none", ...none, people: [] }, { page: "voice", sign: "ok", ...none, people: [by(ME, 2, 1)] }] });
    act(() => useFleet.setState((s) => ({ you: { ...s.you!, admin: false } })));
    docs("/docs/sb/page/use");
    await waitFor(() => expect(names("none")).toEqual(["Копия разговора"]));
    expect(all(".tuses h3").map((x) => x.textContent)).toEqual(["Вы — ни разу 1", "Пользуетесь 1"]);
  });
  it("записи фичи в проекте нет — имя видно, открыть нечего", async () => {
    answers({ of: 3, rows: [{ page: "gone-page", sign: "none", ...none, people: [] }] });
    docs("/docs/sb/page/use");
    await waitFor(() => expect(names("none")).toEqual(["gone-page"]));
    expect(one(".tuses")!.firstElementChild!.textContent).toBe("за 3 дня");
    expect(one<HTMLButtonElement>('[data-page="gone-page"]')!.disabled).toBe(true);
  });
  it("счёта ещё нет — так и сказано, «никто» не названо; служба отказала — причина и «Повторить»", async () => {
    answers({ of: 0, rows: [{ page: "fork", sign: "none", ...none, people: [] }] });
    const { unmount } = docs("/docs/sb/page/use");
    await waitFor(() => expect(one(".tmain .hole")?.textContent).toBe("Действий пока не записано"));
    expect(all("[data-sign]")).toEqual([]);
    unmount();
    reads.clear();
    vi.restoreAllMocks();
    answers(new Error("история не ответила"));
    docs("/docs/sb/page/use");
    await waitFor(() => expect(one(".tmain .hole")?.textContent).toBe("история не ответилаПовторить"));
  });
});

describe("раздел у записи фичи", () => {
  // чьё: дизайн d-usage, «Знаки и решения» — «счёт отказов с их словом»; дела владельца руками 24 дек.: нажал на «6 отказов», ждал причин
  it("кто, сколько раз и в скольких днях, с телефона, где споткнулись, чем отказано и когда", async () => {
    docs("/docs/sb/page/rewind");
    await waitFor(() => expect(line()).toMatch(/^yuri 6 раз, 3 дня из 30anya 1 раз, 1 день из 30 11 отказ: «Файлы к этому сообщению не вернуть» · 2 долгих ожидания · последний раз \d+ \S+$/));
    expect(one("[data-use-line] .bad")).toBeTruthy();
  });
  it("слов отказа несколько — частое первым, у каждого счёт", async () => {
    answers({ of: 30, rows: [{ page: "rewind", sign: "stuck", ...none, stuck: 6, refused: 6, words: { busy: 2, timeout: 4 }, people: [by(ME, 41, 12)] }] });
    docs("/docs/sb/page/rewind");
    await waitFor(() => expect(line()).toBe("yuri 41 раз, 12 дней из 306 отказов: «Нет ответа» 4, «Занято» 2"));
  });
  // чьё: page/d-project-map, «Чего-то нет» — счёта нет, и всё; коробка 23 дек.: красная полоса стояла над каждой записью фичи
  it("счёт не ответил — строки нет, и полоса отказов о нём молчит", async () => {
    answers(new Error("история не ответила"));
    docs("/docs/sb/page/rewind");
    await waitFor(() => expect(reads.getQueryCache().find({ queryKey: [useGet.name, {}], exact: true })?.state.status).toBe("error"));
    expect([line(), failedReads(reads, []).filter((x) => x.startsWith(useGet.name))]).toEqual([undefined, []]);
  });
  it("никто не трогал — так и сказано; у записи другого вида строки нет", async () => {
    const { unmount } = docs("/docs/sb/page/voice");
    await waitFor(() => expect(line()).toBe("никто за 30 дней"));
    unmount();
    docs("/docs/sb/page/charter");
    await waitFor(() => expect(one("iframe[name=sb-doc]")).toBeTruthy());
    expect(line()).toBeUndefined();
  });
});
