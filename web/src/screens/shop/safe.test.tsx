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
    const card = await ask("cloudflare-tunnel");
    expect(card.querySelector(".sec-h")!.textContent).toBe("Токен Cloudflare: туннель до домашней машиныЛежащий не подошёл: токен «Инфры» правит адреса, а туннель ему закрытbuild: открыть домашнюю машину наружу под своим адресом. Без него — оставлю её доступной только из сети");
    expect([within(card).getByRole("link").getAttribute("href"), card.querySelector(".sec-where")!.textContent]).toEqual(["https://dash.cloudflare.com/profile/api-tokens", "dash.cloudflare.com/profile/api-tokens"]);
  });
  // чьё: page/d-secrets, готово 3 — после «Положить» значения нет ни на странице, ни в хранилище браузера
  it("«Положить»: значение уходит запросом в сейф и больше нигде не остаётся — ни на странице, ни в кэше чтений, ни в хранилище", async () => {
    const out = sent();
    setup();
    const field = within(await ask("cloudflare-tunnel")).getByLabelText("Токен");
    type(field, ` ${VALUE}\n`);
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(document.querySelector('.sec-ask[data-secret="cloudflare-tunnel"]')).toBeNull());
    expect(out).toEqual([["secret.put", { project: "arena", name: "cloudflare-tunnel", values: { CLOUDFLARE_API_TOKEN: VALUE } }]]);
    expect((await row("cloudflare-tunnel")).textContent).toContain("Токен Cloudflare: туннель до домашней машины");
    const kept = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, reads.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]), reads.getMutationCache().getAll().map((m) => m.state)]);
    expect([document.documentElement.outerHTML.includes(VALUE), all("textarea").some((x) => (x as HTMLTextAreaElement).value.includes(VALUE)), kept.includes(VALUE)]).toEqual([false, false, false]);
  });
  it("браузер значения не запоминает и наружу не шлёт: ни подстановки, ни автозамены, ни проверки правописания; «показать» — по нажатию", async () => {
    setup();
    const card = await ask("cloudflare-tunnel"), field = within(card).getByLabelText("Токен");
    expect([field.getAttribute("autocomplete"), field.getAttribute("autocorrect"), field.getAttribute("spellcheck"), field.closest("form")!.getAttribute("autocomplete"), field.hasAttribute("data-seen")]).toEqual(["off", "off", "false", "off", false]);
    fireEvent.click(within(card).getByRole("button", { name: "Показать" }));
    expect(field.hasAttribute("data-seen")).toBe(true);
  });
  it("сейф отказал — сказано, что не вышло, а введённое осталось в поле", async () => {
    setup();
    const field = within(await ask("cloudflare-tunnel")).getByLabelText<HTMLTextAreaElement>("Токен");
    served((def, r) => { if (def === "secret.put") throw new CallError("changed", "секрет cloudflare-tunnel сменили, пока шла правка: повтори"); return r; });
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
  it("похожий лежит у другого проекта — берут там же, хоть переменная и другая, — отдаётся одним нажатием, без значения; истёкший не предлагают", async () => {
    const out = sent();
    list((rows) => [...rows, { ...rows.find((r) => r.project === "infra" && r.name === "cloudflare")!, name: "stary", about: "Старый", until: 1 }]);
    setup();
    const card = await ask("cloudflare-tunnel"), offers = await within(card).findAllByRole("button", { name: /^Дать тот, что уже лежит/ });
    expect(offers.map((x) => x.textContent)).toEqual(["Дать тот, что уже лежитТокен Cloudflare: адреса зоны example.org · Инфра"]);
    fireEvent.click(offers[0]);
    await waitFor(() => expect(out).toEqual([["secret.put", { project: "arena", name: "cloudflare-tunnel", same: { project: "infra", name: "cloudflare" } }]]));
  });
  // чьё: page/d-safe-share, «Решение»: карточка без поля — что это, у кого лежит, кто просит и зачем; «Дать доступ» и «Не дам»
  it("просят доступ к лежащему — поля и адреса нет, сказано, у кого лежит; «Дать доступ» уходит ссылкой, без значения и слов", async () => {
    const out = sent();
    setup();
    const card = await ask("hetzner");
    await waitFor(() => expect(card.textContent).toBe("Токен Hetzner: все машиныcoder: поднять вторую машину под ночные прогоны. Без него — гоняю на нынешней, ночь займёт вдвое дольшеУже лежит у проекта ИнфраДать доступНе дам"));
    expect([card.querySelector("textarea"), within(card).queryByRole("link")]).toEqual([null, null]);
    fireEvent.click(within(card).getByRole("button", { name: "Дать доступ" }));
    await waitFor(() => expect(out).toEqual([["secret.put", { project: "arena", name: "hetzner", same: { project: "infra", name: "hetzner" } }]]));
    const line = await row("hetzner");
    fireEvent.click(line.querySelector(".safe-row")!);
    expect(line.querySelector("dl")!.textContent).toContain("лежиту проекта Инфра");
  });
  it("доступа не дали — отказ в списке, и дать его можно и после", async () => {
    const out = sent();
    setup();
    fireEvent.click(within(await ask("hetzner")).getByRole("button", { name: "Не дам" }));
    const line = await row("hetzner");
    expect([out, line.textContent.includes("не дали")]).toEqual([[["secret.deny", { project: "arena", name: "hetzner" }]], true]);
    fireEvent.click(line.querySelector(".safe-row")!);
    fireEvent.click(within(line).getByRole("button", { name: "Дать доступ" }));
    await waitFor(() => expect(out.at(-1)).toEqual(["secret.put", { project: "arena", name: "hetzner", same: { project: "infra", name: "hetzner" } }]));
  });
  it("прежний не подошёл — отдать лежащий у другого проекта не предлагают", async () => {
    list((rows) => [...rows, { ...rows.find((r) => r.name === "game-21")!, project: "infra", ask: undefined }]);
    setup();
    await within(await ask("cloudflare-tunnel")).findByRole("button", { name: /^Дать тот/ });
    expect(within(await ask("game-21")).queryByRole("button", { name: /^Дать тот/ })).toBeNull();
  });
  // чьё: сверка покрытия 24 дек. — отказ виден в списке, и его можно отменить, положив секрет
  it("«Не дам» уходит сразу; отказ стоит в списке, и положить секрет можно и после него", async () => {
    const out = sent();
    setup();
    fireEvent.click(within(await ask("cloudflare-tunnel")).getByRole("button", { name: "Не дам" }));
    expect(out).toEqual([["secret.deny", { project: "arena", name: "cloudflare-tunnel" }]]);
    const line = await row("cloudflare-tunnel");
    expect(line.textContent).toContain("не дали");
    fireEvent.click(line.querySelector(".safe-row")!);
    fireEvent.click(within(line).getByRole("button", { name: "Положить" }));
    type(within(line).getByLabelText("Токен"), VALUE);
    fireEvent.click(within(line).getByRole("button", { name: "Положить" }));
    await waitFor(() => expect(out.at(-1)).toEqual(["secret.put", { project: "arena", name: "cloudflare-tunnel", values: { CLOUDFLARE_API_TOKEN: VALUE } }]));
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
    expect(all(".safe-one").map((x) => [x.dataset.secret, x.querySelector(".safe-when")!.textContent])).toEqual([["storage", "до 16 дек."], ["journal-db", ""], ["cloudflare", ""], ["mail", ""], ["game-21", ""]]);
    const line = await row("cloudflare");
    expect(line.querySelector(".safe-use")!.textContent).toContain("build · wrangler deploy");
    fireEvent.click(line.querySelector(".safe-row")!);
    expect(line.querySelector("dl")!.textContent).toContain("CLOUDFLARE_API_TOKEN");
    expect(line.querySelector("dl")!.textContent).toMatch(/действуетдо \d+ /);
  });
  // чьё: page/d-secrets, «Кому и чем заперто» — ссылку меняют у её источника
  it("отдан из другого проекта — сказано, чей, и сменить его здесь нечем; «Убрать» говорит, что сам секрет останется", async () => {
    setup();
    const line = await row("mail");
    fireEvent.click(line.querySelector(".safe-row")!);
    expect(line.querySelector("dl")!.textContent).toContain("лежиту проекта Инфра");
    expect(within(line).queryByRole("button", { name: "Сменить" })).toBeNull();
    fireEvent.click(within(line).getByRole("button", { name: "Убрать" }));
    await screen.findByText("Команды проекта перестанут его получать. Сам секрет останется: Инфра.");
  });
  // чьё: page/d-safe-share, «Решение»: у хозяина в строке секрета — кому открыт и «Забрать»
  it("открыт другому проекту — сказано, кому, когда и кем; «Забрать» спрашивает и убирает ссылку у получателя, секрет на месте; «Убрать» называет, у кого пропадёт", async () => {
    const out = sent();
    open("/workshop/infra/setup");
    const line = await row("mail");
    fireEvent.click(line.querySelector(".safe-row")!);
    await waitFor(() => expect(line.querySelector(".safe-given")!.textContent).toMatch(/^Арена · \d+ .+, .+Забрать$/));
    fireEvent.click(within(line).getByRole("button", { name: "Убрать" }));
    await screen.findByText(/Пропадёт и у тех, кому открыт: Арена\.$/);
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByText(/Пропадёт и у тех/)).toBeNull());
    fireEvent.click(within(line).getByRole("button", { name: "Забрать" }));
    await screen.findByText("Забрать доступ: Арена?");
    expect(out).toEqual([]);
    fireEvent.click(screen.getAllByRole("button", { name: "Забрать" }).find((x) => !line.contains(x))!);
    await waitFor(() => expect(out).toEqual([["secret.remove", { project: "arena", name: "mail" }]]));
    await waitFor(() => expect(line.querySelector(".safe-given")).toBeNull());
    expect(await row("mail")).toBeTruthy();
  });
});

