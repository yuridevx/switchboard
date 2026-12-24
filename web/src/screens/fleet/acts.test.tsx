// Действия над всем флотом: сборка, перезапуск Host, удаление провайдера, приглашение машины. Опасное сперва спрашивает и называет, кого
// коснётся; уходит ровно то, что названо.
// чьё: разметка тестов pmx6r0757-w588 — до неё этих кнопок не нажимал ни один тест.
import { buildsDeploy, buildsList, invite, keysList, keysRemove, keysSet, partRestart } from "@sb/protocol";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { useFleet } from "../../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { Accounts } from "./Accounts.tsx";
import { Machines } from "./Machines.tsx";
import { Releases } from "./Releases.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let spy: { mock: { calls: unknown[][] } };
beforeEach(async () => {
  await fleetUp();
  spy = vi.spyOn(apiModule.api, "call");
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const sent = (def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1]);
/** Страница подтверждения, которая сейчас открыта. */
const step = () => document.querySelector<HTMLElement>("[data-step]")!;
const press = (name: string | RegExp, where: HTMLElement = document.body) => fireEvent.click(within(where).getByRole("button", { name }));
const asked = (title: string) => waitFor(() => expect(step()?.textContent).toContain(title));

// чьё: слово code-chief 23 дек. — «„на связи, но сборка старая“ видно словами»; в моке отстала anya-pc, base2 без связи
it("список машин называет ту, что на связи и не на назначенной сборке, — только её", async () => {
  page(<Machines />, "/fleet/machines");
  await screen.findByText("на связи, но стоит сборка 411, назначена 412");
  const said = screen.getAllByText(/, назначена \d+$/);
  expect(said.map((x) => within(x.closest(".card") as HTMLElement).getByText("anya-pc").textContent)).toEqual(["anya-pc"]);
});

describe("«Выпуски»", () => {
  const rowOf = (text: string) => screen.getByText(text).closest("tr")!;
  /** Сборки и закрепления флота, как их отдаёт служба: показ начинается с них. */
  async function open() {
    const { stable, pins, builds } = await waitFor(() => apiModule.api.call(buildsList, {}));
    page(<Releases />, "/fleet/releases");
    await screen.findByText(`Сборка ${stable}`);
    return { stable: stable!, pins, older: builds.find((b) => b.build < stable!)!.build, names: Object.keys(useFleet.getState().machines) };
  }

  it("откат флота называет машины, которых коснётся, и закреплённые, которых нет; уходит сборка без машины", async () => {
    const { older, pins, names } = await open();
    expect(Object.keys(pins).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("radio", { name: "Сборки" }));
    press("Откатить флот сюда", (await screen.findByText(String(older))).closest("tr")!);
    await asked(`Откатить флот на сборку ${older}?`);
    const [touched, kept] = step().textContent.split("Не меняются, закреплены");
    expect(names.filter((m) => touched.includes(`${m} · `)).sort()).toEqual(names.filter((m) => !(m in pins)).sort());
    expect(Object.keys(pins).every((m) => kept.includes(m))).toBe(true);
    expect(sent(buildsDeploy)).toEqual([]);
    press("Откатить флот", step());
    await waitFor(() => expect(sent(buildsDeploy)).toEqual([{ build: older }]));
  });

  it("закрепление пачкой — запрос на каждую выбранную машину и ни на какую другую; снять закрепление — сборка null этой машине", async () => {
    const { older, pins } = await open();
    const [held] = Object.keys(pins), free = ["laptop", "server"].filter((m) => !(m in pins));
    for (const m of free) fireEvent.click(await screen.findByRole("checkbox", { name: `Выбрать ${m}` }));
    press("Закрепить выбранные…");
    fireEvent.click(await screen.findByRole("menuitem", { name: new RegExp(`на сборке ${older}`) }));
    await asked(`на сборке ${older}?`);
    press("Закрепить", step());
    await waitFor(() => expect(sent(buildsDeploy)).toEqual(free.map((machine) => ({ build: older, machine }))));
    press("Снять закрепление", rowOf(held));
    await asked(`Вернуть ${held} на сборку флота?`);
    press("Вернуть", step());
    await waitFor(() => expect(sent(buildsDeploy).at(-1)).toEqual({ build: null, machine: held }));
  });

  it("перезапуск Host спрашивает и уходит Keeper этой машины", async () => {
    await open();
    press("Перезапустить Host", rowOf("server"));
    await asked("Перезапустить Host на server?");
    expect(sent(partRestart)).toEqual([]);
    press("Перезапустить", step());
    await waitFor(() => expect(sent(partRestart)).toEqual([{ to: ".keeper@server", part: "host" }]));
  });
});

// чьё: pmx6r0757-w1194, проба code-think 24 дек. — страница говорила «Провайдер сохранён», а стёртое оставалось
it("провайдер: стёр адрес, настройки и окружение, сохранил — их нет; остальное, что показывала форма, на месте", async () => {
  const own = async () => { const k = (await apiModule.api.call(keysList, {})).keys.find((x) => x.name === "orca")!; return [k.base, k.settings, k.env]; };
  await waitFor(() => apiModule.api.call(keysSet, { name: "orca", protocol: "anthropic", base: "https://api.orca.example", settings: { a: 1 }, env: { X: "1" } }));
  const edit = async (wipe: string[]) => {
    page(<Accounts part="providers" />, "/fleet/providers");
    fireEvent.click(await screen.findByRole("button", { name: "Действия: провайдер orca" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Изменить" }));
    for (const l of wipe) fireEvent.change(await screen.findByLabelText(l), { target: { value: "" } });
    press("Сохранить");
    await waitFor(() => expect(screen.queryByLabelText("Настройки сессии")).toBeNull());
    cleanup();
  };
  await edit([]);
  expect(await waitFor(own)).toEqual(["https://api.orca.example", { a: 1 }, { X: "1" }]);
  await edit(["Адрес API", "Настройки сессии", "Окружение сессии"]);
  expect(await waitFor(own)).toEqual([undefined, undefined, undefined]);
});
it("удаление провайдера: сперва проба — сессии, которые останутся без модели, названы; удаление уходит после согласия", async () => {
  const { sessions } = useFleet.getState(), on = Object.values(sessions).filter((s) => s.spec.key === "orca").map((s) => s.callsign);
  page(<Accounts part="providers" />, "/fleet/providers");
  fireEvent.click(await screen.findByRole("button", { name: "Действия: провайдер orca" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Удалить…" }));
  await asked("Удалить провайдера orca?");
  expect(on.length).toBeGreaterThan(0);
  expect(on.filter((c) => !step().textContent.includes(c))).toEqual([]);
  expect(sent(keysRemove)).toEqual([{ name: "orca", probe: true }]);
  press("Удалить", step());
  await waitFor(() => expect(sent(keysRemove).slice(1)).toEqual([{ name: "orca" }]));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Действия: провайдер orca" })).toBeNull());
});

it("приглашение машины: вид уходит в приглашении; команда установки несёт выданное; негодное имя кнопку не открывает", async () => {
  page(<Machines />, "/fleet/machines");
  press("Добавить машину");
  const name = await screen.findByLabelText("Имя машины"), give = () => screen.getByRole<HTMLButtonElement>("button", { name: "Выдать приглашение" });
  fireEvent.change(name, { target: { value: "мой сервер" } });
  expect(give().disabled).toBe(true);
  fireEvent.change(name, { target: { value: "builder" } });
  fireEvent.click(screen.getByRole("radio", { name: "Для скриптов" }));
  fireEvent.click(screen.getByRole("radio", { name: "Linux" }));
  fireEvent.click(give());
  await waitFor(() => expect(sent(invite)).toEqual([{ addr: "@builder", kind: "scripts" }]));
  await waitFor(() => expect(document.querySelector(".codebox")?.textContent).toMatch(/echo 'home:[^']+' \| .*install --base/));
});
