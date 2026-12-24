// «Сейф»: просьба секрета карточкой, список в «Устройстве», счёт в шапке и карточка в ленте. Дизайн — page/d-secrets, слово владельца 24 дек. 2026:
// «модель через мсп спрашивает токены (как вопросы) а они секурно передаются и везде есть список с описанием что есть что».
import { CallError, secretList, type SecretRow } from "@sb/protocol";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { SecretCard } from "../../lib/Secret.tsx";
import { reads } from "../../reads.ts";
import { page } from "../../test-fleet.tsx";
import { all, open, seen, served, shopTests } from "./test-shop.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&safe");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
shopTests();

const VALUE = "vydumano-Tolko-dlya-proby-0001";
const setup = () => open("/workshop/arena/setup"), ask = (name: string) => seen(`.sec-ask[data-secret="${name}"]`), row = (name: string) => seen(`.safe-one[data-secret="${name}"]`);
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const list = (edit: (rows: SecretRow[]) => SecretRow[]) => served((def, r) => (def === "secret.list" ? { secrets: edit(r.secrets) } : r));
/** Что ушло во флот: действия сейфа и их ввод — по проводу мока; ответы чтений правит list. */
const sent = () => { const wire = apiModule.mock!.transport, call = wire.call.bind(wire), out: [string, unknown][] = []; vi.spyOn(wire, "call").mockImplementation(((f: any, as: any) => { const { type, id: _id, hand: _hand, trace: _trace, ...input } = f; if (/^secret\.(?!list)/.test(type)) out.push([type, input]); return call(f, as); }) as never); return out; };