describe("счёт в шапке", () => {
  it("просьбы — в счёте вопросов; вопросов нет — счёт ведёт к сейфу", async () => {
    setup();
    expect((await screen.findByRole("link", { name: "4 вопроса вам" })).getAttribute("href")).toBe("/workshop/arena/boards?b=human");
  });
  it("на доске вопросов просьбы стоят теми же карточками", async () => {
    open("/workshop/arena/boards?b=human");
    await ask("hetzner");
    expect(all(".sec-ask").map((x) => x.dataset.secret)).toEqual(["hetzner", "game-21", "cloudflare-tunnel"]);
  });
});

describe("карточка в ленте", () => {
  const card = (asked?: number, name = "cloudflare-tunnel") => page(<SecretCard project="arena" name={name} about="Токен Cloudflare" asked={asked} />);
  /** Час просьбы — как его назвал ответ на вызов: из сейфа. */
  const asked = async () => { let at: number | undefined; void apiModule.api.call(secretList, { project: "arena" }).then((r) => (at = r.secrets.find((s) => s.name === "cloudflare-tunnel")!.ask!.at)); await waitFor(() => expect(at).toBeDefined()); return at!; };
  it("ждущая просьба — с полем; прежняя просьба о том же секрете поля не повторяет", async () => {
    const at = await asked();
    const first = card(at);
    expect((await ask("cloudflare-tunnel")).querySelector("textarea")).not.toBeNull();
    first.unmount();
    card(at - 60_000);
    await waitFor(() => expect(document.querySelector(".sec-said")!.textContent).toBe("Токен Cloudflare: туннель до домашней машиныждёт вас"));
    expect(document.querySelector("textarea")).toBeNull();
  });
  it("сейф ещё не прочитан — карточка говорит, что просили, и не говорит, что секрета нет; прочитан и нет его — говорит", async () => {
    card(1, "ushel");
    expect(document.querySelector(".sec-said")!.textContent).toBe("Токен Cloudflare");
    await waitFor(() => expect(document.querySelector(".sec-said")!.textContent).toBe("Токен Cloudflareсекрета больше нет"));
  });
});
