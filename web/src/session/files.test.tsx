// Эталоны страницы (дизайн «Файлы сессии», 15–22): номер эталона — номер теста. Флот — мок; хранилище — его содержимое по хэшу.
// Эталон 24 (дизайн «Gemini во флоте: один разговор, любые харнесы»), часть файлов: файл и сайт флота узнаются у любого харнеса.
import { CallError, type SessionRow } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { type Event, fold } from "../chat/fold.ts";
import { type Ev, got, type Rec, reply, seated, use } from "../mock/convo.ts";
import type { Mock } from "../mock/fleet.ts";
import { svgUrl } from "../lib/files.ts";
import { BLOBS, goneTurn, showTurn } from "../mock/show.ts";
import { Composer } from "./Composer.tsx";
import { Md, Rows } from "./Feed.tsx";
// куски страницы, которые лента грузит при первом показе, загружены заранее: показ не ждёт чтения модулей с диска
import "./Markdown.tsx";
import "./Mermaid.tsx";
import type { Talk } from "./talk.ts";
import { reads } from "../reads.ts";
import { fleetDown, fleetUp, page, refusal } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
// схему рисует библиотека: здесь проверяется, что страница делает с её ответом — рисунок или текст блока
vi.mock("mermaid", () => ({
  default: {
    initialize() {},
    parse: async (code: string) => !code.includes("не схема"),
    render: async () => ({ svg: "<svg xmlns='http://www.w3.org/2000/svg'><text>Схема</text></svg>" }),
  },
}));

let mock: Mock;
/** запросы страницы флоту: имя и ввод */
let calls: Array<{ name: string; input: Record<string, unknown> }>;

beforeEach(async () => {
  mock = await fleetUp();
  calls = [];
  const call = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation(async (def: any, input: any, o?: any) => {
    calls.push({ name: def.name, input });
    const out = await call(def, input, o);
    // ссылка хранилища: содержимое читается по ней, а не из ответа запроса
    return def.name === "files.get" ? { url: `https://store.test/${input.hash}${input.name ? `?name=${encodeURIComponent(input.name)}` : ""}` } : out;
  });
  vi.stubGlobal("fetch", async (url: string) => {
    const blob = BLOBS.get(new URL(url).pathname.slice(1));
    return blob ? new Response(await blob.arrayBuffer()) : new Response(null, { status: 404 });
  });
});
afterEach(() => (fleetDown(), vi.restoreAllMocks(), vi.unstubAllGlobals()));

const session = (c: string): SessionRow => mock.state.sessions[c];
const fakeTalk = (): Talk => ({ view: {} as never, events: [], loading: false, error: null, reread() {}, more: false, older: "idle", loadMore() {}, send: vi.fn(async () => true), cancel: vi.fn(async () => null), resend: async () => undefined, drop() {}, asides: [], aside: vi.fn(), dropAside() {} });
const sha = async (bytes: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.buffer as ArrayBuffer))].map((x) => x.toString(16).padStart(2, "0")).join("");
/** Хэш браузер считает вне часов теста, поддельная секунда его обгоняет: ждём сам расчёт — n-й с этого места. */
const hashing = () => {
  const digest = vi.spyOn(crypto.subtle, "digest");
  return async (n: number) => (await waitFor(() => expect(digest).toHaveBeenCalledTimes(n)), await digest.mock.results[n - 1].value);
};
const gets = () => calls.filter((c) => c.name === "files.get");
/** Лента из событий разговора — как её сворачивает страница. */
const show = (events: readonly Event[]) => {
  const view = fold(events);
  return page(<Rows rows={view.rows} />);
};
/** Лента из записей мока: места им ставятся по порядку, как у ядра Host. */
const feed = (events: Ev[]) => show(seated(events, "docs@laptop"));
const sent = (path: string) => document.querySelector<HTMLElement>(`.fileshow[data-file="${path}"]`)!;
const turn = () => showTurn(Date.now() - 60_000, "docs@laptop", "Покажи время ответа за сутки.");
/** Ответ вызова отправки файла с этим путём: имя, хэш, размер. */
function answerOf(events: Rec[], path: string): { name: string; hash: string; size: number } {
  const call = events.flatMap((e) => (e.kind === "out" ? e.parts : [])).find((p) => p.t === "call" && p.input.path === path) as { id: string };
  return JSON.parse(events.find((e): e is Extract<Rec, { kind: "tool" }> => e.kind === "tool" && e.id === call.id)!.text);
}

