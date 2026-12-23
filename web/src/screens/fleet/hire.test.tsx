// Заказанные компьютеры на странице: список с тратой, отдельное место в форме, подъём и его неудача. Спящая машина — не потерянная.
// чьё: договор «Контроллер машин», раздел 4, и слово code-front 22 дек. о раскладке
import { CallError, hireGet, hireOrder, hireRelease, lost, message, prefsSet, sessionOpen } from "@sb/protocol";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&hired");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../../api.ts";
import { Conversation } from "../../session/Conversation.tsx";
import { NewForm, repoOf } from "../../shell/NewSession.tsx";
import { isPlace, outOf, useFleet } from "../../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { useParams } from "react-router";
import { Machines } from "./Machines.tsx";

const Talk = () => <Conversation callsign={useParams().callsign!} />;
const at = (path: string) => page(<Routes><Route path="/fleet/machines" element={<Machines />} /><Route path="/new" element={<NewForm />} /><Route path="/work/:callsign" element={<Talk />} /></Routes>, path);
beforeEach(() => fleetUp());
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const order = (name: string) => document.querySelector<HTMLElement>(`[data-order="${name}"]`)!;
describe("«Флот → Машины»", () => {
  it("заказанные — своим списком: сколько держать, цена и трата; спящая не помечена бедой, невставшая называет причину", async () => {
    at("/fleet/machines");
    await waitFor(() => expect(order("night")).toBeTruthy());
    expect(screen.getByText("Заказанные").parentElement!.textContent).toContain("за месяц $6,90 из $50,00");
    expect(order("build-32").textContent).toMatch(/aws · large · под задачу.*\$0,80 в час · \$4,80/);
    const night = order("night");
    expect(night.textContent).toContain("спит");
    expect([night.textContent.includes("без связи"), night.querySelector(".lamp.failed, .lamp.off")]).toEqual([false, null]);
    expect(within(night).getByRole("button", { name: "Новая сессия" })).toBeTruthy();
    expect(order("gpu").textContent).toMatch(/^gpuне встал: за 10 минут не вышел на связь/);
    // место без имени зовётся своей сессией; своих машин в этом списке нет, заказанных — среди своих
    expect(order("p-7k2p").textContent).toMatch(/^Импорт: разбор прайса.*aws · small/);
    expect(document.querySelectorAll("[data-order]")).toHaveLength(5);
    expect(screen.getAllByText("night")).toHaveLength(1);
  });
});

describe("заказанные: счёт и связь", () => {
  const fake = (change: (r: any) => any) => { const real = apiModule.api.call.bind(apiModule.api); vi.spyOn(apiModule.api, "call").mockImplementation((async (def: never, input: never) => { const r = await real(def, input); return (def as unknown) === hireGet ? change(r) : r; }) as never); };
  it("последнее место ушло — трата месяца на виду, пока она не ноль", async () => {
    fake((r) => ({ ...r, orders: [], spent: 42 }));
    at("/fleet/machines");
    expect((await screen.findByText("Заказанные")).parentElement!.textContent).toContain("за месяц $42,00 из $50,00");
    expect(document.querySelectorAll("[data-order]")).toHaveLength(0);
  });
  it("пропавшая: «без связи» — с часа, когда пропала, а не с часа заказа", async () => {
    const { machines } = useFleet.getState();
    useFleet.setState({ machines: { ...machines, "build-32": { ...machines["build-32"], online: false, since: Date.now() - 60_000 } } });
    at("/fleet/machines");
    await waitFor(() => expect(order("build-32")).toBeTruthy());
    expect(order("build-32").textContent).toContain("без связи 1 мин");
  });
});

