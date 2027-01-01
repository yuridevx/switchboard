// Новая сессия: форма одного уровня, папка.
import { CallError, keysList, machineDirs, message, peopleList, sessionOpen, UNDELIVERED } from "@sb/protocol";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { Conversation } from "./Conversation.tsx";
import { NewForm, projectFor, tabInto } from "../shell/NewSession.tsx";
import { FailedBar } from "../shell/FailedBar.tsx";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page, refusal } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("форма", () => {
  beforeEach(() => fleetUp());
  afterEach(() => (fleetDown(), vi.restoreAllMocks()));
  it("форма одного уровня: поля видны сразу, раскрывать нечего; размышления включены", async () => {
    page(<NewForm />);
    await screen.findByText("Модель");
    expect(screen.queryByRole("button", { name: /Скрыть настройки|Модель, аккаунт/ })).toBeNull();
    for (const label of ["Модель", "Режим", "Проект"]) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    // «Усилие» — когда каталог модели формы пришёл: уровни у неё есть
    expect((await screen.findAllByText("Усилие")).length).toBeGreaterThan(0);
    expect(screen.getByLabelText<HTMLInputElement>("Размышлять перед ответом").checked).toBe(true);
  });

  // чьё: слово code-front 22 дек. — просьба уходит один раз, пока ответа нет
  it("Enter дважды подряд и ещё нажатие — сессия одна; отказали — просить можно снова", async () => {
    const real = apiModule.api.call.bind(apiModule.api), waits: Array<(e: Error) => void> = [];
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === sessionOpen ? new Promise((_, no) => waits.push(no)) : real(def, input))) as never);
    page(<NewForm />, "/new?project=site");
    const go = await screen.findByRole<HTMLButtonElement>("button", { name: /открыть/i }), task = screen.getByLabelText("Первое сообщение");
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.change(task, { target: { value: "Собери" } });
    fireEvent.keyDown(task, { key: "Enter" });
    fireEvent.keyDown(task, { key: "Enter" });
    fireEvent.keyDown(screen.getByLabelText("Имя"), { key: "Enter" });
    fireEvent.click(go);
    expect(waits).toHaveLength(1);
    waits[0](new Error("нет связи"));
    await waitFor(() => expect(go.disabled || go.dataset.loading).toBeFalsy());
    fireEvent.keyDown(task, { key: "Enter" });
    expect(waits).toHaveLength(2);
  });

  // чьё: слово code-front 23 дек. (w1025) — «что случилось и что можно сделать, одной фразой, набранное не теряется»; рабочий флот 1 дек.: четыре
  // отказа подряд, карточка с ними уходила через 7 секунд
  it("отказали — причина и совет стоят в форме, набранное цело; форму поправили — отказ ушёл", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    let word: [string, string?] = ["open_failed", "процесс вышел до initialize: input/output error"];
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === sessionOpen ? Promise.reject(new CallError(...(word as [string, string]))) : real(def, input))) as never);
    page(<NewForm />, "/new?project=site");
    const go = await screen.findByRole<HTMLButtonElement>("button", { name: /открыть/i }), task = screen.getByLabelText<HTMLTextAreaElement>("Первое сообщение"), name = screen.getByLabelText<HTMLInputElement>("Имя");
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.change(name, { target: { value: "phoenix" } });
    fireEvent.change(task, { target: { value: "Собери" } });
    fireEvent.click(go);
    expect((await screen.findByRole("alert")).textContent).toBe("Сессия не открылась: программа модели на этой машине не запустилась — выберите другую машину или повторите позжепроцесс вышел до initialize: input/output error");
    expect([name.value, task.value]).toEqual(["phoenix", "Собери"]);
    expect(refusal()).toBe("");
    fireEvent.change(name, { target: { value: "phoenix-2" } });
    expect(screen.queryByRole("alert")).toBeNull();
    for (const [w, why, say] of [["name_taken", "phoenix-2@laptop уже есть", /^Имя занято: назовите другое или включите «Номер к имени»/], ["timeout", "машина не ответила", /^Машина не ответила: сессия могла и открыться — посмотрите в «Работе»/], ["over_limit", "предел флота — $50 в месяц", /^Предел денег на месяц: предел флота — \$50 в месяц$/]] as const) {
      word = [w, why];
      await waitFor(() => expect(go.disabled || go.dataset.loading).toBeFalsy());
      fireEvent.click(go);
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(say));
    }
    expect(task.value).toBe("Собери");
  });

  // источник: факт — рабочий флот 1 янв.: session.open дважды за 20 секунд вернулась с «spec.name: Invalid string: must match pattern»
  it("имя кириллицей, с пробелом или длиннее предела — у поля подсказка, просьба не уходит ни кнопкой, ни Enter; годное имя открывает сессию", async () => {
    const real = apiModule.api.call.bind(apiModule.api), asked: string[] = [];
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: never, input: { spec: { name: string } }) => ((def as unknown) === sessionOpen ? (asked.push(input.spec.name), { callsign: `${input.spec.name}@laptop` }) : real(def, input as never))) as never);
    page(<Routes><Route path="/new" element={<NewForm />} /><Route path="/work/:c" element={<p>открыта</p>} /></Routes>, "/new?project=site");
    const go = await screen.findByRole<HTMLButtonElement>("button", { name: /открыть/i }), name = screen.getByLabelText<HTMLInputElement>("Имя");
    await waitFor(() => expect(go.disabled).toBe(false));
    expect(screen.queryByText(/^Латинские буквы/)).toBeNull();
    for (const bad of ["мелодрама", "my site", "a".repeat(64)]) {
      fireEvent.change(name, { target: { value: bad } });
      expect(document.getElementById(name.getAttribute("aria-describedby")!.split(" ")[0])?.textContent).toMatch(/^Латинские буквы, цифры, «-» и «_», без пробелов/);
      expect(go.disabled).toBe(true);
      fireEvent.click(go);
      fireEvent.keyDown(name, { key: "Enter" });
    }
    expect(asked).toEqual([]);
    fireEvent.change(name, { target: { value: "melodrama" } });
    expect(screen.queryByText(/^Латинские буквы/)).toBeNull();
    fireEvent.keyDown(name, { key: "Enter" });
    expect(await screen.findByText("открыта")).toBeTruthy();
    expect(asked).toEqual(["melodrama"]);
  });

  it("с формы ушли раньше ответа — отказ говорит строка наверху", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    let no!: (e: Error) => void;
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === sessionOpen ? new Promise((_, x) => (no = x)) : real(def, input))) as never);
    const { unmount } = page(<NewForm />, "/new?project=site");
    const go = await screen.findByRole<HTMLButtonElement>("button", { name: /открыть/i });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    unmount();
    no(new CallError("open_failed", "процесс вышел"));
    await waitFor(() => expect(refusal()).toMatch(/^Не получилось: .*процесс вышел/));
  });

  // чьё: код — «вернулись с сессии, которая не открылась, — в форме всё, что было набрано»; номер к имени из набранного выпадал
  it("вернулись к форме — «Номер к имени» стоит, как стоял", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: never, input: never) => ((def as unknown) === sessionOpen ? { callsign: "site-1@laptop" } : real(def, input))) as never);
    const Opened = () => { const go = useNavigate(), { state } = useLocation(); return <button onClick={() => void go("/new", { state })}>Вернуться</button>; };
    page(<Routes><Route path="/new" element={<NewForm />} /><Route path="/work/:c" element={<Opened />} /></Routes>, "/new?project=site");
    fireEvent.click(await screen.findByLabelText("Номер к имени"));
    const go = screen.getByRole<HTMLButtonElement>("button", { name: /открыть/i });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    fireEvent.click(await screen.findByText("Вернуться"));
    expect((await screen.findByLabelText<HTMLInputElement>("Номер к имени")).checked).toBe(true);
  });

  it("папки прошлой сессии на машине уже нет — у поля одна фраза о ней, без имён запросов; полоса отказов её не повторяет", async () => {
    // источник: факт — дев-флот 23 дек.: форма трижды говорила «Не найдено: machine.dirs «/tmp/…»: ENOENT»
    const real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: { path?: string }) => ((def as unknown) === machineDirs && input.path === "~/gone" ? Promise.reject(new CallError("not_found", "machine.dirs «~/gone»: ENOENT")) : real(def, input as never))) as never);
    page(<><FailedBar /><NewForm /></>, "/new?machine=laptop&cwd=" + encodeURIComponent("~/gone/site"));
    expect(await screen.findByText("Папки ~/gone нет на laptop")).toBeTruthy();
    expect(screen.queryByText(/machine\.dirs/)).toBeNull();
  });

  // чьё: слово code-front 23 дек. (w816) — сессия без аккаунтов встаёт и отказывает на первом ходу; форма говорит это заранее, правилом grantOf
  describe("модель по подписке и проект", () => {
    const go = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Открыть/ });
    const model = async (offer: string) => { fireEvent.click(await screen.findByRole("button", { name: /Модель/ })); const list = await screen.findByRole("listbox", { name: "Модели" }); fireEvent.click(await waitFor(() => { const el = list.querySelector(`[data-offer^="${offer}"] .mp-pick`); expect(el).toBeTruthy(); return el as HTMLElement; })); };
    const SITE = "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site"), field = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Проект" });
    const project = async (name: string) => { fireEvent.click(screen.getByRole("combobox", { name: "Проект" })); fireEvent.click(await screen.findByRole("option", { name })); };

    // чьё: слово code-front 23 дек. — имя и Enter открывают сессию: проект подставлен, как модель, а выбор человека сильнее
    it("проект — как у последней сессии в папке, иначе на машине; сменили машину — её проект; выбранный и очищенный остаются", async () => {
      page(<NewForm />, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/billing"));
      await waitFor(() => expect(field().value).toBe("Исследования"));
      fireEvent.change(screen.getByLabelText("Папка"), { target: { value: "~/projects/docs/" } });
      await waitFor(() => expect(field().value).toBe("Сайт"));
      const machine = async (name: string) => fireEvent.click(await screen.findByRole("radio", { name: new RegExp(`^${name}`) }));
      await machine("server");
      await waitFor(() => expect(field().value).toBe("Инфра"));
      await project("Инфра");
      await waitFor(() => expect(field().value).toBe(""));
      await machine("laptop");
      expect(await screen.findByText("Аккаунты даны только проектам")).toBeTruthy();
      expect(field().value).toBe("");
      await project("Исследования");
      await machine("server");
      await waitFor(() => expect(go().disabled).toBe(false));
      expect(field().value).toBe("Исследования");
    });

    it("список проектов не прочитан — «Открыть» ждёт; чтение кончилось отказом — ожидание снято, у поля обычная причина, а ключу провайдера она не помеха", async () => {
      const real = apiModule.api.call.bind(apiModule.api), waits: Array<(e: Error) => void> = [];
      vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === peopleList ? new Promise((_, no) => waits.push(no)) : real(def, input))) as never);
      page(<NewForm />, SITE);
      expect((await screen.findAllByText("Усилие")).length).toBeGreaterThan(0);
      expect([go().disabled, screen.queryByText("Аккаунты даны только проектам")]).toEqual([true, null]);
      for (const no of waits) no(new Error("нет связи"));
      expect(await screen.findByText("Аккаунты даны только проектам")).toBeTruthy();
      await model("orca/qwen-3.5-coder");
      await waitFor(() => expect(go().disabled).toBe(false));
    });

    it("проект соседки берётся, только если он есть в списке; сессии без проекта не в счёт", () => {
      const s = (name: string, last: number, project?: string, cwd = "~/a") => ({ callsign: `${name}@m`, state: "idle", by: "~a@b.c", since: 1, last, spec: { name, cwd, ...(project ? { project } : {}) } }) as never;
      const all = { a: s("a", 1, "one"), b: s("b", 2, "gone"), c: s("c", 3), d: s("d", 4, "two", "~/b") };
      expect([projectFor(["one", "two"], all, "m", "~/a"), projectFor(["one", "two"], all, "m", "~/new"), projectFor(["one", "two"], all, "m", ""), projectFor(["one"], all, "other", "~/a"), projectFor([], all, "m", "~/a")]).toEqual(["one", "two", "two", null, null]);
    });

    it("проекта нет — причина у поля и открыть нельзя; проекту даны аккаунты — открывается; ключу провайдера проект не нужен", async () => {
      const spy = vi.spyOn(apiModule.api, "call"), opened = () => spy.mock.calls.filter((c) => c[0] === sessionOpen).map((c) => (c[1] as { spec: { project?: string } }).spec.project);
      page(<NewForm />, SITE);
      await waitFor(() => expect(field().value).toBe("Сайт"));
      // то же имя в списке ещё раз — выбор снят
      await project("Сайт");
      expect(await screen.findByText("Аккаунты даны только проектам")).toBeTruthy();
      expect(go().disabled).toBe(true);
      fireEvent.keyDown(screen.getByLabelText("Имя"), { key: "Enter" });
      await model("orca/qwen-3.5-coder");
      await waitFor(() => expect([go().disabled, screen.queryByText("Аккаунты даны только проектам")]).toEqual([false, null]));
      await model("claude/");
      expect(await screen.findByText("Аккаунты даны только проектам")).toBeTruthy();
      await project("Сайт");
      await waitFor(() => expect([go().disabled, screen.queryByText("Аккаунты даны только проектам")]).toEqual([false, null]));
      expect(opened()).toEqual([]);
      fireEvent.click(go());
      await waitFor(() => expect(opened()).toEqual(["site"]));
    });

    it("проекту ничего не дано и в его пулах нет аккаунта этого вида — своя причина у каждого", async () => {
      page(<NewForm />, "/new?project=bot");
      expect(await screen.findByText("Проекту не даны аккаунты")).toBeTruthy();
      expect(go().disabled).toBe(true);
      cleanup();
      page(<NewForm />, "/new?project=research");
      await waitFor(() => expect(go().disabled).toBe(false));
      await model("gemini/");
      expect(await screen.findByText("У проекта нет аккаунтов Gemini")).toBeTruthy();
      expect(go().disabled).toBe(true);
    });

    it("список аккаунтов не прочитан — причины нет и форма открыта", async () => {
      const real = apiModule.api.call.bind(apiModule.api);
      vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === keysList ? new Promise(() => {}) : real(def, input))) as never);
      // вернулись к форме: модель в ней уже выбрана
      page(<NewForm />, { pathname: "/new", state: { form: { machine: "laptop", cwd: "~/projects/site", seat: null, size: null, repo: "", name: "a", prompt: "", tags: [], chosen: { key: "claude", model: "claude-fable-5-2", label: "Claude Fable 5.2" }, effort: null, mode: "all", term: null, fast: false, thinking: true, style: "", project: null } } } as never);
      await waitFor(() => expect(go().disabled).toBe(false));
      expect(screen.queryByText("Аккаунты даны только проектам")).toBeNull();
    });
  });
});

