// Переводчик Muse на чистом входе (карточка hosta-proxy-muse-1): StreamTranslator, MessageReducer, mapUpstreamError, quotaHeaders.
// Вход — зафиксированные события Responses той же формы, что шлёт модель коробки (tools/box/model.mjs: replyResponses).
// StreamTranslator и MessageReducer проверяются напрямую; mapUpstreamError и quotaHeaders из модуля не выходят — их вход здесь
// вызов модели messages() с провайдером — локальным сервером. Стенда Host нет. Источник каждого свойства — нынешнее поведение кода, «чьё: код».
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import { createGzip } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import type { Timer } from "@sb/protocol";
import { messages } from "../src/muse/handle.ts";
import { toMetaRequest } from "../src/muse/request.ts";
import type { Creds } from "../src/muse/search.ts";
import { MessageReducer, messageStart, StreamTranslator } from "../src/muse/stream.ts";

type Json = Record<string, any>;
const MODEL = "muse-spark-1.3";
const ASK = { model: MODEL, max_tokens: 4096, messages: [{ role: "user", content: "привет" }] };

// ── события провайдера, форма модели коробки ──
const created = { type: "response.created", response: { id: "resp_1", model: MODEL, status: "in_progress" } };
const msgItem = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const msgAdded = (i = 0) => ({ type: "response.output_item.added", output_index: i, item: { ...msgItem(""), content: [] } });
const textDelta = (delta: string, i = 0) => ({ type: "response.output_text.delta", output_index: i, delta });
const msgDone = (text: string, i = 0) => ({ type: "response.output_item.done", output_index: i, item: msgItem(text) });
const callItem = (call_id: string, name: string, args: string) => ({ type: "function_call", call_id, name, arguments: args });
const callAdded = (call_id: string, name: string, i = 0) => ({ type: "response.output_item.added", output_index: i, item: callItem(call_id, name, "") });
const argsDelta = (delta: string, i = 0) => ({ type: "response.function_call_arguments.delta", output_index: i, delta });
const callDone = (call_id: string, name: string, args: string, i = 0) => ({ type: "response.output_item.done", output_index: i, item: callItem(call_id, name, args) });
const completed = (output: Json[], usage: Json = { input_tokens: 10, output_tokens: 5, total_tokens: 15 }) => ({ type: "response.completed", response: { id: "resp_1", model: MODEL, status: "completed", output, usage } });
/** Ответ одним сообщением, текст кусками. */
const textReply = (...chunks: string[]) => [created, msgAdded(), ...chunks.map((c) => textDelta(c)), msgDone(chunks.join("")), completed([msgItem(chunks.join(""))])];

// ── StreamTranslator и MessageReducer напрямую ──
const translator = (req: Json = {}) => new StreamTranslator(toMetaRequest({ ...ASK, ...req }).ctx);
/** События провайдера → события Anthropic, как их соберёт вызов: перевод и завершение. */
function run(tr: StreamTranslator, events: Json[], finish = true): Json[] {
  const out = events.flatMap((e) => tr.handle(e));
  return finish ? [...out, ...tr.finish()] : out;
}
const texts = (events: Json[]) => events.filter((e) => e.delta?.type === "text_delta").map((e) => e.delta.text as string);
const types = (events: Json[]) => events.map((e) => e.type);
/** События Anthropic → одно сообщение. */
function reduce(events: Json[]): Json {
  const r = new MessageReducer();
  r.push(messageStart("msg_1", MODEL));
  for (const e of events) r.push(e);
  return r.message!;
}