describe("спящая машина", () => {
  it("потерянной не считается: строка сессии и разговор без «нет связи», поле ввода на месте", async () => {
    const { machines } = useFleet.getState();
    expect([lost(machines.night), lost(machines.base2), outOf({ machines }, "train@night"), outOf({ machines }, "backup@base2")]).toEqual([false, true, false, true]);
    at("/work/train@night");
    expect(await screen.findByLabelText("Сообщение сессии")).toBeTruthy();
    expect(screen.queryByText(/без связи|нет связи/)).toBeNull();
  });

  // чьё: слово code-front 23 дек. (w857) — пятьдесят секунд молчания под «свободна» выглядели поломкой
  describe("сообщение спящему", () => {
    const head = () => document.querySelector(".conv-head")!.textContent, mine = () => [...document.querySelectorAll(".me")].at(-1)!;
    const say = async (text: string) => {
      at("/work/audit@p-m4xc");
      const field = await screen.findByLabelText<HTMLTextAreaElement>("Сообщение сессии");
      await waitFor(() => expect(head()).toContain("audit@p-m4xc · компьютер спит"));
      fireEvent.change(field, { target: { value: text } });
      fireEvent.keyDown(field, { key: "Enter" });
      await waitFor(() => expect(mine().textContent).toMatch(new RegExp(`^${text}компьютер просыпаетсяОтменить`)));
      return field;
    };

    it("спит и просыпается — сказано в шапке и у сообщения; проснулся — слова ушли, сообщение одно", async () => {
      await say("Проверь ещё раз");
      await waitFor(() => expect(head()).toContain("компьютер просыпается"));
      await vi.advanceTimersByTimeAsync(4500);
      expect([head().includes("компьютер"), mine().textContent.includes("компьютер")]).toEqual([false, false]);
      await vi.advanceTimersByTimeAsync(3000);
      await waitFor(() => expect(mine().getAttribute("data-state")).toBeNull());
      expect(screen.getAllByText("Проверь ещё раз")).toHaveLength(1);
    });

    const FELL = /не ушло: компьютер не встал: за 10 минут не вышел на связьОтправить ещё раз/;
    // чьё: слово code-front 23 дек. — сам служба невставшего больше не поднимает: кнопка заказывает его снова, а не показывает отказ для сессии
    it("не проснулся — «не ушло» с причиной; «Отправить ещё раз» заказывает его снова один раз и шлёт то же письмо", async () => {
      await say("не проснётся");
      await vi.advanceTimersByTimeAsync(5000);
      await waitFor(() => expect(mine().textContent).toMatch(FELL));
      expect(head()).toContain("компьютер не встал");
      const spy = vi.spyOn(apiModule.api, "call"), sent = (def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1]), again = screen.getByRole("button", { name: "Отправить ещё раз" });
      fireEvent.click(again);
      fireEvent.click(again);
      await waitFor(() => expect(sent(message)).toEqual([{ to: "audit@p-m4xc", text: "не проснётся", uuid: expect.any(String) }]));
      expect(sent(hireOrder)).toEqual([{ driver: "box", name: "p-m4xc" }]);
      await waitFor(() => expect([head().includes("компьютер просыпается"), mine().textContent.includes("компьютер просыпается")]).toEqual([true, true]));
      await vi.advanceTimersByTimeAsync(7500);
      await waitFor(() => expect(mine().getAttribute("data-state")).toBeNull());
      expect(screen.getAllByText("не проснётся")).toHaveLength(1);
    });

    it("заказать снова отказали — строка «не ушло» со словами отказа, письмо не идёт; новое сообщение называет причину, а не слова для сессии", async () => {
      const field = await say("не проснётся");
      await vi.advanceTimersByTimeAsync(5000);
      await waitFor(() => expect(mine().textContent).toMatch(FELL));
      const real = apiModule.api.call.bind(apiModule.api);
      const spy = vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === hireOrder ? Promise.reject(new CallError("over_limit", "флот — $50 в месяц: потрачено $50")) : real(def, input))) as never);
      fireEvent.click(screen.getByRole("button", { name: "Отправить ещё раз" }));
      await waitFor(() => expect(mine().textContent).toMatch(/не ушло: .*\$50 в месяц.*Отправить ещё раз/));
      expect(spy.mock.calls.filter((c) => c[0] === message)).toHaveLength(0);
      fireEvent.change(field, { target: { value: "Второе" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await waitFor(() => expect(mine().textContent).toMatch(new RegExp("^Второе" + FELL.source)));
    });

    it("«Отменить» снимает письмо: строки нет, текст снова в поле, до сессии оно не дойдёт", async () => {
      const field = await say("Лишнее");
      fireEvent.click(screen.getByRole("button", { name: "Отменить" }));
      await waitFor(() => expect(field.value).toBe("Лишнее"));
      expect(document.querySelectorAll(".me[data-state]")).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(9000);
      expect([...document.querySelectorAll(".me")].filter((x) => x.textContent.includes("Лишнее"))).toHaveLength(0);
    });

    it("заказы читает только разговор на заказанном компьютере без связи", async () => {
      const spy = vi.spyOn(apiModule.api, "call"), asked = () => spy.mock.calls.filter((c) => c[0] === hireGet).length;
      at("/work/bench@build-32");
      await screen.findByLabelText("Сообщение сессии");
      await vi.advanceTimersByTimeAsync(1000);
      expect(asked()).toBe(0);
      cleanup();
      at("/work/audit@p-m4xc");
      await waitFor(() => expect(asked()).toBe(1));
    });
  });
});