// чьё: совет о выкладке 25 дек. 2026 — ключ в первом сообщении сейф не принял: Host сессию открыл, сообщение отверг, а страница молчала и теряла слова
describe("первое сообщение", () => {
  beforeEach(() => fleetUp());
  afterEach(() => (fleetDown(), localStorage.clear(), vi.restoreAllMocks()));
  const Talk = () => <Conversation callsign={useParams().c!} />, KEY = "Проверь отчёт, ключ sk-ant-0123456789abcdef", WHY = "в сообщении ключ, а сейф его не принял — phoenix@laptop вне проекта";
  let form: unknown;
  const Entry = () => ((form = useLocation().state), null);
  const field = () => screen.findByLabelText<HTMLTextAreaElement>("Сообщение сессии"), lost = () => [...document.querySelectorAll('.me[data-state="lost"]')];
  const kept = () => Object.values({ ...localStorage }).filter((x) => /sk-ant|Проверь/.test(String(x)));
  /** Форма заполнена и отправлена; failed — что ответил Host. sent — просьбы страницы. */
  async function opened(failed?: string, name = "phoenix") {
    const real = apiModule.api.call.bind(apiModule.api), sent: Array<[unknown, any]> = [];
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: any) => {
      sent.push([def, input]);
      return def === sessionOpen && failed ? { ...((await real(sessionOpen, { ...input, prompt: undefined })) as object), failed: UNDELIVERED + failed } : real(def as never, input as never);
    }) as never);
    page(<><Entry /><Routes><Route path="/new" element={<NewForm />} /><Route path="/work/:c" element={<Talk />} /></Routes></>, "/new?project=site&machine=laptop");
    const go = await screen.findByRole<HTMLButtonElement>("button", { name: /открыть/i });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: name } });
    fireEvent.change(screen.getByLabelText("Первое сообщение"), { target: { value: KEY } });
    fireEvent.click(go);
    const typed = await field();
    return { typed, of: (def: unknown) => sent.filter(([d]) => d === def).map(([, input]) => input) };
  }

  it("не принято — разговор открыт, в ленте «не ушло» с причиной, текст ждёт в поле ввода; сама страница ничего не шлёт и второй сессии не открывает", async () => {
    const { typed, of } = await opened(WHY);
    expect(typed.value).toBe(KEY);
    await waitFor(() => expect(lost().map((x) => x.querySelector(".me-note")!.textContent)).toEqual([expect.stringContaining(`не ушло: ${WHY}`)]));
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect([of(sessionOpen).length, of(message)]).toEqual([1, []]);
    // ключ на устройство не ложится; начали править — это обычный черновик, и отправка его стирает
    expect(kept()).toEqual([]);
    fireEvent.change(typed, { target: { value: "Проверь отчёт" } });
    expect(kept()).toEqual(["Проверь отчёт"]);
    fireEvent.keyDown(typed, { key: "Enter" });
    await waitFor(() => expect(of(message)).toMatchObject([{ to: "phoenix@laptop", text: "Проверь отчёт" }]));
    expect(kept()).toEqual([]);
  });

  it.each([["нетронутый текст из поля уходит", undefined, ""], ["начатое человеком остаётся", "Проверь отчёт и смету", "Проверь отчёт и смету"]])("«Отправить ещё раз» удалось — сообщение одно, %s", async (_what, edit, left) => {
    const { typed, of } = await opened("записи молчат");
    await waitFor(() => expect(lost()).toHaveLength(1));
    if (edit) fireEvent.change(typed, { target: { value: edit } });
    fireEvent.click(screen.getByText("Отправить ещё раз"));
    await waitFor(() => expect(of(message)).toMatchObject([{ text: KEY }]));
    await waitFor(() => expect([lost().length, typed.value]).toEqual([0, left]));
  });

  // чьё: совет о выкладке 25 дек. 2026 — запуск дольше минуты повторён, задача доставлена, а страница звала отправить её ещё раз
  it("запуск сорвался, а задача доставлена — ни «не ушло», ни текста в поле: второй раз её не шлют", async () => {
    const { typed, of } = await opened(undefined, "late");
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect([typed.value, lost().length, screen.queryByText("Отправить ещё раз"), of(message)]).toEqual(["", 0, null, []]);
  });

  it("принято — поле ввода пустое, «не ушло» в ленте нет", async () => {
    const { typed, of } = await opened();
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect([typed.value, lost().length, of(sessionOpen).map((x) => x.prompt)]).toEqual(["", 0, [KEY]]);
  });

  // чьё: слово code-front 24 дек. — сессия открыта, а ключ из её первого сообщения оставался в истории вкладки
  it.each([["принято", undefined], ["отвергнуто", WHY]])("%s — в истории вкладки набранного нет", async (_, failed) => {
    await opened(failed);
    await waitFor(() => expect(JSON.stringify(form ?? null)).not.toContain("sk-ant"));
  });
});