describe("StreamTranslator: текст и стоп-строки", () => {
  it("стоп-строка на стыке кусков: текст обрезан перед ней, причина — stop_sequence, дальнейший текст не уходит", () => {
    const tr = translator({ stop_sequences: ["END"] });
    const out = run(tr, [created, msgAdded(), textDelta("Hello E"), textDelta("ND tail"), textDelta(" more"), msgDone("Hello END tail more"), completed([])]);
    expect(texts(out).join("")).toBe("Hello ");
    expect(tr.stopSequence).toBe("END");
    expect(out.at(-2)).toMatchObject({ type: "message_delta", delta: { stop_reason: "stop_sequence", stop_sequence: "END" } });
    expect(types(out).filter((t) => t === "content_block_stop")).toHaveLength(1);
  });

  it("хвост куска, который ещё может стать стоп-строкой, придержан до следующего куска; не стал — уходит целиком", () => {
    const tr = translator({ stop_sequences: ["END"] });
    // придержаны последние два знака: стоп-строка длиной три может начаться в любом из них
    expect(texts(tr.handle(msgAdded()).concat(tr.handle(textDelta("Hello E"))))).toEqual(["Hello"]);
    expect(tr.text?.held).toBe(" E");
    expect(texts(tr.handle(textDelta("NX")))).toEqual([" E"]);
    const tail = tr.handle(msgDone("Hello ENX"));
    expect(texts(tail)).toEqual(["NX"]);
    expect(tail.at(-1)).toEqual({ type: "content_block_stop", index: 0 });
    expect(tr.stopSequence).toBeNull();
    expect(tr.finish()[0]).toMatchObject({ delta: { stop_reason: "end_turn", stop_sequence: null } });
  });

  it("из двух стоп-строк выигрывает та, что раньше в тексте", () => {
    const tr = translator({ stop_sequences: ["world", "lo"] });
    const out = run(tr, textReply("Hello world"));
    expect(texts(out).join("")).toBe("Hel");
    expect(tr.stopSequence).toBe("lo");
  });

  it("стоп-строк нет — каждый кусок уходит как пришёл, блок текста открыт первым куском", () => {
    const out = run(translator(), textReply("Hel", "lo"));
    expect(types(out)).toEqual(["content_block_start", "content_block_delta", "content_block_delta", "content_block_stop", "message_delta", "message_stop"]);
    expect(out[0]).toEqual({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
    expect(texts(out)).toEqual(["Hel", "lo"]);
    expect(out.at(-2)).toEqual({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 } });
  });

  it("сообщение без кусков несёт текст целиком в done; пустое сообщение блока не открывает", () => {
    const whole = run(translator(), [created, msgAdded(), msgDone("весь текст"), completed([msgItem("весь текст")])]);
    expect(reduce(whole).content).toEqual([{ type: "text", text: "весь текст" }]);
    const empty = run(translator(), [created, msgAdded(), msgDone(""), completed([])]);
    expect(types(empty)).toEqual(["message_delta", "message_stop"]);
  });

  it("поток без завершающего события: finish отдаёт придержанный хвост, закрывает блок и кончает сообщение end_turn с нулевым расходом", () => {
    const tr = translator({ stop_sequences: ["END"] });
    const out = run(tr, [created, msgAdded(), textDelta("Hello E")]);
    expect(texts(out).join("")).toBe("Hello E");
    expect(types(out).slice(-3)).toEqual(["content_block_stop", "message_delta", "message_stop"]);
    expect(tr.status).toBeNull();
    expect(out.at(-2)).toEqual({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } });
  });
});