describe("файлы: человек загружает", () => {
  it("эталон 15 · файл любого вида в поле ввода: хэш в браузере, загрузка по ссылке; в сообщении — имя, хэш, размер", async () => {
    const talk = fakeTalk();
    page(<Composer s={session("docs@laptop")} talk={talk} />);
    const box = screen.getByLabelText("Сообщение сессии");
    const bytes = new Uint8Array(3072).fill(7);
    const hash = await sha(bytes);
    const hashed = hashing();
    fireEvent.paste(box, { clipboardData: { files: [new File([bytes], "dump.bin", { type: "application/octet-stream" })] } });
    await waitFor(() => expect(screen.getByText("dump.bin")).toBeTruthy());
    fireEvent.change(box, { target: { value: "Вот дамп, разбери его." } });
    fireEvent.keyDown(box, { key: "Enter" });
    await hashed(1);
    await waitFor(() => expect(talk.send).toHaveBeenCalledWith("Вот дамп, разбери его.", [{ name: "dump.bin", hash, size: 3072 }], undefined));
    // содержимое ушло в хранилище по ссылке, а не в сообщение
    expect(calls.find((c) => c.name === "files.put")!.input).toEqual({ files: [{ hash, size: 3072 }] });
    expect(BLOBS.get(hash)?.size).toBe(3072);
    // то же содержимое второй раз: ссылки нет — загрузки нет
    const put = vi.spyOn(mock, "put");
    fireEvent.paste(box, { clipboardData: { files: [new File([bytes], "копия.bin")] } });
    fireEvent.change(box, { target: { value: "ещё раз" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await hashed(2);
    await waitFor(() => expect(talk.send).toHaveBeenCalledWith("ещё раз", [{ name: "копия.bin", hash, size: 3072 }], undefined));
    expect(put).not.toHaveBeenCalled();
  });

  // чьё: приёмка code-triage, 24 дек. (w1461)
  it("svg стоит адресом data:, остальные картинки — blob:", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>', events = turn(), ask = events[0] as Extract<Rec, { kind: "in" }>;
    BLOBS.set("f".repeat(64), new Blob([svg]));
    feed([{ ...ask, files: [{ name: "схема.svg", hash: "f".repeat(64), size: svg.length }] }, ...events.slice(1)]);
    const pic = await waitFor(() => { const img = document.querySelector<HTMLImageElement>('.me-pic[data-file="схема.svg"] img'); expect(img).toBeTruthy(); return img!; });
    expect(pic.src).toBe(svgUrl(svg));
  });

  it("эталон 16 · сообщение человека с файлами: превью картинки; документ строкой с размером и «скачать»", async () => {
    feed(turn());
    const pic = await waitFor(() => {
      const img = document.querySelector<HTMLImageElement>('.me-pic[data-file="maket.png"] img');
      expect(img).toBeTruthy();
      return img!;
    });
    expect(pic.src).toMatch(/^blob:/);
    const doc = document.querySelector<HTMLElement>('.me-file[data-file="spec.pdf"]')!;
    expect(doc.textContent).toContain("spec.pdf");
    expect(doc.textContent).toContain("2,3 МБ");
    expect(screen.getByRole("button", { name: "Скачать spec.pdf" })).toBeTruthy();
    // документ не читается, пока его не скачивают
    expect(gets().map((c) => c.input.hash)).not.toContain((turn()[0] as Extract<Rec, { kind: "in" }>).files![1].hash);
  });
});

describe("файлы: сессия отправила", () => {
  // чьё: рабочий флот 19 и 22 дек. 2026 — картинку открыли через секунду после записи о ней, и «Такого файла нет» осталось в ленте
  it("запись о файле пришла раньше самого файла — страница спросит ещё раз и покажет его; не пришёл — отказ словом", async () => {
    const { hash } = answerOf(turn(), "out/latency.svg"), call = vi.mocked(apiModule.api.call).getMockImplementation() as any;
    let late = 2;
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => { if (def.name === "files.get" && input.hash === hash && late-- > 0) throw new CallError("no_file", "содержимого в хранилище нет"); return call(def, input, o); }) as never);
    const { unmount } = feed(turn());
    await waitFor(() => expect(late).toBe(1));
    expect(sent("out/latency.svg").querySelector(".filefail")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(6_500));
    await waitFor(() => expect(sent("out/latency.svg").querySelector("img.pic")).toBeTruthy());
    unmount();
    reads.clear();
    late = Infinity;
    feed(turn());
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    await waitFor(() => expect(sent("out/latency.svg").querySelector(".filefail")!.textContent).toBe("Такого файла нет"));
  });

  it("эталон 17 · вызов отправки с ответом: файл в ленте под подписью; строки инструмента нет; «целиком» без второго чтения", async () => {
    feed(turn());
    const card = sent("out/latency.svg");
    expect(card.textContent).toContain("Время ответа за сутки");
    expect(card.textContent).toContain("out/latency.svg");
    await waitFor(() => expect(card.querySelector("img.pic")).toBeTruthy());
    // вызовы отправки и сайта стоят в ленте сами: в стопке строк инструментов их нет
    for (const row of document.querySelectorAll(".toolrow")) expect(row.textContent).not.toMatch(/Отправка файла|Сайт/);
    const { hash } = answerOf(turn(), "out/latency.svg");
    const before = gets().filter((c) => c.input.hash === hash).length;
    fireEvent.click(screen.getByRole("button", { name: "Открыть целиком: Время ответа за сутки" }));
    expect(document.querySelector('[data-step="file"] img.filepic')).toBeTruthy();
    expect(gets().filter((c) => c.input.hash === hash)).toHaveLength(before);
    expect(before).toBe(1);
  });

  // чьё: договор — «pics — картинки результата (имя, хэш, размер)»: картинка результата инструмента — файл флота
  it("картинка результата инструмента — файлом флота: превью в карточке, по нажатию — целиком листом страницы, новой вкладки нет", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const at = Date.now();
    feed([reply([use("r1", "Read", "read", { path: "shots/header-390.png" })], at), { ...got("r1", "", at), pics: [answerOf(turn(), "shots/header-390.png")] }]);
    // карточка чтения свёрнута: картинка — в её теле
    expect(document.querySelector(".me-pic")).toBeNull();
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    await waitFor(() => expect(document.querySelector('.me-pic[data-file="header-390.png"] img')).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Открыть целиком: header-390.png" }));
    expect(open).not.toHaveBeenCalled();
    expect(document.querySelector('[data-step="file"] img.filepic')).toBeTruthy();
  });

  it("эталон 18 · вид не показывается (архив): строка со «скачать»; файл скачивается под своим именем", async () => {
    feed(turn());
    const card = sent("dist/report.zip");
    expect(card.textContent).toContain("Сборка отчёта");
    expect(card.textContent).toContain("47 КБ");
    expect(card.querySelector("img, iframe, pre")).toBeNull();
    const clicked: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    });
    fireEvent.click(screen.getByRole("button", { name: "Скачать report.zip" }));
    await waitFor(() => expect(clicked).toHaveLength(1));
    // ссылка несёт имя: хранилище отдаёт файл вложением под ним
    expect(gets().at(-1)!.input).toMatchObject({ name: "report.zip" });
    expect(clicked[0]).toMatchObject({ download: "report.zip", href: expect.stringContaining("name=report.zip") });
    // до скачивания содержимое архива не читалось
    expect(gets().filter((c) => c.input.hash === gets().at(-1)!.input.hash)).toHaveLength(1);
  });

  it("эталон 19 · вызов сайта с ответом: сайт в рамке-песочнице; адрес открывается в новой вкладке", () => {
    feed(turn());
    const card = document.querySelector<HTMLElement>('.fileshow[data-site="out/site"]')!;
    expect(card.textContent).toContain("Отчёт за сутки");
    const frame = card.querySelector<HTMLIFrameElement>("iframe.htmlframe")!;
    // у сайта свой адрес: рамка оставляет ему его источник — без него панель сайта не достаёт до своей базы
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-popups allow-same-origin");
    expect(frame.getAttribute("src")).toMatch(/\/s\/[0-9a-f]{32}\//);
    const link = card.querySelector<HTMLAnchorElement>("a")!;
    expect([link.getAttribute("href"), link.target, link.rel]).toEqual([frame.getAttribute("src"), "_blank", "noreferrer noopener"]);
    fireEvent.click(screen.getByRole("button", { name: "Открыть целиком: Отчёт за сутки" }));
    expect(document.querySelector('[data-step="file"] iframe.htmlframe')?.getAttribute("src")).toBe(frame.getAttribute("src"));
  });

  // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — эталон 24, часть файлов: инструмент флота узнаётся по сути, а не по написанию имени
  it("эталон 24 · файл и сайт флота стоят в ленте сами у любого харнеса: имя сервера fleet харнес пишет по-своему", () => {
    const at = Date.now();
    feed([
      { kind: "out", harness: "agy", model: "gemini-3.5-pro", at, parts: [use("f1", "mcp_fleet_file_send", "other", { to: "docs@laptop", path: "out/отчёт.zip", title: "Отчёт" }), use("s1", "mcp_fleet_site_publish", "other", { to: "docs@laptop", dir: "out/site", title: "Сайт отчёта" })] },
      got("f1", JSON.stringify({ name: "отчёт.zip", hash: "b40f93d17a2c5e06b40f93d17a2c5e06b40f93d17a2c5e06b40f93d17a2c5e06", size: 48210 }), at),
      got("s1", JSON.stringify({ url: "/mock/s/3f9a1c7e5b2d4f608a1c3e5f7b9d0c2e/index.html", files: 3, size: 9318 }), at),
    ]);
    expect(sent("out/отчёт.zip").textContent).toContain("Отчёт");
    expect(screen.getByRole("button", { name: "Скачать отчёт.zip" })).toBeTruthy();
    expect(document.querySelector('.fileshow[data-site="out/site"] iframe.htmlframe')).toBeTruthy();
    // в стопке строк инструментов их нет
    expect(document.querySelectorAll(".toolrow")).toHaveLength(0);
  });

  it("эталон 20 · блок ```mermaid: схема; не разобралась — текст блока", async () => {
    page(<Md text={"Так идёт отправка:\n\n```mermaid\nsequenceDiagram\n  C->>H: file_send\n```\n\n```mermaid\nэто не схема\n```"} />);
    const blocks = await waitFor(() => {
      const list = [...document.querySelectorAll(".codeblock")];
      expect(list).toHaveLength(2);
      expect(list[0].querySelector("img.svgview")).toBeTruthy();
      expect(list[1].querySelector("pre")?.textContent).toBe("это не схема");
      return list;
    });
    expect(blocks[1].querySelector("img")).toBeNull();
    // схема открывается тем же листом «целиком»; «Код» возвращает текст блока
    fireEvent.click(screen.getByRole("button", { name: "Открыть схему целиком" }));
    await waitFor(() => expect(document.querySelector('[data-step="file"] img.svgview')).toBeTruthy());
    fireEvent.click(blocks[0].querySelector("button.linkbtn")!);
    expect(blocks[0].querySelector("pre")?.textContent).toContain("sequenceDiagram");
  });

  it("схема не собирается заново, пока ответ пишется дальше: тот же рисунок на месте", async () => {
    const scheme = "~~~mermaid\nsequenceDiagram\n  C->>H: file_send\n~~~";
    const wrap = (text: string) => <MantineProvider><Md text={text} /></MantineProvider>;
    const { rerender } = render(wrap(scheme));
    const img = await waitFor(() => { const el = document.querySelector("img.svgview"); expect(el).toBeTruthy(); return el!; });
    // ответ дописался после схемы — рисунок тот же узел страницы
    rerender(wrap(scheme + "\n\nДальше идёт текст"));
    expect(document.querySelector("img.svgview")).toBe(img);
    // схема дописывается и на этом куске не разбирается — прежний рисунок остаётся
    rerender(wrap(scheme.replace("file_send", "file_send\n  это не схема")));
    await act(() => vi.advanceTimersByTimeAsync(20));
    expect(document.querySelector("img.svgview")).toBe(img);
  });

  it("эталон 21 · содержимого нет или вызов отказан: слово на месте файла, лента цела", async () => {
    const at = Date.now();
    const refused = [
      reply([use("t9", "mcp__fleet__file_send", "other", { to: "nightcheck@server", path: "out/нет.png", title: "Снимок" })], at),
      got("t9", "no_file: out/нет.png: такого файла нет (trace t1)", at, undefined, true),
      reply([use("t10", "mcp__fleet__site_publish", "other", { to: "nightcheck@server", dir: "out/пусто" })], at),
      got("t10", "no_index: out/пусто: в папке нет index.html (trace t2)", at, undefined, true),
    ];
    feed([...goneTurn(Date.now() - 60_000, "nightcheck@server", "Проверь флот.", "Три машины из четырёх на сборке 412."), ...refused]);
    // ответ есть, содержимого в хранилище нет: страница ждёт его четверть минуты — вдруг машина ещё отдаёт
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    await waitFor(() => expect(sent("out/builds.png").querySelector(".filefail")?.textContent).toBe("Такого файла нет"));
    expect(sent("out/builds.png").textContent).toContain("Сборки по машинам");
    // вызов отказан словом — оно и стоит на месте файла и сайта
    expect(sent("out/нет.png").querySelector(".filefail")?.textContent).toBe("Такого файла нет");
    expect(document.querySelector('.fileshow[data-site="out/пусто"] .filefail')?.textContent).toBe("В папке нет index.html");
    expect(document.querySelector('.fileshow[data-site="out/пусто"] iframe')).toBeNull();
    // лента цела: сообщение человека и ответ сессии на месте
    expect(screen.getByText("Проверь флот.")).toBeTruthy();
    expect(screen.getByText(/Три машины из четырёх/)).toBeTruthy();
  });

  it("эталон 22 · лента архива, машина выключена: файлы и сайт показываются так же", async () => {
    // разговор из архива — те же записи разговора из истории флота, что у живой сессии; машины и её сессии во флоте нет
    expect(session("gone@offline")).toBeUndefined();
    show(seated(turn(), "gone@offline"));
    await waitFor(() => expect(sent("out/latency.svg").querySelector("img.pic")).toBeTruthy());
    await waitFor(() => expect(sent("shots/header-390.png").querySelector("img.pic")).toBeTruthy());
    expect(document.querySelector('.fileshow[data-site="out/site"] iframe.htmlframe')).toBeTruthy();
    // сообщение человека — его пузырём
    expect(document.querySelector(".me")?.textContent).toContain("Покажи время ответа за сутки.");
    // страница ходила только в службу файлов: запросов машине нет
    expect([...new Set(calls.map((c) => c.name))]).toEqual(["files.get"]);
  });
});