describe("новая сессия на отдельном месте", () => {
  /** Недавнее место: своя машина с папкой, готовая к открытию. */
  const been = async () => {
    let saved = false;
    void apiModule.api.call(prefsSet, { name: "places", value: [{ machine: "laptop", cwd: "~/projects/site" }] }).then(() => (saved = true));
    await waitFor(() => expect(saved).toBe(true));
  };
  const pick = async (driver: string) => fireEvent.click(await screen.findByRole("radio", { name: new RegExp(`^${driver}`) }));
  const sent = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as Record<string, any>);
  async function open(name: string, prompt = "Разбери прайс") {
    at("/new?project=site");
    await pick("aws");
    // папки и кусочков у компьютера, которого ещё нет, не спрашивают
    expect([screen.queryByLabelText("Папка"), screen.queryByText("Кусочки"), screen.queryByLabelText("Номер к имени")]).toEqual([null, null, null]);
    fireEvent.change(screen.getByLabelText("Репозиторий", { selector: "input" }), { target: { value: "acme/site" } });
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: name } });
    const task = screen.getByLabelText<HTMLTextAreaElement>("Первое сообщение");
    fireEvent.change(task, { target: { value: prompt } });
    const spy = vi.spyOn(apiModule.api, "call");
    const go = await screen.findByRole<HTMLButtonElement>("button", { name: /^Открыть/ });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    return spy;
  }

  it("заказ, затем обычное открытие на его имя; пока компьютер встаёт — «поднимается», встал — разговор", async () => {
    const spy = await open("price");
    expect(await screen.findByText(/Компьютер поднимается/)).toBeTruthy();
    expect(sent(spy, hireOrder)).toEqual([{ driver: "aws", repos: ["acme/site"], project: "site" }]);
    const [opened] = sent(spy, sessionOpen);
    expect(opened.to).toMatch(/^@p-[a-z0-9]{4}$/);
    expect(opened).toMatchObject({ mkdir: true, spec: { name: "price", cwd: "~/site" } });
    // имён спящий не знает: номер к имени ему не поручают
    expect(opened).not.toHaveProperty("number");
    // какой код взять, говорит первое сообщение — после задачи: заголовком сессии становится она
    expect(opened.prompt).toBe("Разбери прайс\n\nКод: https://github.com/acme/site — клонируй в эту папку.");
    // компьютер на связи, а Host ещё открывает: сессии в картине нет, но её и не потеряли
    await vi.advanceTimersByTimeAsync(4500);
    expect(await screen.findByText(/Сессия открывается/)).toBeTruthy();
    expect(screen.queryByText(/Такой сессии нет/)).toBeNull();
    await vi.advanceTimersByTimeAsync(4000);
    expect(await screen.findByLabelText("Сообщение сессии")).toBeTruthy();
  });

  // чьё: слово code-front 23 дек. — строка о коде уходит после задачи, в поле её нет; выбран репозиторий без задачи — уходит одна она
  it("репозиторий выбран — в поле задачи только набранное; строка о коде уходит с сообщением и на своей машине не нужна", async () => {
    const spy = await open("quiet", "");
    await waitFor(() => expect(sent(spy, sessionOpen)).toHaveLength(1));
    expect(sent(spy, sessionOpen)[0].prompt).toBe("Код: https://github.com/acme/site — клонируй в эту папку.");
    cleanup();
    vi.restoreAllMocks();
    at("/new?project=site");
    const task = screen.getByLabelText<HTMLTextAreaElement>("Первое сообщение");
    fireEvent.change(task, { target: { value: "Собери" } });
    await pick("aws");
    fireEvent.change(screen.getByLabelText("Репозиторий", { selector: "input" }), { target: { value: "acme/site" } });
    expect(task.value).toBe("Собери");
    fireEvent.click(await screen.findByRole("radio", { name: /^laptop/ }));
    fireEvent.change(await screen.findByLabelText("Папка"), { target: { value: "~/projects/site" } });
    const own = vi.spyOn(apiModule.api, "call"), go = screen.getByRole<HTMLButtonElement>("button", { name: /^Открыть/ });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(() => expect(sent(own, sessionOpen).map((x) => x.prompt)).toEqual(["Собери"]));
  });

  // чьё: слово code-front 23 дек. — место без сессии никто не снимет, а час его оплачен
  it("открыть отказали — только что заказанное место отпущено, форма цела", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    const spy = await open("refused", "Долгая задача");
    spy.mockImplementation((async (def: never, input: never) => { if ((def as unknown) === sessionOpen) throw new CallError("no_model", "такой модели у провайдера нет"); return real(def, input); }) as never);
    await waitFor(() => expect(sent(spy, hireRelease)).toHaveLength(1));
    const name = String(sent(spy, sessionOpen)[0].to).slice(1);
    expect(sent(spy, hireRelease)).toEqual([{ name }]);
    let left: string[] | undefined;
    void real(hireGet, {}).then((r) => (left = r.orders.map((o) => o.name)));
    await waitFor(() => expect(left).toBeTruthy());
    expect(left).not.toContain(name);
    expect(screen.getByLabelText<HTMLTextAreaElement>("Первое сообщение").value).toContain("Долгая задача");
    expect(screen.queryByText(/поднимается/)).toBeNull();
  });

  it("не встал — причина словами и возврат в форму с набранным", async () => {
    const spy = await open("stuck", "Долгая задача");
    await screen.findByText(/Компьютер поднимается/);
    await vi.advanceTimersByTimeAsync(6000);
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Сессия не открыласьp-[a-z0-9]{4}: за 10 минут не вышел на связь/);
    const name = String(sent(spy, sessionOpen)[0].to).slice(1);
    fireEvent.click(screen.getByRole("button", { name: "Вернуться к форме" }));
    // место, которое не встало, в списке красным не остаётся
    await waitFor(() => expect(sent(spy, hireRelease)).toEqual([{ name }]));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Первое сообщение")).value).toBe("Долгая задача");
    expect(screen.getByLabelText<HTMLInputElement>("Имя").value).toBe("stuck");
    expect(screen.getByLabelText<HTMLInputElement>("Репозиторий", { selector: "input" }).value).toBe("acme/site");
    expect((await screen.findByRole<HTMLInputElement>("radio", { name: /^aws/ })).checked).toBe(true);
  });

  // чьё: слово code-front 22 дек. — ответа нет, исход неизвестен: сессия могла и открыться, отпускать место нельзя
  it("ответ на открытие не пришёл — место цело, страница ведёт к разговору, и сессия в нём", async () => {
    const real = apiModule.api.call.bind(apiModule.api), spy = await open("lost", "Долгая задача");
    spy.mockImplementation((async (def: never, input: never) => { const r = await real(def, input); if ((def as unknown) === sessionOpen) throw new CallError("timeout", "машина не ответила"); return r; }) as never);
    expect(await screen.findByText(/Компьютер поднимается/)).toBeTruthy();
    await vi.advanceTimersByTimeAsync(9000);
    expect(await screen.findByLabelText("Сообщение сессии")).toBeTruthy();
    expect(sent(spy, hireRelease)).toEqual([]);
  });

  it("своя спящая: не встала или просьбу сняли — форма возвращается с машиной, папкой и задачей; машина с именем не отпущена", async () => {
    for (const [name, word] of [["stuck", /за 10 минут не вышел на связь/], ["broke", /предел флота — \$50 в месяц/]] as const) {
      at("/new?machine=night&project=site&cwd=~/train");
      fireEvent.change(screen.getByLabelText("Имя"), { target: { value: name } });
      fireEvent.change(screen.getByLabelText("Первое сообщение"), { target: { value: "Долгая задача" } });
      const spy = vi.spyOn(apiModule.api, "call"), go = await screen.findByRole<HTMLButtonElement>("button", { name: /^Открыть/ });
      await waitFor(() => expect(go.disabled).toBe(false));
      fireEvent.click(go);
      await screen.findByText(/Компьютер просыпается/);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await screen.findByText(word)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Вернуться к форме" }));
      expect((await screen.findByLabelText<HTMLTextAreaElement>("Первое сообщение")).value).toBe("Долгая задача");
      expect([screen.getByLabelText<HTMLInputElement>("Папка").value, screen.getByRole<HTMLInputElement>("radio", { name: /^night/ }).checked]).toEqual(["~/train", true]);
      expect(sent(spy, hireRelease)).toEqual([]);
      fleetDown();
      vi.restoreAllMocks();
      await fleetUp();
    }
  });

  // чьё: слово code-front 22 дек. — пока заказы читаются, страница молчит
  it("прямая ссылка: заказы ещё читаются — ни слова; прочитаны, и заказа нет — «такой сессии нет»", async () => {
    const real = apiModule.api.call.bind(apiModule.api), waits: Array<() => void> = [];
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === hireGet ? new Promise((ok) => waits.push(() => ok(real(def, input)))) : real(def, input))) as never);
    at("/work/price@p-zzzz");
    await waitFor(() => expect(waits).toHaveLength(1));
    expect(screen.queryByText(/Такой сессии нет/)).toBeNull();
    waits[0]();
    expect(await screen.findByText(/Такой сессии нет/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Вернуться к форме" })).toBeNull();
    cleanup();
    vi.restoreAllMocks();
    // ушли сюда из формы, а ни сессии, ни причины нет — набранное не пропало
    at({ pathname: "/work/price@p-zzzz", state: { form: {} } } as never);
    expect(await screen.findByText(/Такой сессии нет/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Вернуться к форме" })).toBeTruthy();
  });

  // чьё: слово code-front 23 дек. — компьютер убрали под открытым разговором
  it("компьютер убран из флота, а его разговор открыт — «такой сессии нет», набранное видно и едет в новую сессию", async () => {
    at("/work/price-import@p-7k2p");
    fireEvent.change(await screen.findByLabelText("Сообщение сессии"), { target: { value: "Сверь\nс прошлым" } });
    void apiModule.api.call(hireRelease, { name: "p-7k2p" });
    expect(await screen.findByText(/Такой сессии нет/)).toBeTruthy();
    expect(screen.queryByLabelText("Сообщение сессии")).toBeNull();
    expect(screen.getByText(/Сверь\s+с прошлым/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Новая сессия" }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Первое сообщение")).value).toBe("Сверь\nс прошлым");
  });

  it("просьба уже ждёт — причина прошлого раза не показана", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: never, input: never) => { const r: any = await real(def, input); return (def as unknown) === hireGet ? { ...r, orders: r.orders.map((o: any) => (o.name === "night" ? { ...o, why: "предел флота — $50 в месяц", waits: 1, opens: ["job@night"] } : o)) } : r; }) as never);
    at("/work/job@night");
    expect(await screen.findByText(/Компьютер просыпается/)).toBeTruthy();
    expect(screen.queryByText(/предел флота/)).toBeNull();
  });

  it("компьютер встал, а Host отказал — причина словами и возврат в форму", async () => {
    await open("denied", "Долгая задача");
    await screen.findByText(/Компьютер поднимается/);
    await vi.advanceTimersByTimeAsync(8000);
    expect((await screen.findByRole("alert")).textContent).toContain("машина отказала: папку создать нельзя");
    fireEvent.click(screen.getByRole("button", { name: "Вернуться к форме" }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Первое сообщение")).value).toContain("Долгая задача");
  });

  // чьё: слово code-front 22 дек. — один замок на весь путь «заказ → открытие»
  it("Enter дважды — заказ один; в заказе отказали — заказать можно снова", async () => {
    at("/new?project=site");
    await pick("aws");
    const real = apiModule.api.call.bind(apiModule.api), waits: Array<(e: Error) => void> = [];
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === hireOrder ? new Promise((_, no) => waits.push(no)) : real(def, input))) as never);
    const task = screen.getByLabelText("Первое сообщение"), go = await screen.findByRole<HTMLButtonElement>("button", { name: /^Открыть/ });
    await waitFor(() => expect(go.disabled).toBe(false));
    for (let i = 0; i < 2; i++) fireEvent.keyDown(task, { key: "Enter" });
    expect(waits).toHaveLength(1);
    waits[0](new CallError("over_limit", "предел месяца"));
    expect(await screen.findByText(/предел месяца/)).toBeTruthy();
    expect(screen.queryByText(/заказ мог пройти/)).toBeNull();
    await waitFor(() => expect(go.dataset.loading).toBeFalsy());
    fireEvent.keyDown(task, { key: "Enter" });
    expect(waits).toHaveLength(2);
    // ответа нет — это не отказ: заказ мог пройти, и второй раз жать вслепую незачем
    waits[1](new CallError("timeout", "служба не ответила"));
    expect(await screen.findByText("Ответа нет, заказ мог пройти: посмотрите во «Флоте → Машины»")).toBeTruthy();
    expect(screen.queryByText(/служба не ответила/)).toBeNull();
  });

  it("недавнее место снимает отдельное: выбрано одно, заказа нет", async () => {
    await been();
    at("/new?project=site");
    await pick("aws");
    fireEvent.change(screen.getByLabelText("Репозиторий", { selector: "input" }), { target: { value: "acme/site" } });
    const recent = await screen.findByLabelText<HTMLInputElement>("laptop · ~/projects/site");
    expect(recent.checked).toBe(false);
    fireEvent.click(recent);
    expect([screen.getByRole<HTMLInputElement>("radio", { name: /^aws/ }).checked, screen.queryByLabelText("Репозиторий"), screen.getByLabelText<HTMLInputElement>("Папка").value, screen.getByLabelText<HTMLTextAreaElement>("Первое сообщение").value]).toEqual([false, null, "~/projects/site", ""]);
    const spy = vi.spyOn(apiModule.api, "call"), go = await screen.findByRole<HTMLButtonElement>("button", { name: /^Открыть/ });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(() => expect(sent(spy, sessionOpen).map((x) => [x.to, x.spec.cwd])).toEqual([["@laptop", "~/projects/site"]]));
    expect(sent(spy, hireOrder)).toEqual([]);
  });

  it("адрес репозитория целиком — тот же репозиторий; непонятное — отказ у поля, заказать нельзя", async () => {
    for (const v of ["https://github.com/acme/site", "https://github.com/acme/site.git", "github.com/acme/site/tree/main/web?x=1", "git@github.com:acme/site.git", "ssh://git@github.com/acme/site", " acme/site "]) expect(repoOf(v)).toBe("acme/site");
    at("/new?project=site");
    await pick("aws");
    const field = screen.getByLabelText<HTMLInputElement>("Репозиторий", { selector: "input" }), go = await screen.findByRole<HTMLButtonElement>("button", { name: /^Открыть/ });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "https://gitlab.com/acme/site" } });
    expect([go.disabled, screen.queryByText(/Нужен репозиторий/)]).toEqual([true, null]);
    fireEvent.blur(field);
    expect(screen.getByText("Нужен репозиторий GitHub: владелец/имя")).toBeTruthy();
    fireEvent.change(field, { target: { value: "https://github.com/acme/site.git" } });
    fireEvent.blur(field);
    expect([field.value, go.disabled]).toEqual(["acme/site", false]);
  });

  it("место выбрано, а провайдеры не прочитаны — открыть нельзя: на своей машине эту сессию не просили", async () => {
    await been();
    const real = apiModule.api.call.bind(apiModule.api), spy = vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === hireGet ? new Promise(() => {}) : real(def, input))) as never);
    page(<Routes><Route path="/new" element={<NewForm />} /></Routes>, { pathname: "/new", state: { form: { seat: "aws", size: null, repo: "acme/site", name: "price", prompt: "Собери", tags: [], chosen: null, effort: null, mode: "all", term: null, fast: false, thinking: true, style: "", project: "site" } } } as never);
    const task = await screen.findByLabelText<HTMLTextAreaElement>("Первое сообщение");
    await screen.findByLabelText("laptop · ~/projects/site");
    // модель формы пришла: кроме места, ждать нечего
    expect((await screen.findAllByText("Усилие")).length).toBeGreaterThan(0);
    expect([screen.getByRole<HTMLButtonElement>("button", { name: /^Открыть/ }).disabled, screen.queryByLabelText("Папка")]).toEqual([true, null]);
    fireEvent.keyDown(task, { key: "Enter" });
    expect(sent(spy, sessionOpen)).toEqual([]);
  });

  it("своя машина с именем, похожим на место, из формы не пропадает", () => {
    expect([isPlace({ name: "p-7k2p", kind: "hired" }), isPlace({ name: "p-7k2p" }), isPlace({ name: "night", kind: "hired" })]).toEqual([true, false, false]);
  });

  it("спящую и невставшую выбрать можно, потерянную — нет; невставшую открыть откажут словом, форма цела", async () => {
    at("/new?project=site");
    const can = async (name: RegExp) => !(await screen.findByRole<HTMLInputElement>("radio", { name })).disabled;
    await screen.findByRole("radio", { name: /^gpu · не встал: за 10 минут не вышел на связь/ });
    expect([await can(/^night · спит/), await can(/^gpu/), await can(/^base2 · нет связи/)]).toEqual([true, true, false]);
    fireEvent.click(screen.getByRole("radio", { name: /^gpu/ }));
    fireEvent.change(screen.getByLabelText("Папка"), { target: { value: "~/site" } });
    const task = screen.getByLabelText<HTMLTextAreaElement>("Первое сообщение"), go = await screen.findByRole<HTMLButtonElement>("button", { name: /^Открыть/ });
    fireEvent.change(task, { target: { value: "Долгая задача" } });
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "train-2" } });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    expect(await screen.findByText(/компьютер gpu не встал: за 10 минут не вышел на связь/)).toBeTruthy();
    expect(task.value).toBe("Долгая задача");
    expect(screen.queryByRole("radio", { name: /^p-/ })).toBeNull();
  });
});