describe("StreamTranslator: блоки, причина остановки, расход, сбой", () => {
  it("рассуждение → блок thinking с подписью, вызов функции → tool_use: причина — tool_use", () => {
    const reasoning = { type: "reasoning", id: "rs_1", encrypted_content: "enc" };
    const tr = translator({ thinking: { type: "enabled", budget_tokens: 8000 } });
    const out = run(tr, [
      created,
      { type: "response.output_item.added", output_index: 0, item: { type: "reasoning", id: "rs_1" } },
      { type: "response.reasoning_summary_text.delta", output_index: 0, summary_index: 0, delta: "думаю" },
      { type: "response.reasoning_summary_text.delta", output_index: 0, summary_index: 1, delta: "дальше" },
      { type: "response.output_item.done", output_index: 0, item: reasoning },
      msgAdded(1),
      textDelta("сейчас", 1),
      callAdded("call_1", "Read", 2),
      argsDelta('{"path":', 2),
      argsDelta('"a.txt"}', 2),
      callDone("call_1", "Read", '{"path":"a.txt"}', 2),
      completed([]),
    ]);
    const m = reduce(out);
    expect(m.content).toEqual([
      { type: "thinking", thinking: "думаю\n\nдальше", signature: expect.stringMatching(/^meta1\./) },
      { type: "text", text: "сейчас" },
      { type: "tool_use", id: "call_1", name: "Read", input: { path: "a.txt" } },
    ]);
    expect(JSON.parse(Buffer.from(m.content[0].signature.slice("meta1.".length), "base64url").toString("utf8"))).toEqual({ i: "rs_1", e: "enc" });
    expect(m.stop_reason).toBe("tool_use");
  });

  it("аргументы вызова без кусков берутся из done", () => {
    const out = run(translator(), [created, callAdded("call_1", "Read"), callDone("call_1", "Read", '{"path":"a.txt"}'), completed([])]);
    expect(reduce(out).content).toEqual([{ type: "tool_use", id: "call_1", name: "Read", input: { path: "a.txt" } }]);
  });

  it("incomplete по max_output_tokens → max_tokens; токены из кэша вычтены из входа", () => {
    const tr = translator();
    const out = run(tr, [
      created,
      msgAdded(),
      textDelta("обрыв"),
      { type: "response.incomplete", response: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [], usage: { input_tokens: 100, output_tokens: 7, input_tokens_details: { cached_tokens: 60 } } } },
    ]);
    expect(out.at(-2)).toEqual({ type: "message_delta", delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { input_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 60, output_tokens: 7 } });
  });

  it("сбой посреди потока: событие error и response.failed оставляют слова отказа в error, начатый текст закрыт", () => {
    const a = translator();
    run(a, [created, msgAdded(), textDelta("нача"), { type: "error", code: "server_error", message: "boom" }], false);
    expect(a.error).toEqual({ code: "server_error", message: "boom" });
    expect(a.status).toBeNull();
    const b = translator();
    const out = run(b, [created, msgAdded(), textDelta("нача"), { type: "response.failed", response: { status: "failed", error: { code: "server_error", message: "упал" } } }], false);
    expect(b.error).toEqual({ code: "server_error", message: "упал" });
    expect(b.status).toBe("failed");
    expect(out.at(-1)).toEqual({ type: "content_block_stop", index: 0 });
  });
});

describe("MessageReducer: события Anthropic → одно сообщение", () => {
  it("текст, рассуждение, подпись и вход инструмента складываются в блоки; message_delta кладёт причину и расход", () => {
    const m = reduce([
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "ду" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "маю" } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "при" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "вет" } },
      { type: "content_block_stop", index: 1 },
      { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "call_1", name: "Read", input: {} } },
      { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"path":' } },
      { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '"a.txt"}' } },
      { type: "content_block_stop", index: 2 },
      { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { input_tokens: 3, output_tokens: 9 } },
      { type: "message_stop" },
    ]);
    expect(m).toEqual({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: MODEL,
      content: [
        { type: "thinking", thinking: "думаю", signature: "sig" },
        { type: "text", text: "привет" },
        { type: "tool_use", id: "call_1", name: "Read", input: { path: "a.txt" } },
      ],
      stop_reason: "tool_use",
      stop_sequence: null,
      usage: { input_tokens: 3, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 9 },
    });
  });

  it("вход инструмента не JSON — уходит строкой в _raw; пустой кусок — пустой объект; без кусков вход остаётся как в начале блока", () => {
    const tool = (index: number, json?: string) => [
      { type: "content_block_start", index, content_block: { type: "tool_use", id: `call_${index}`, name: "Read", input: {} } },
      ...(json === undefined ? [] : [{ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: json } }]),
      { type: "content_block_stop", index },
    ];
    const m = reduce([...tool(0, '{"path":'), ...tool(1, ""), ...tool(2)]);
    expect(m.content.map((b: Json) => b.input)).toEqual([{ _raw: '{"path":' }, {}, {}]);
  });
});