describe("просьба", () => {
  it("кто просит, зачем и что сделает без него; откуда взять — адрес виден целиком", async () => {
    setup();
    const card = await ask("hetzner");
    expect(card.querySelector(".sec-h")!.textContent).toBe("Токен Hetzner: заказ и удаление машинcoder: поднять вторую машину под ночные прогоны. Без него — гоняю на нынешней, ночь займёт вдвое дольше");
    expect([within(card).getByRole("link").getAttribute("href"), card.querySelector(".sec-where")!.textContent]).toEqual(["https://console.hetzner.cloud/projects", "console.hetzner.cloud/projects"]);
  });
  // чьё: page/d-secrets, готово 3 — после «Положить» значения нет ни на странице, ни в хранилище браузера
  it("«Положить»: значение уходит запросом в сейф и больше нигде не остаётся — ни на странице, ни в кэше чтений, ни в хранилище", async () => {
    const out = sent();
    setup();
    const field = within(await ask("hetzner")).getByLabelText("Токен");
    type(field, ` ${VALUE}\n`);
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(document.querySelector('.sec-ask[data-secret="hetzner"]')).toBeNull());
    expect(out).toEqual([["secret.put", { project: "arena", name: "hetzner", values: { HCLOUD_TOKEN: VALUE } }]]);
    expect((await row("hetzner")).textContent).toContain("Токен Hetzner: заказ и удаление машин");
    const kept = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, reads.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]), reads.getMutationCache().getAll().map((m) => m.state)]);
    expect([document.documentElement.outerHTML.includes(VALUE), all("textarea").some((x) => (x as HTMLTextAreaElement).value.includes(VALUE)), kept.includes(VALUE)]).toEqual([false, false, false]);
  });
  it("браузер значения не запоминает и наружу не шлёт: ни подстановки, ни автозамены, ни проверки правописания; «показать» — по нажатию", async () => {
    setup();
    const card = await ask("hetzner"), field = within(card).getByLabelText("Токен");
    expect([field.getAttribute("autocomplete"), field.getAttribute("autocorrect"), field.getAttribute("spellcheck"), field.closest("form")!.getAttribute("autocomplete"), field.hasAttribute("data-seen")]).toEqual(["off", "off", "false", "off", false]);
    fireEvent.click(within(card).getByRole("button", { name: "Показать" }));
    expect(field.hasAttribute("data-seen")).toBe(true);
  });
  it("сейф отказал — сказано, что не вышло, а введённое осталось в поле", async () => {
    setup();
    const field = within(await ask("hetzner")).getByLabelText<HTMLTextAreaElement>("Токен");
    served((def, r) => { if (def === "secret.put") throw new CallError("changed", "секрет hetzner сменили, пока шла правка: повтори"); return r; });
    type(field, VALUE);
    fireEvent.click(within(field.closest("form")!).getByRole("button", { name: "Положить в сейф" }));
    expect((await screen.findByText(/^Не получилось: запись в сейф/)).closest('[role="alert"]')!.textContent).not.toContain(VALUE);
    expect(field.value).toBe(VALUE);
  });
  it("логин и пароль — один секрет: поля подписаны, кладут только оба; прежний не подошёл — сказано чем", async () => {
    setup();
    const card = await ask("game-21"), go = within(card).getByRole<HTMLButtonElement>("button", { name: "Положить в сейф" });
    expect(card.querySelector(".sec-bad")!.textContent).toMatch(/^Прежний не подошёл: игра ответила/);
    type(within(card).getByLabelText("Логин"), "okno21");
    expect(go.disabled).toBe(true);
    type(within(card).getByLabelText("Пароль"), VALUE);
    expect(go.disabled).toBe(false);
  });
  // чьё: сверка покрытия 24 дек. — «Дать тот, что уже лежит» — одно нажатие, значение не вводится
  it("такой же лежит у другого проекта — отдаётся одним нажатием, без значения; переменные в другом порядке — тот же секрет", async () => {
    const two = { B_KEY: "Ключ", A_KEY: "Имя" }, out = sent();
    list((rows) => rows.map((r) => (r.name !== "hetzner" ? r : { ...r, vars: r.project === "arena" ? two : { A_KEY: "Имя", B_KEY: "Ключ" } })));
    setup();
    fireEvent.click(await within(await ask("hetzner")).findByRole("button", { name: /^Дать тот, что уже лежит/ }));
    await waitFor(() => expect(out).toEqual([["secret.put", { project: "arena", name: "hetzner", same: { project: "infra", name: "hetzner" } }]]));
  });
  it("прежний не подошёл — отдать лежащий у другого проекта не предлагают", async () => {
    list((rows) => [...rows, { ...rows.find((r) => r.name === "game-21")!, project: "infra", ask: undefined }]);
    setup();
    await within(await ask("hetzner")).findByRole("button", { name: /^Дать тот/ });
    expect(within(await ask("game-21")).queryByRole("button", { name: /^Дать тот/ })).toBeNull();
  });
  // чьё: сверка покрытия 24 дек. — отказ виден в списке, и его можно отменить, положив секрет
  it("«Не дам» уходит сразу; отказ стоит в списке, и положить секрет можно и после него", async () => {
    const out = sent();
    setup();
    fireEvent.click(within(await ask("hetzner")).getByRole("button", { name: "Не дам" }));
    expect(out).toEqual([["secret.deny", { project: "arena", name: "hetzner" }]]);
    const line = await row("hetzner");
    expect(line.textContent).toContain("не дали");
    fireEvent.click(line.querySelector(".safe-row")!);
    fireEvent.click(within(line).getByRole("button", { name: "Положить" }));
    type(within(line).getByLabelText("Токен"), VALUE);
    fireEvent.click(within(line).getByRole("button", { name: "Положить" }));
    await waitFor(() => expect(out.at(-1)).toEqual(["secret.put", { project: "arena", name: "hetzner", values: { HCLOUD_TOKEN: VALUE } }]));
    // легло — поле закрылось: раскрытое пустое читалось бы как «не вышло»
    await waitFor(() => expect([line.querySelector("textarea"), !!within(line).queryByRole("button", { name: "Сменить" })]).toEqual([null, true]));
  });
});

