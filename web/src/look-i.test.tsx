// Пробы общих правил страницы: два экрана говорят об одном одинаково.
import { CallError, hireGet, prefsGet, prefsSet, sessionRead, type SessionRow } from "@sb/protocol";
import { act as step, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&hired");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "./api.ts";
import { ModelPicker } from "./lib/ModelPicker.tsx";
import { setLocal } from "./lib/local.ts";
import { Machine } from "./screens/Machine.tsx";
import { Machines } from "./screens/fleet/Machines.tsx";
import { Work } from "./screens/Work.tsx";
import { Peek } from "./screens/WorkPeek.tsx";
import { Conversation } from "./session/Conversation.tsx";
import { NewForm } from "./shell/NewSession.tsx";
import { Shell } from "./shell/Shell.tsx";
import { useFleet } from "./store/fleet.ts";
import { fleetDown, fleetUp, page } from "./test-fleet.tsx";

const Talk = () => <Conversation callsign={useParams().callsign!} />;
const at = (path: string) => page(<Routes>
  <Route element={<Shell />}><Route path="/work/:callsign?" element={<Work />} /><Route path="/fleet/machines" element={<Machines />} /></Route>
  <Route path="/machine/:name" element={<Machine />} /><Route path="/new" element={<NewForm />} /><Route path="/talk/:callsign" element={<Talk />} />
</Routes>, path);
/** Ответ службы — подменой: change получает настоящий. */
const answers = (def: unknown, change: (input: any, real: () => Promise<any>) => unknown) => {
  const real = apiModule.api.call;
  apiModule.api.call = (async (d: never, input: never, o: never) => ((d as unknown) === def ? change(input, () => real(d, input, o)) : real(d, input, o))) as never;
};
/** Настройки человека отдаёт read; ответ — что странице записала. */
const prefs = (read: () => unknown) => { const saved: any[] = []; answers(prefsGet, read); answers(prefsSet, (i) => (saved.push(i.value), {})); return saved; };
/** Во флоте только эти сессии: остальное картины — как у мока. */
const only = (...rows: Array<Partial<SessionRow> & { like: string; callsign?: string }>) => {
  const { sessions } = useFleet.getState();
  useFleet.setState({ sessions: Object.fromEntries(rows.map(({ like, ...o }) => { const s = { ...sessions[like], ask: null, unread: [], wait: undefined, rest: undefined, background: undefined, ...o } as SessionRow; return [s.callsign, s]; })) });
};
const me = () => useFleet.getState().you!.person;
const lamp = () => document.querySelectorAll('nav [aria-label="ждут вас"]').length > 0;
/** Знаки строк списка, кроме открытой сейчас сессии: её экран открывает сам. */
const OPEN = { like: "site@laptop", state: "idle" } as const;
const marks = () => [...document.querySelectorAll<HTMLElement>("[data-call]")].filter((x) => x.dataset.call !== OPEN.like).map((x) => x.querySelector<HTMLElement>("svg.st")!.dataset.st);
beforeEach(() => fleetUp());
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("лампа, фильтр и знак строки", () => {
  const filter = (states: string[]) => (answers(prefsGet, () => ({ values: { filters: [{ id: "f1", name: "Мой", who: "all", states }] } })), setLocal("work.filter", "f1"));
  /** Свой фильтр прочитан и стоит: до этого список идёт по встроенному. */
  const chosen = () => waitFor(() => expect(document.querySelector('[aria-label="Фильтр списка"]')?.textContent).toBe("Мой"));
  it("законченное, но не прочитанное: лампа горит — и в «Ждут вас» оно есть", async () => {
    only(OPEN, { like: "bench@build-32", state: "idle", unread: [me()] });
    filter(["wait"]);
    at("/work/site@laptop");
    await chosen();
    expect(lamp()).toBe(true);
    await waitFor(() => expect(marks()).toEqual(["done"]));
  });
  it("не прочитанное на потерянной машине и на спящей: в списке никто не зовёт — лампа не горит", async () => {
    const { machines } = useFleet.getState(), off = Object.values(machines).find((m) => !m.online && m.kind !== "hired" && m.kind !== "scripts")!;
    only(OPEN, { like: "train@night", unread: [me()] }, { like: "train@night", callsign: `x@${off.name}`, unread: [me()] });
    setLocal("work.filter", "all");
    at("/work/site@laptop");
    await waitFor(() => expect(marks().sort()).toEqual(["asleep", "off"]));
    expect(lamp()).toBe(false);
  });
  it("«Работают» — те, у кого знак работы: сессия потерянной машины в них не стоит", async () => {
    const { machines } = useFleet.getState(), off = Object.values(machines).find((m) => !m.online && m.kind !== "hired" && m.kind !== "scripts")!;
    only(OPEN, { like: "bench@build-32" }, { like: "bench@build-32", callsign: `x@${off.name}` });
    filter(["run"]);
    at("/work/site@laptop");
    await chosen();
    await waitFor(() => expect(marks()).toEqual(["busy"]));
  });
});

describe("настройки человека", () => {
  /** Ответ, который придёт, когда скажет тест. */
  const slow = (values: object) => { const gives: Array<() => void> = []; return { read: () => new Promise((r) => gives.push(() => r({ values }))), give: () => step(async () => { for (const g of gives) g(); await vi.advanceTimersByTimeAsync(50); }) }; };
  const pinFirst = async () => {
    page(<ModelPicker onPick={() => {}} face="модель" />);
    fireEvent.click(screen.getByRole("button", { name: "Модель" }));
    const pin = (await screen.findAllByRole("button", { name: /^Закрепить / }))[0];
    fireEvent.click(pin);
    return pin.closest<HTMLElement>("[data-offer]")!.dataset.offer;
  };
  it("закрепил модель, пока закреплённое ещё не прочитано: прежние закрепы целы", async () => {
    const got = slow({ "models.pins": ["claude/a", "claude/b"] }), saved = prefs(got.read), id = await pinFirst();
    await got.give();
    expect(saved).toEqual([["claude/a", "claude/b", id]]);
  });
  it("закреплённое не прочиталось вовсе: нажатие ничего не стирает", async () => {
    const saved = prefs(() => { throw new CallError("records_failed", "хранилище не ответило"); });
    await pinFirst();
    await step(async () => void (await vi.advanceTimersByTimeAsync(50)));
    expect(saved).toEqual([]);
  });
  it("собрал фильтр, пока прежние ещё не прочитаны: прежние целы", async () => {
    const got = slow({ filters: [{ id: "f0", name: "Старый", who: "all" }] }), saved = prefs(got.read);
    at("/work/site@laptop");
    fireEvent.click(await waitFor(() => { const x = document.querySelector('[aria-label="Фильтр списка"]'); expect(x).toBeTruthy(); return x!; }));
    fireEvent.click(await screen.findByText("Свои фильтры…"));
    fireEvent.click(await screen.findByText("Новый фильтр"));
    fireEvent.change(await screen.findByLabelText("Название"), { target: { value: "Новый" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await got.give();
    expect(saved.map((v) => v.map((f: any) => f.name))).toEqual([["Старый", "Новый"]]);
  });
});

describe("заказанный компьютер", () => {
  it("экран спящего говорит то же, что список машин: спит — без беды и без «Поставить заново»", async () => {
    const { machines } = useFleet.getState();
    useFleet.setState({ machines: { ...machines, night: { ...machines.night, keeper: false } } });
    at("/machine/night");
    await screen.findByRole("heading", { name: "night" });
    await waitFor(() => expect(document.body.textContent).toContain("спит"));
    expect(document.body.textContent).not.toMatch(/без связи|нет связи/);
    expect(screen.queryByRole("button", { name: "Поставить заново" })).toBeNull();
  });
  it("просьба уже подняла его: форма новой сессии говорит «просыпается», как список машин, а не прежнюю причину", async () => {
    answers(hireGet, async (_, real) => { const r = await real(); return { ...r, orders: r.orders.map((o: any) => (o.name === "gpu" ? { ...o, waits: 1 } : o)) }; });
    at("/fleet/machines");
    await waitFor(() => expect(document.querySelector('[data-order="gpu"]')?.textContent).toMatch(/поднимается|просыпается/));
    cleanup();
    at("/new");
    await waitFor(() => expect(screen.getAllByText("gpu").length).toBeGreaterThan(0));
    await step(async () => void (await vi.advanceTimersByTimeAsync(300)));
    const chip = screen.getAllByText("gpu")[0].closest("label")!;
    expect(chip.textContent).toMatch(/поднимается|просыпается/);
    expect(chip.textContent).not.toContain("не встал");
  });
  it("открыл законченную на спящем: «прочитано» спящий не примет — красного отказа нет", async () => {
    const asked: string[] = [];
    answers(sessionRead, (i) => { asked.push(i.to); throw new CallError("asleep", "компьютер night спит: его поднимет сообщение сессии или session_open"); });
    only({ like: "train@night", unread: [me()] });
    at("/talk/train@night");
    await waitFor(() => expect(document.querySelector("[data-conv]")).toBeTruthy());
    await step(async () => void (await vi.advanceTimersByTimeAsync(300)));
    expect([asked, screen.queryByText(/Не получилось: session.read/)]).toEqual([[], null]);
  });
});

describe("чья сессия и какая модель", () => {
  it("сессию открыла сессия другого человека: не моя — и на экране машины названо, чья", async () => {
    const { sessions } = useFleet.getState(), hers = Object.values(sessions).find((s) => s.by.includes("~") && !s.by.endsWith(me()))!;
    useFleet.setState({ sessions: { [hers.callsign]: hers, "kid@build-32": { ...sessions["bench@build-32"], callsign: "kid@build-32", by: hers.callsign, openerSerial: hers.serial } } });
    at("/machine/build-32");
    const row = await waitFor(() => { const x = document.querySelector('[data-call="kid@build-32"]'); expect(x).toBeTruthy(); return x!; });
    const owner = hers.by.split("~")[1].split("@")[0];
    expect(row.textContent).toContain(owner);
  });
  it("модель названа одним именем: в карточке списка — тем же, что в шапке разговора", async () => {
    const s = { ...useFleet.getState().sessions["bench@build-32"] }, face = () => document.querySelector(".mp-word")?.textContent;
    const it: SessionRow = { ...s, spec: { ...s.spec, key: "gemini", model: "gemini-4-neon-high", effort: undefined } };
    useFleet.setState({ sessions: { [it.callsign]: it } });
    page(<><Conversation callsign={it.callsign} /><Peek s={it} st="busy" above={[]} at={{ x: 0, y: 0 }} /></>);
    await waitFor(() => expect(face()).toBe("Gemini 4 Neon"));
    expect(document.querySelector(".pk-foot")!.textContent).toContain(face()!);
  });
  it("у заказанного компьютера Host упал, служба жива: поднять Host можно и у него", async () => {
    const { machines } = useFleet.getState();
    useFleet.setState({ machines: { ...machines, "build-32": { ...machines["build-32"], online: false, keeper: true } } });
    at("/machine/build-32");
    expect(await screen.findByRole("button", { name: "Перезапустить Host" })).toBeTruthy();
  });
});

// memory.say отвечает словом проверки записи (memory/core/src/check.ts), board.do — словом taken: страница говорит их по-русски и к месту
describe("слова отказов", () => {
  it.each(["conflict", "bad_record", "no_writer", "no_head", "refused"])("«Да» о записи не принято: %s — словом человека", (word) => {
    expect(apiModule.sayError(new CallError(word, "причина"))).toMatch(/^[А-Я].*: причина$/);
  });
  it("тикет взят другим — не «Адрес занят»", () => expect(apiModule.sayError(new CallError("taken", "тикет уже взят"))).not.toContain("Адрес"));
});
