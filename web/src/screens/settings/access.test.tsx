// Кто входит во флот: пропуска и люди — действия, которые меняют доступ. Каждое видно по запросу, а отзыв и удаление сперва спрашивают.
// чьё: разметка тестов pmx6r0757-w588 — до неё этих экранов не открывал или этих кнопок не нажимал ни один тест.
import { invite, passes, peopleRemove, peopleSet, projectSet, revoke, type PassRow } from "@sb/protocol";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import type { Mock } from "../../mock/fleet.ts";
import { staleBy } from "../../reads.ts";
import { useFleet } from "../../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { Passes } from "./Passes.tsx";
import { People } from "./People.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock, spy: { mock: { calls: unknown[][] } };
beforeEach(async () => {
  mock = await fleetUp();
  spy = vi.spyOn(apiModule.api, "call");
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const sent = (def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1]);
const you = () => useFleet.getState().you!;
/** Страница подтверждения, которая сейчас открыта. */
const step = () => document.querySelector<HTMLElement>("[data-step]");
const press = (name: string | RegExp, where: HTMLElement = document.body) => fireEvent.click(within(where).getByRole("button", { name }));

describe("«Пропуска»", () => {
  const rowOf = (kid: string) => screen.getByText(kid).closest("tr")!;
  /** Пропуска флота, как их отдаёт служба: показ начинается с них. */
  async function open(): Promise<PassRow[]> {
    const { passes: rows } = await waitFor(() => apiModule.api.call(passes, {}));
    page(<Passes />, "/settings/passes");
    await waitFor(() => expect(rowOf(rows[0].kid)).toBeTruthy());
    return rows;
  }

  it("отзыв спрашивает и называет, чей это пропуск; до согласия запроса нет; уходит номер именно этой строки", async () => {
    const other = (await open()).find((p) => !p.addr.startsWith("@") && !p.wait && p.addr !== you().addr)!;
    press("Отозвать", rowOf(other.kid));
    await waitFor(() => expect(step()?.textContent).toContain(`Отозвать пропуск «${other.addr.split("~")[0]}»`));
    expect(step()!.textContent).toContain(other.person.slice(1));
    expect(sent(revoke)).toEqual([]);
    press("Отозвать", step()!);
    await waitFor(() => expect(sent(revoke)).toEqual([{ kid: other.kid }]));
  });

  it("свой пропуск и пропуск машины предупреждают о последствии: страница выйдет из флота, машина уйдёт из него", async () => {
    const rows = await open();
    const mine = rows.find((p) => p.addr === you().addr)!, machine = rows.find((p) => p.addr.startsWith("@") && !p.wait)!;
    press("Отозвать", rowOf(mine.kid));
    await waitFor(() => expect(step()?.textContent).toContain("Эта страница сразу выйдет из флота"));
    press("Отмена", step()!);
    await waitFor(() => expect(step()).toBeNull());
    press("Отозвать", rowOf(machine.kid));
    await waitFor(() => expect(step()?.textContent).toContain("Машина уйдёт из флота"));
    expect(sent(revoke)).toEqual([]);
  });

  it("приглашение устройству — на себя: имя и свой адрес; негодное имя кнопку не открывает", async () => {
    await open();
    const name = screen.getByLabelText("Имя устройства"), give = () => screen.getByRole<HTMLButtonElement>("button", { name: "Выдать приглашение" });
    fireEvent.change(name, { target: { value: "мой телефон" } });
    expect(give().disabled).toBe(true);
    fireEvent.change(name, { target: { value: "tablet" } });
    fireEvent.click(give());
    await waitFor(() => expect(sent(invite)).toEqual([{ addr: `tablet${you().person}` }]));
    await waitFor(() => expect(step()?.textContent).toContain("Ссылка для устройства"));
  });
});

describe("«Люди»", () => {
  const anya = () => mock.state.people.find((p) => p.name === "Аня")!;
  const open = async () => (page(<People />, "/settings/people"), void (await screen.findByText("Аня")));

  it("проект человеку: проекту уходит его состав с этим человеком или без него; админ — отдельным словом; себя админства не лишить", async () => {
    await open();
    const box = screen.getAllByRole<HTMLInputElement>("checkbox", { name: /^Аня в проекте / });
    const free = box.find((b) => !b.checked)!, held = box.find((b) => b.checked)!;
    const of = (b: HTMLElement) => { const { id, members } = mock.state.projects.find((p) => b.getAttribute("aria-label") === `Аня в проекте ${p.name}`)!; return { project: id, members: [...members] }; };
    const [gets, loses] = [of(free), of(held)];
    fireEvent.click(free);
    await waitFor(() => expect(sent(projectSet)).toEqual([{ ...gets, members: [...gets.members, anya().person] }]));
    await waitFor(() => expect(free.checked).toBe(true));
    fireEvent.click(held);
    await waitFor(() => expect(sent(projectSet)[1]).toEqual({ ...loses, members: loses.members.filter((p) => p !== anya().person) }));
    await waitFor(() => expect(held.checked).toBe(false));
    fireEvent.click(screen.getByRole("switch", { name: "Аня — админ" }));
    await waitFor(() => expect(sent(peopleSet)[0]).toEqual({ person: anya().person, admin: true }));
    expect(screen.getByRole<HTMLInputElement>("switch", { name: "Юра — админ" }).disabled).toBe(true);
  });

  // чьё: дизайн «Единый API», вторая пачка — устройства записаны у пропусков; «на связи» человека — открытая страница, а не его машина
  it("устройства и лампа человека — из пропусков: машина на связи лампы не зажигает, открытая страница — зажигает", async () => {
    const own = (seat: string) => mock.state.passes.find((p) => p.person === anya().person && p.addr.startsWith(seat))!;
    Object.assign(own("pult"), { online: false });
    expect(own("@").online).toBe(true);
    await open();
    const line = () => screen.getByText("Аня").closest("tr")!, lamp = () => within(line()).queryByRole("img", { name: "на связи" });
    await waitFor(() => expect(within(line()).getByText("pult")).toBeTruthy());
    expect(lamp()).toBeNull();
    Object.assign(own("pult"), { online: true });
    staleBy({ type: "changed", from: ".fleet", what: "presence" }, false);
    await waitFor(() => expect(lamp()).toBeTruthy());
  });

  it("удаление из флота спрашивает и называет последствие; уходит адрес этого человека; у себя такого пункта нет", async () => {
    await open();
    const person = anya().person;
    press("Действия: Юра");
    await screen.findByText("Назвать…");
    expect(screen.queryByText(/^Удалить/)).toBeNull();
    press("Действия: Юра");
    press("Действия: Аня");
    fireEvent.click(await screen.findByText(/^Удалить/));
    await waitFor(() => expect(step()?.textContent).toContain("Удалить Аня из флота?"));
    expect(step()!.textContent).toContain("Его пропуска будут отозваны");
    expect(sent(peopleRemove)).toEqual([]);
    press("Удалить", step()!);
    await waitFor(() => expect(sent(peopleRemove)).toEqual([{ person }]));
  });

  it("устройство человека: приглашение из его строки уходит с его адресом, дальше — ссылка", async () => {
    await open();
    press("Действия: Аня");
    fireEvent.click(await screen.findByText("Пригласить устройство…"));
    fireEvent.change(await screen.findByLabelText("Имя устройства"), { target: { value: "tablet" } });
    press("Выдать приглашение", step()!);
    await waitFor(() => expect(sent(invite)).toEqual([{ addr: `tablet${anya().person}` }]));
    await waitFor(() => expect(step()?.textContent).toContain("#invite="));
  });

  it("новый человек: приглашение с пометкой «новый»; кто уже во флоте — кнопка закрыта и сказано почему", async () => {
    await open();
    const mail = screen.getByLabelText("Пригласить человека"), give = () => screen.getByRole<HTMLButtonElement>("button", { name: "Пригласить" });
    fireEvent.change(mail, { target: { value: anya().person.slice(1).toUpperCase() } });
    expect(give().disabled).toBe(true);
    expect(screen.getByText(/Уже во флоте/)).toBeTruthy();
    fireEvent.change(mail, { target: { value: "new@example.com" } });
    fireEvent.click(give());
    await waitFor(() => expect(sent(invite)).toEqual([{ addr: "pult~new@example.com", fresh: true }]));
  });
});