// чьё: слово code-front 23 дек. — пока файл грузится, вторую отправку не пускать, набранное не стирать (w797)
describe("файл грузится", () => {
  const at = async () => {
    const hashed = hashing(), talk = fakeTalk(), c = "docs@laptop", waits: Array<{ ok(): void; no(e: unknown): void; stop?: AbortSignal }> = [];
    vi.spyOn(apiModule, "putBytes").mockImplementation((_url, _body, stop) => new Promise((ok, no) => { waits.push({ ok, no, stop }); stop?.addEventListener("abort", () => no(new DOMException("снят", "AbortError"))); }));
    page(<Composer s={session(c)} talk={talk} />);
    const field = screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии"), say = (value: string) => fireEvent.change(field, { target: { value } });
    fireEvent.paste(field, { clipboardData: { files: [new File([`файл ${Math.random()}`], "note.txt", { type: "text/plain" })] } });
    say("вот файл");
    fireEvent.keyDown(field, { key: "Enter" });
    await hashed(1);
    await waitFor(() => expect(waits).toHaveLength(1));
    return { talk, waits, field, say, hashed };
  };
  it("текст стоит в поле, второй Enter ничего не шлёт; загрузился — ушло один раз, дописанное следом осталось", async () => {
    const { talk, waits, field, say } = await at();
    expect(field.value).toBe("вот файл");
    fireEvent.keyDown(field, { key: "Enter" });
    say("вот файл и ещё слово");
    waits[0].ok();
    await waitFor(() => expect(talk.send).toHaveBeenCalledTimes(1));
    expect((talk.send as ReturnType<typeof vi.fn>).mock.calls[0].slice(0, 2)).toEqual(["вот файл", [expect.objectContaining({ name: "note.txt" })]]);
    expect([waits.length, field.value, screen.queryByText("note.txt")]).toEqual([1, "вот файл и ещё слово", null]);
  });
  it("не загрузился — слова причины, текст и файл на месте, набранное следом не затёрто; крестик прерывает загрузку без слов", async () => {
    const { talk, waits, field, say, hashed } = await at();
    say("вот файл, исправлено");
    waits[0].no(new TypeError("Failed to fetch"));
    await waitFor(() => expect(refusal()).toBe("Файл не загружен: нет связи с хранилищем"));
    expect([field.value, !!screen.getByText("note.txt")]).toEqual(["вот файл, исправлено", true]);
    fireEvent.keyDown(field, { key: "Enter" });
    await hashed(2);
    await waitFor(() => expect(waits).toHaveLength(2));
    fireEvent.click(screen.getByLabelText("Убрать note.txt"));
    expect(waits[1].stop!.aborted).toBe(true);
    await waitFor(() => expect(screen.queryByText("note.txt")).toBeNull());
    expect([field.value, (talk.send as ReturnType<typeof vi.fn>).mock.calls.length, refusal()]).toEqual(["вот файл, исправлено", 0, "Файл не загружен: нет связи с хранилищем"]);
  });
});