// ── вызов модели целиком: провайдер — локальный сервер ──
type Hit = { path: string; headers: IncomingHttpHeaders; body: Json };
type Provider = (res: ServerResponse, hit: Hit, n: number) => void;
const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

async function listen(handler: (res: ServerResponse, path: string, body: Json, headers: IncomingHttpHeaders) => void): Promise<string> {
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => handler(res, req.url ?? "", JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"), req.headers));
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

/** Часы без тактов: ping в этих проверках не идёт. */
const clock: Timer = { setTimeout: () => 0, clearTimeout: () => {} };
const sse = (res: ServerResponse, events: Json[]) => {
  if (!res.headersSent) res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
};
const stream = (events: Json[]): Provider => (res) => (sse(res, events), void res.end());
const refusal = (status: number, body: string, headers: Record<string, string> = {}): Provider => (res) => void res.writeHead(status, headers).end(body);

/** Провайдер и вход claude: два локальных сервера, между ними — messages(). said — что вызов вернул вызывающему (текст отказа). */
async function wire(provider: Provider, creds: Partial<Creds> = {}, timer = clock) {
  const hits: Hit[] = [];
  const upstream = await listen((res, path, body, headers) => {
    const hit = { path, headers, body };
    hits.push(hit);
    provider(res, hit, hits.filter((h) => h.path === path).length);
  });
  const said: Array<string | undefined> = [];
  const gaps: string[] = [];
  const full: Creds = { key: "k", base: `${upstream}/v1`, version: "1.4.14", dialect: "openai", author: `muse/${MODEL}`, label: "Muse", window: 200_000, ...creds };
  const front = await listen((res, _path, anth) => {
    void messages(res, anth, full, new AbortController().signal, (why) => gaps.push(why), timer).then((r) => said.push(r));
  });
  const call = (anth: Json = {}) => fetch(`${front}/v1/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...ASK, ...anth }) });
  return { hits, said, call };
}
/** Поток Anthropic как объекты. */
const parse = (text: string): Json[] =>
  text
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));

describe("вызов модели: ответ без потока и поток", () => {
  it("ответ без потока: события сведены MessageReducer в одно сообщение JSON", async () => {
    const w = await wire(stream(textReply("при", "вет")));
    const r = await w.call();
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/json");
    expect(await r.json()).toEqual({
      id: expect.stringMatching(/^msg_[0-9a-f]{24}$/),
      type: "message",
      role: "assistant",
      model: MODEL,
      content: [{ type: "text", text: "привет" }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 },
    });
    expect(w.said).toEqual([undefined]);
    expect(w.hits).toHaveLength(1);
    expect(w.hits[0]!.path).toBe("/v1/responses");
    expect(w.hits[0]!.body.stream).toBe(true);
  });

  it("стоп-строка на стыке кусков в потоке: клиент получает текст до неё и stop_sequence", async () => {
    const w = await wire(stream(textReply("Hello E", "ND tail")));
    const r = await w.call({ stream: true, stop_sequences: ["END"] });
    expect(r.headers.get("content-type")).toBe("text/event-stream");
    const events = parse(await r.text());
    // придержанный хвост « E» отдан только до стоп-строки: два куска текста — «Hello» и пробел
    expect(types(events)).toEqual(["message_start", "content_block_start", "content_block_delta", "content_block_delta", "content_block_stop", "message_delta", "message_stop"]);
    expect(texts(events)).toEqual(["Hello", " "]);
    expect(events.at(-2)).toMatchObject({ delta: { stop_reason: "stop_sequence", stop_sequence: "END" } });
  });

  it("такт ping: пока ответ идёт, каждый срок шлёт ping и ставит следующий; ответ кончен — срок снят", async () => {
    const left: unknown[] = [];
    let armed = 0;
    // первые два срока выходят сразу, третий остаётся стоять
    const timer: Timer = { setTimeout: (fn) => (++armed <= 2 && queueMicrotask(fn), armed), clearTimeout: (h) => void left.push(h) };
    const events = parse(await (await (await wire(stream(textReply("при", "вет")), {}, timer)).call({ stream: true })).text());
    expect(events.filter((e) => e.type === "ping")).toHaveLength(2);
    expect(types(events.filter((e) => e.type !== "ping"))).toEqual(["message_start", "content_block_start", "content_block_delta", "content_block_delta", "content_block_stop", "message_delta", "message_stop"]);
    expect([armed, left]).toEqual([3, [3]]);
  });

  it("поток без завершающего события, ответ потоком: начатый текст закрыт, затем событие error, message_stop нет", async () => {
    const w = await wire(stream([created, msgAdded(), textDelta("полови")]));
    const r = await w.call({ stream: true });
    expect(r.status).toBe(200);
    const events = parse(await r.text());
    expect(types(events)).toEqual(["message_start", "content_block_start", "content_block_delta", "content_block_stop", "error"]);
    expect(events.at(-1)).toEqual({ type: "error", error: { type: "api_error", message: "upstream stream ended without a final event" } });
    expect(w.said).toEqual(["upstream stream ended without a final event"]);
  });

  it("поток без завершающего события, ответ без потока: 500 конвертом ошибки, а не сообщение с end_turn", async () => {
    const w = await wire(stream([created, msgAdded(), textDelta("полови")]));
    const r = await w.call();
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ type: "error", error: { type: "api_error", message: "upstream stream ended without a final event" } });
    expect(w.said).toEqual(["upstream stream ended without a final event"]);
  });

  it("сбой посреди потока, ответ потоком: начатые блоки закрыты, затем событие error словами провайдера", async () => {
    const w = await wire(stream([created, msgAdded(), textDelta("нача"), callAdded("call_1", "Read", 1), argsDelta("{", 1), { type: "error", code: "server_error", message: "boom" }]));
    const r = await w.call({ stream: true });
    expect(r.status).toBe(200);
    const events = parse(await r.text());
    expect(types(events)).toEqual(["message_start", "content_block_start", "content_block_delta", "content_block_stop", "content_block_start", "content_block_delta", "content_block_stop", "error"]);
    expect(events.at(-1)).toEqual({ type: "error", error: { type: "api_error", message: "boom" } });
    expect(w.said).toEqual(["boom"]);
  });

  it("сбой посреди потока, ответ без потока: 500 конвертом ошибки; слова о лимите — rate_limit_error", async () => {
    const failed = (message: string) => stream([created, msgAdded(), textDelta("нача"), { type: "response.failed", response: { status: "failed", error: { code: "server_error", message } } }]);
    const a = await (await wire(failed("упал"))).call();
    expect(a.status).toBe(500);
    expect(await a.json()).toEqual({ type: "error", error: { type: "api_error", message: "упал" } });
    const b = await (await wire(failed("Rate limit reached"))).call();
    expect(b.status).toBe(500);
    expect(await b.json()).toEqual({ type: "error", error: { type: "rate_limit_error", message: "Rate limit reached" } });
  });

  it("провайдер оборвал соединение посреди потока: клиент получил начало, затем error «upstream stream broke»", async () => {
    let cut = () => {};
    const w = await wire((res) => {
      sse(res, [created, msgAdded(), textDelta("нача")]);
      cut = () => res.destroy();
    });
    const r = await w.call({ stream: true });
    const reader = r.body!.getReader();
    const dec = new TextDecoder();
    let text = "";
    // сигнал: кусок текста дошёл до клиента — провайдер рвёт соединение
    while (!text.includes("text_delta")) text += dec.decode((await reader.read()).value, { stream: true });
    cut();
    for (let c = await reader.read(); !c.done; c = await reader.read()) text += dec.decode(c.value, { stream: true });
    const last = parse(text).at(-1)!;
    expect(last.type).toBe("error");
    expect(last.error.type).toBe("api_error");
    expect(last.error.message).toMatch(/^upstream stream broke: /);
    expect(w.said[0]).toBe(last.error.message);
  });

  it("провайдер оборвал соединение посреди сжатого потока: обрыв доходит до читателя — тот же error «upstream stream broke»", async () => {
    let cut = () => {};
    const w = await wire((res) => {
      res.writeHead(200, { "content-type": "text/event-stream", "content-encoding": "gzip" });
      const gz = createGzip();
      gz.pipe(res);
      gz.write([created, msgAdded(), textDelta("нача")].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
      gz.flush();
      cut = () => res.destroy();
    });
    const r = await w.call({ stream: true });
    const reader = r.body!.getReader();
    const dec = new TextDecoder();
    let text = "";
    // сигнал: кусок текста распакован и дошёл до клиента — провайдер рвёт соединение
    while (!text.includes("text_delta")) text += dec.decode((await reader.read()).value, { stream: true });
    cut();
    for (let c = await reader.read(); !c.done; c = await reader.read()) text += dec.decode(c.value, { stream: true });
    const last = parse(text).at(-1)!;
    expect(last.type).toBe("error");
    expect(last.error.message).toMatch(/^upstream stream broke: /);
    expect(w.said[0]).toBe(last.error.message);
  });
});

describe("mapUpstreamError: таблица отказов провайдера", () => {
  const long = "x".repeat(2500);
  it.each([
    [400, JSON.stringify({ error: { message: "bad field" } }), 400, "invalid_request_error", "Muse rejected the request: bad field"],
    [422, JSON.stringify({ detail: "unprocessable" }), 400, "invalid_request_error", "Muse rejected the request: unprocessable"],
    [401, JSON.stringify({ title: "no such key" }), 401, "authentication_error", "Muse API key rejected (no such key)"],
    [403, "forbidden", 403, "permission_error", "forbidden"],
    [404, JSON.stringify({ error: { message: "no model" } }), 404, "not_found_error", "no model"],
    [413, "too big", 413, "request_too_large", "too big"],
    [429, JSON.stringify({ error: { message: "slow down" } }), 429, "rate_limit_error", "slow down"],
    [503, "busy", 529, "overloaded_error", "busy"],
    [529, "busy", 529, "overloaded_error", "busy"],
    [502, "bad gateway", 502, "api_error", "bad gateway"],
    [418, "teapot", 500, "api_error", "teapot"],
    [500, "", 500, "api_error", "HTTP 500"],
    [500, long, 500, "api_error", long.slice(0, 2000)],
  ])("%i %s → %i %s", async (status, body, outStatus, type, message) => {
    const w = await wire(refusal(status, body));
    const r = await w.call();
    expect(r.status).toBe(outStatus);
    expect(await r.json()).toEqual({ type: "error", error: { type, message } });
    expect(w.said).toEqual([message]);
    expect(w.hits).toHaveLength(1);
  });

  it("400 со словами об окне → «prompt is too long» с оценкой токенов и окном модели; окно не названо — окно каталога Meta", async () => {
    const full = refusal(400, JSON.stringify({ error: { message: "context length exceeded" } }));
    const known = await (await wire(full)).call();
    expect(known.status).toBe(400);
    const e = ((await known.json()) as Json).error;
    expect(e.type).toBe("invalid_request_error");
    expect(e.message).toMatch(/^prompt is too long: [1-9]\d* tokens > 200000 maximum \(Muse: context length exceeded\)$/);
    const unknown = await (await wire(full, { window: undefined })).call();
    expect(((await unknown.json()) as Json).error.message).toMatch(/^prompt is too long: [1-9]\d* tokens > 1007997 maximum \(Muse: context length exceeded\)$/);
  });

  it("отказ потоком отвечает так же конвертом JSON, а не потоком", async () => {
    const r = await (await wire(refusal(401, JSON.stringify({ error: { message: "expired" } })))).call({ stream: true });
    expect(r.status).toBe(401);
    expect(r.headers.get("content-type")).toBe("application/json");
    expect(await r.json()).toEqual({ type: "error", error: { type: "authentication_error", message: "Muse API key rejected (expired)" } });
  });
});

describe("quotaHeaders: квота 429 → заголовки лимита Anthropic", () => {
  const quota = (error: Json, headers: Record<string, string> = {}) => refusal(429, JSON.stringify({ error }), headers);
  const limit = (r: Response) => ({
    status: r.headers.get("anthropic-ratelimit-unified-status"),
    claim: r.headers.get("anthropic-ratelimit-unified-representative-claim"),
    reset: r.headers.get("anthropic-ratelimit-unified-reset"),
    retry: r.headers.get("retry-after"),
  });

  it("rate_limit_exceeded с resets_at: rejected, окно пяти часов, сброс целым числом секунд; retry-after провайдера идёт как есть", async () => {
    const w = await wire(quota({ code: "rate_limit_exceeded", message: "You have hit your usage limit", resets_at: 1796400000.6 }, { "retry-after": "30" }));
    const r = await w.call();
    expect(r.status).toBe(429);
    expect(limit(r)).toEqual({ status: "rejected", claim: "five_hour", reset: "1796400001", retry: "30" });
    expect(await r.json()).toEqual({ type: "error", error: { type: "rate_limit_error", message: "You have hit your usage limit" } });
  });

  it("слова о неделе в отказе — окно семи дней", async () => {
    const r = await (await wire(quota({ code: "rate_limit_exceeded", message: "Weekly limit reached", resets_at: 1796400000 }))).call();
    expect(limit(r)).toEqual({ status: "rejected", claim: "seven_day", reset: "1796400000", retry: null });
  });

  it.each([
    ["нет resets_at", 429, JSON.stringify({ error: { code: "rate_limit_exceeded", message: "slow down" } })],
    ["другой код", 429, JSON.stringify({ error: { code: "too_many_requests", message: "slow down", resets_at: 1796400000 } })],
    ["тело не JSON", 429, "slow down"],
    ["не 429", 503, JSON.stringify({ error: { code: "rate_limit_exceeded", message: "slow down", resets_at: 1796400000 } })],
  ])("заголовков лимита нет: %s", async (_name, status, body) => {
    const r = await (await wire(refusal(status, body))).call();
    expect(limit(r)).toEqual({ status: null, claim: null, reset: null, retry: null });
  });
});

describe("число размышления в счёте ответа", () => {
  const round = (reasoning?: number) => ({ type: "response.completed", response: { status: "completed", output: [], usage: { input_tokens: 10, output_tokens: 20, ...(reasoning === undefined ? {} : { output_tokens_details: { reasoning_tokens: reasoning } }) } } });
  // чьё: закреплено 22 дек. — число размышления — часть выхода; провайдер назвал ноль — ноль, не назвал — числа нет
  it.each([
    ["два раунда по 25 и 0 — сумма 25", [25, 0], { thinking_tokens: 25 }],
    ["назван ноль — ноль", [0], { thinking_tokens: 0 }],
    ["не названо — поля нет", [undefined], undefined],
  ])("%s", (_, rounds, want) => {
    const out = run(translator(), [created, msgAdded(), textDelta("готово"), ...rounds.map(round)]);
    expect((out.findLast((e) => e.type === "message_delta") as Json).usage.output_tokens_details).toEqual(want);
  });
});

describe("поиск через прокси: раунды", () => {
  const SEARCH = { stream: false, tools: [{ type: "web_search_20250305", name: "web_search" }] };
  const searchRound = (n: number) => [created, callAdded(`call_${n}`, "web_search"), argsDelta(`{"query":"q${n}"}`), callDone(`call_${n}`, "web_search", `{"query":"q${n}"}`), completed([callItem(`call_${n}`, "web_search", `{"query":"q${n}"}`)])];
  /** Провайдер Meta: вызов модели просит поиск до раунда until, потом отвечает текстом; поиск отдаёт одну страницу. */
  const meta = (until: number): Provider => (res, hit, n) => {
    if (hit.path === "/muse-code/search") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: [{ url: `https://example.com/${hit.body.query}`, title: hit.body.query, snippet: "найдено" }] }));
    stream(n <= until ? searchRound(n) : textReply("готово"))(res, hit, n);
  };
  const paths = (hits: Hit[], path: string) => hits.filter((h) => h.path === path);

  it("модель попросила поиск дважды: результаты уходят ей следующим раундом, клиент видит одно сообщение с блоками поиска и текстом", async () => {
    const w = await wire(meta(2), { dialect: "meta" });
    const m = (await (await w.call(SEARCH)).json()) as Json;
    expect(m.content.map((b: Json) => b.type)).toEqual(["server_tool_use", "web_search_tool_result", "server_tool_use", "web_search_tool_result", "text"]);
    expect(m.content[0]).toEqual({ type: "server_tool_use", id: "srvtoolu_call_1", name: "web_search", input: { query: "q1" } });
    expect(m.content[1]).toMatchObject({ tool_use_id: "srvtoolu_call_1", content: [{ type: "web_search_result", url: "https://example.com/q1", title: "q1" }] });
    expect(m.stop_reason).toBe("end_turn");
    // расход раундов сложен в одну сумму
    expect(m.usage).toEqual({ input_tokens: 30, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 15, server_tool_use: { web_search_requests: 2 } });
    const rounds = paths(w.hits, "/v1/responses");
    expect(rounds).toHaveLength(3);
    expect(paths(w.hits, "/muse-code/search").map((h) => h.body.query)).toEqual(["q1", "q2"]);
    // следующий раунд повторяет вызов функции и несёт её ответ
    expect(rounds[1]!.body.input.slice(-2)).toEqual([callItem("call_1", "web_search", '{"query":"q1"}'), { type: "function_call_output", call_id: "call_1", output: expect.stringContaining("URL: https://example.com/q1") }]);
    expect(rounds[0]!.headers["user-agent"]).toMatch(/^muse-build\/1\.4\.14 /);
  });

  it("предел 8 раундов поиска: модель просит поиск и на восьмом — отказ словом 400 invalid_request_error, восьмой поиск не исполнен, девятого вызова модели нет", async () => {
    const w = await wire(meta(11), { dialect: "meta" });
    const r = await w.call(SEARCH);
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ type: "error", error: { type: "invalid_request_error", message: "предел 8 раундов поиска" } });
    expect(w.said[0]).toBe("предел 8 раундов поиска");
    expect(paths(w.hits, "/v1/responses")).toHaveLength(8);
    expect(paths(w.hits, "/muse-code/search")).toHaveLength(7);
  });

  it("предел раундов поиска, ответ потоком: семь поисков дошли до клиента, затем событие error с причиной, message_stop нет", async () => {
    const w = await wire(meta(11), { dialect: "meta" });
    const events = parse(await (await w.call({ ...SEARCH, stream: true })).text());
    expect(events.filter((e) => e.content_block?.type === "web_search_tool_result")).toHaveLength(7);
    expect(events.at(-1)).toEqual({ type: "error", error: { type: "invalid_request_error", message: "предел 8 раундов поиска" } });
    expect(types(events)).not.toContain("message_stop");
  });

  it("модель уложилась в предел: семь раундов поиска и текст на восьмом — обычное сообщение", async () => {
    const w = await wire(meta(7), { dialect: "meta" });
    const m = (await (await w.call(SEARCH)).json()) as Json;
    expect(m.stop_reason).toBe("end_turn");
    expect(m.content.at(-1)).toMatchObject({ type: "text", text: "готово" });
    expect(paths(w.hits, "/muse-code/search")).toHaveLength(7);
  });
});