// чьё: проход дев-флота 23 дек. — пока форму заполняли, чужой ход сменил в ней модель с Claude на GPT; первыми стояли места машин, которых нет
describe("форма: чужие ходы и ушедшие машины", () => {
  beforeEach(() => fleetUp());
  afterEach(() => (fleetDown(), vi.restoreAllMocks()));
  it("другая сессия машины сделала ход — модель в форме та же, что при открытии", async () => {
    page(<NewForm />, "/new?machine=laptop");
    const model = await waitFor(() => { const el = screen.getByText("Модель").parentElement!; expect(el.textContent).toMatch(/^Модель.*\d/); return el; });
    const was = model.textContent, last = Date.now() + 60_000;
    act(() => useFleet.setState((f) => ({ sessions: { ...f.sessions, "docs@laptop": { ...f.sessions["docs@laptop"], last, spec: { ...f.sessions["docs@laptop"].spec, key: "claude", model: "claude-haiku-5-5" } } } })));
    expect(model.textContent).toBe(was);
  });

  // чьё: обход на телефоне 23 дек. — те же папки стояли двумя рядами, с машиной и без, до поля «Папка» девять строк
  it("папка стоит один раз, под своим полем; машина — та, где человек открывал последним, а папку называет она", async () => {
    const { state, setRow } = apiModule.mock!, docs = state.sessions["docs@laptop"], real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: { to?: string }) => ((def as unknown) === machineDirs ? Promise.resolve({ path: "~", dirs: [], recent: input.to === "@server" ? ["~/projects/infra", "~/projects/site"] : ["~/projects/docs"] }) : real(def, input as never))) as never);
    act(() => { for (const [name, since, cwd] of [["fresh", 9e15, "~/gone"], ["prior", 8e15, "~/projects/site"]] as const) setRow(`${name}@server`, { ...structuredClone(docs), callsign: `${name}@server`, since, spec: { ...docs.spec, name, cwd } }); });
    page(<NewForm />);
    const field = await screen.findByLabelText<HTMLInputElement>("Папка");
    await waitFor(() => expect(field.value).toBe("~/projects/site"));
    const row = screen.getByLabelText("Недавние папки");
    expect([...row.querySelectorAll("label")].map((x) => x.textContent)).toEqual(["~/projects/site", "~/projects/infra"]);
    expect(field.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(/gone/)).toBeNull();
  });
});

describe("новая сессия: поле папки", () => {
  it("Tab дополняет до единственной подпапки и входит в неё; до общего начала нескольких; нечего дополнять — Tab идёт дальше", () => {
    expect(tabInto("~/projects", "si", ["site", "docs"])).toBe("~/projects/site/");
    expect(tabInto("~/projects", "s", ["site", "site-tests", "docs"])).toBe("~/projects/site");
    expect(tabInto("~/projects", "site", ["site", "site-tests"])).toBeNull();
    expect(tabInto("~/projects", "", ["site", "docs"])).toBeNull();
    expect(tabInto("~/projects", "zz", ["site"])).toBeNull();
    expect(tabInto("C:\\work", "ap", ["api"])).toBe("C:\\work\\api\\");
  });
});