describe("список", () => {
  // чьё: совет о поезде 85 (w1475) — значение назад не вернуть
  it("«Убрать» спрашивает: до ответа ничего не ушло, «Отмена» — секрет на месте", async () => {
    const out = sent();
    setup();
    const line = await row("cloudflare"), drop = () => fireEvent.click(within(line).getByRole("button", { name: "Убрать" }));
    fireEvent.click(line.querySelector(".safe-row")!);
    drop();
    fireEvent.click(await screen.findByRole("button", { name: "Отмена" }));
    drop();
    expect(out).toEqual([]);
    const asks = await screen.findAllByRole("button", { name: "Убрать" });
    fireEvent.click(asks.find((x) => !line.contains(x))!);
    await waitFor(() => expect(out).toEqual([["secret.remove", { project: "arena", name: "cloudflare" }]]));
  });
  it("что это, кто запускал и чем; скоро истекает — первым и с днём; дальний срок — в раскрытой строке", async () => {
    setup();
    await row("storage");
    expect(all(".safe-one").map((x) => [x.dataset.secret, x.querySelector(".safe-when")!.textContent])).toEqual([["storage", "до 16 дек."], ["journal-db", ""], ["cloudflare", ""], ["game-21", ""]]);
    const line = await row("cloudflare");
    expect(line.querySelector(".safe-use")!.textContent).toContain("build · wrangler deploy");
    fireEvent.click(line.querySelector(".safe-row")!);
    expect(line.querySelector("dl")!.textContent).toContain("CLOUDFLARE_API_TOKEN");
    expect(line.querySelector("dl")!.textContent).toMatch(/действуетдо \d+ /);
  });
  // чьё: page/d-secrets, «Кому и чем заперто» — ссылку меняют у её источника
  it("отдан из другого проекта — сказано, чей, и сменить его здесь нечем", async () => {
    list((rows) => rows.map((r) => (r.name === "cloudflare" ? { ...r, same: { project: "infra", name: "cloudflare" } } : r)));
    setup();
    const line = await row("cloudflare");
    fireEvent.click(line.querySelector(".safe-row")!);
    expect(line.querySelector("dl")!.textContent).toContain("лежиту проекта Инфра");
    expect(within(line).queryByRole("button", { name: "Сменить" })).toBeNull();
    expect(within(line).getByRole("button", { name: "Убрать" })).toBeTruthy();
  });
});

describe("счёт в шапке", () => {
  it("просьбы — в счёте вопросов; вопросов нет — счёт ведёт к сейфу", async () => {
    setup();
    expect((await screen.findByRole("link", { name: "3 вопроса вам" })).getAttribute("href")).toBe("/workshop/arena/boards?b=human");
  });
  it("на доске вопросов просьбы стоят теми же карточками", async () => {
    open("/workshop/arena/boards?b=human");
    await ask("hetzner");
    expect(all(".sec-ask").map((x) => x.dataset.secret)).toEqual(["hetzner", "game-21"]);
  });
});

describe("карточка в ленте", () => {
  const card = (asked?: number, name = "hetzner") => page(<SecretCard project="arena" name={name} about="Токен Hetzner" asked={asked} />);
  /** Час просьбы — как его назвал ответ на вызов: из сейфа. */
  const asked = async () => { let at: number | undefined; void apiModule.api.call(secretList, { project: "arena" }).then((r) => (at = r.secrets.find((s) => s.name === "hetzner")!.ask!.at)); await waitFor(() => expect(at).toBeDefined()); return at!; };
  it("ждущая просьба — с полем; прежняя просьба о том же секрете поля не повторяет", async () => {
    const at = await asked();
    const first = card(at);
    await ask("hetzner");
    first.unmount();
    card(at - 60_000);
    await waitFor(() => expect(document.querySelector(".sec-said")!.textContent).toBe("Токен Hetzner: заказ и удаление машинждёт вас"));
    expect(document.querySelector("textarea")).toBeNull();
  });
  it("сейф ещё не прочитан — карточка говорит, что просили, и не говорит, что секрета нет; прочитан и нет его — говорит", async () => {
    card(1, "ushel");
    expect(document.querySelector(".sec-said")!.textContent).toBe("Токен Hetzner");
    await waitFor(() => expect(document.querySelector(".sec-said")!.textContent).toBe("Токен Hetznerсекрета больше нет"));
  });
});
