// Ответ человека: машина ждёт его под собственным текстом каждого вопроса и на все вопросы сразу; подписи действий — из договора.
import { ACTION_WORD, type Ask } from "@sb/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import { openFleet, useRooms } from "./fleet.ts";
import { Today } from "./Lists.tsx";
import { TalkPage } from "./Talk.tsx";
import { C, ME, testWire } from "./test-wire.ts";

let wire: ReturnType<typeof testWire>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));
beforeEach(async () => {
  localStorage.clear();
  wire = testWire();
  wire.state.on["people.list"] = () => ({ people: [], projects: [] });
  await connect();
  openFleet();
});
afterEach(cleanup);

const Cards = () => <Today rooms={useRooms()} />;
const show = async (ask: Omit<Ask, "id" | "at">, where: "card" | "talk") => {
  wire.picture({ state: "waiting", ask: { id: "q1", at: 1, to: ME, ...ask } });
  await act(async () => void render(where === "card" ? <Cards /> : <TalkPage callsign={C} />));
};
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const said = () => wire.asked("answer").map(({ to, ask, answer }) => ({ to, ask, answer }));
const buttons = () => screen.getAllByRole("button").map((b) => b.textContent);

// в строке сессии текст может быть короче самого вопроса
const ONE = { kind: "question" as const, text: "Каким ключом?", options: [{ label: "Заказ" }, { label: "Запрос" }], input: { questions: [{ question: "Каким ключом отбивать повтор?", options: [{ label: "Заказ" }, { label: "Запрос" }] }] } };

test("ответ одним нажатием — под собственным текстом вопроса: и с карточки, и из разговора", async () => {
  for (const where of ["card", "talk"] as const) {
    await show(ONE, where);
    await press("Запрос");
    cleanup();
  }
  const right = { to: C, ask: "q1", answer: { answers: { "Каким ключом отбивать повтор?": "Запрос" } } };
  expect(said()).toEqual([right, right]);
});

test("вопросов несколько или выбор не один — на карточке кнопок нет; в разговоре ответ уходит только полным", async () => {
  const two = { ...ONE, input: { questions: [...ONE.input.questions, { question: "Когда?", options: [{ label: "Сейчас" }] }] } };
  await show(two, "card");
  expect(screen.queryByRole("button", { name: "Запрос" })).toBeNull();
  cleanup();
  await show({ ...ONE, input: { questions: [{ ...ONE.input.questions[0], multiSelect: true }] } }, "card");
  expect(screen.queryByRole("button", { name: "Запрос" })).toBeNull();
  cleanup();

  await show(two, "talk");
  await press("Запрос");
  await press("Ответить");
  expect(said()).toEqual([]);
  await press("Сейчас");
  await press("Ответить");
  expect(said().map((x) => x.answer)).toEqual([{ answers: { "Каким ключом отбивать повтор?": "Запрос", "Когда?": "Сейчас" } }]);
});

test("разрешение и план — подписями договора, каждая своим действием; причина уходит с отказом", async () => {
  await show({ kind: "permission", text: "Удалить папку" }, "card");
  await press(ACTION_WORD.permission.deny);
  expect(said().at(-1)!.answer).toEqual({ action: "deny" });
  cleanup();
  for (const kind of ["permission", "plan"] as const) {
    const words = ACTION_WORD[kind];
    await show({ kind, text: "Удалить папку", options: Object.values(words).map((label) => ({ label })) }, "talk");
    expect(buttons()).toEqual(expect.arrayContaining(Object.values(words)));
    await press(words.allow_always);
    expect(said().at(-1)!.answer).toEqual({ action: "allow_always" });
    fireEvent.change(screen.getByLabelText(/Почему нет|Что доработать/), { target: { value: "не сюда" } });
    await press(words.deny);
    expect(said().at(-1)!.answer).toEqual({ action: "deny", message: "не сюда" });
    cleanup();
  }
  // запоминать нечего — «Разрешать всегда» вопрос не называет, и кнопки нет
  await show({ kind: "permission", text: "Удалить папку", options: [{ label: "Разрешить" }, { label: "Отклонить" }] }, "talk");
  expect(buttons()).not.toContain(ACTION_WORD.permission.allow_always);
  expect(buttons()).toEqual(expect.arrayContaining(["Разрешить", "Отклонить"]));
});

const schema = { type: "object", required: ["host", "kind"], properties: { host: { type: "string", title: "Сервер" }, port: { type: "integer", title: "Порт", default: 587, description: "обычно 587" }, tls: { type: "boolean", title: "Шифрование" }, kind: { enum: ["smtp", "api"], enumNames: ["SMTP", "API"], title: "Вид" }, note: { type: "string", title: "Заметка" } } };
test("форма: поля по схеме, обязательные держат кнопку; ответ — accept с заполненным, числа числами; кнопок разрешения нет", async () => {
  await show({ kind: "form", text: "Куда слать почту?", schema }, "talk");
  expect(buttons()).not.toContain(ACTION_WORD.permission.allow);
  const send = screen.getByRole<HTMLButtonElement>("button", { name: "Отправить" });
  expect(send.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Сервер"), { target: { value: "mail.example.com" } });
  expect(send.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Вид"), { target: { value: "api" } });
  fireEvent.change(screen.getByLabelText(/^Порт/), { target: { value: "25" } });
  fireEvent.click(screen.getByLabelText("Шифрование"));
  await press("Отправить");
  expect(said()).toEqual([{ to: C, ask: "q1", answer: { action: "accept", content: { host: "mail.example.com", port: 25, tls: true, kind: "api" } } }]);
});

test("от формы можно отказаться, не заполняя", async () => {
  await show({ kind: "form", text: "Куда слать почту?", schema }, "talk");
  await press("Отказаться");
  expect(said()).toEqual([{ to: C, ask: "q1", answer: { action: "decline" } }]);
});

// чьё: слово ведущей 23 дек. — процесс умер, не дождавшись ответа: вопрос виден, нажимать нечего, отвечают сообщением
test("вопрос умершего процесса: кнопок ответа нет ни на карточке, ни в разговоре; в разговоре — варианты словами и что делать", async () => {
  const RM = { kind: "permission" as const, text: "rm -rf dist", options: [{ label: "Разрешить" }, { label: "Отклонить" }], gone: true as const };
  for (const [ask, text, names] of [[{ ...ONE, gone: true as const }, "Каким ключом", ["Заказ", "Запрос", "Ответить"]], [RM, "rm -rf dist", ["Разрешить", "Отклонить", "Разрешать всегда"]]] as const) {
    for (const where of ["card", "talk"] as const) {
      await show(ask, where);
      expect(screen.getAllByText(new RegExp(text)).length).toBeGreaterThan(0);
      for (const name of names) expect(screen.queryByRole("button", { name })).toBeNull();
      if (where === "talk") {
        const box = document.querySelector("[data-gone]")!;
        expect(box.querySelectorAll("button, input, a")).toHaveLength(0);
        expect(box.textContent).toContain("Процесс сессии перезапустился — ответьте сообщением");
        expect([...box.querySelectorAll("li")].map((x) => x.textContent)).toEqual(ask.kind === "question" ? ["Заказ", "Запрос"] : []);
      } else expect(screen.getByRole("link").getAttribute("href")).toContain(encodeURIComponent(C).slice(0, 3));
      cleanup();
    }
  }
});
