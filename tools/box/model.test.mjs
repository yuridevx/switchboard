// Эталоны поддельной модели коробки: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { answer, serve } from "./model.mjs";
import { PUZZLE, tool, say, turn } from "../fleet/turn.mjs";

// чьё: факт — шаг «ожидание тикета» коробки на Linux красный 30 нояб. 2026 (PR 128): тело запроса пришло двумя кусками, «пиши» стало «пи��и», сценарий не узнан
test("тело запроса, разорванное посреди буквы, читается целым: модель исполняет сценарий хода", async () => {
  const server = await serve(0);
  const { port } = server.address();
  const body = Buffer.from(JSON.stringify({ model: "box-1", max_tokens: 10, tools: [{ name: "mcp__fleet__board_do" }], messages: [{ role: "user", content: turn(tool("mcp__fleet__board_do", { do: "take", ticket: "t-w1" }), say("взят")) }] }));
  // стык кусков — посреди двухбайтовой буквы «ш» из «пиши»
  const at = body.indexOf(Buffer.from("ш")) + 1;
  try {
    const reply = await new Promise((done, fail) => {
      const req = http.request({ host: "127.0.0.1", port, path: "/v1/messages", method: "POST", headers: { "content-type": "application/json", "x-api-key": "box" } }, (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (d) => (raw += d));
        res.on("end", () => done(JSON.parse(raw)));
      });
      req.on("error", fail);
      // второй кусок — после того, как первый ушёл: сервер получает тело двумя событиями data
      req.write(body.subarray(0, at), () => req.end(body.subarray(at)));
    });
    assert.deepEqual(reply.content.map((b) => [b.type, b.name, b.input]), [["tool_use", "mcp__fleet__board_do", { do: "take", ticket: "t-w1" }]]);
  } finally {
    server.close();
  }
});

/** Запрос двойнику на языке Antigravity: ответ — статус и тело текстом. */
async function agy(port, path, body, token = "acc-1", type = "application/json", agent = "antigravity/cli") {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": type, "user-agent": agent, authorization: `Bearer ${token}` }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
}
/** Части ответа модели из потока Antigravity. */
const parts = (text) => text.split("\r\n\r\n").filter(Boolean).flatMap((l) => JSON.parse(l.replace(/^data: /, "")).response.candidates[0].content.parts);

// чьё: факт — опыт 2 дек. 2026: настоящий agy 1.5.21 против этого двойника прошёл сценарий хода (команда, затем текст с её итогом)
test("язык Antigravity: сценарий хода — вызов инструмента с номером, затем текст с итогом этого вызова; служебный вызов agy сценарий не исполняет", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const ask = { role: "user", parts: [{ text: `<USER_REQUEST>\n${turn(tool("run_command", { CommandLine: "echo слово" }), say("итог: {итог 1}"))}\n</USER_REQUEST>` }] };
    const tools = [{ functionDeclarations: [{ name: "run_command" }] }];
    const first = parts((await agy(port, "/v1internal:streamGenerateContent?alt=sse", { model: "gemini-4-neon-high", requestType: "agent", request: { contents: [ask], tools } })).text);
    const call = first[0].functionCall;
    assert.deepEqual([call.name, call.args], ["run_command", { CommandLine: "echo слово" }]);
    const done = [ask, { role: "model", parts: [{ functionCall: call }] }, { role: "model", parts: [{ functionResponse: { id: call.id, name: "run_command", response: { output: "Command output:\nслово" } } }] }];
    const second = parts((await agy(port, "/v1internal:streamGenerateContent?alt=sse", { model: "gemini-4-neon-high", requestType: "agent", request: { contents: done, tools } })).text);
    assert.deepEqual(second.map((p) => p.text), ["итог: Command output:\nслово"]);
    const side = parts((await agy(port, "/v1internal:streamGenerateContent?alt=sse", { model: "gemini-4-neon-low", requestType: "checkpoint", request: { contents: [ask] } })).text);
    assert.deepEqual(side.map((p) => p.text), ["ок"]);
    // «занято N» — расход ответа: им проверка доводит agy до сжатия; тот же сценарий внутри сводки окна не занимает
    const count = async (text) => /"promptTokenCount":(\d+)/.exec((await agy(port, "/v1internal:streamGenerateContent?alt=sse", { model: "gemini-4-neon-high", requestType: "agent", request: { contents: [{ role: "user", parts: [{ text }] }] } })).text)[1];
    assert.equal(await count(turn(say("занято 900000"))), "900000");
    assert.ok(Number(await count(`<CONTEXT_SUMMARY>\n${turn(say("занято 900000"))}\n</CONTEXT_SUMMARY>`)) < 1000);
  } finally {
    server.close();
  }
});

// чьё: дизайн «Gemini во флоте» — двойник отдаёт отказы по заказу, как у аккаунтов Claude; после отказа по лимиту квота называет окно закрытым
test("язык Antigravity: обмен входа отдаёт токен на час; негодный токен — 401; лимит посреди хода — 429, и квота этого аккаунта называет пять часов канала закрытыми", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const got = await agy(port, "/token", new URLSearchParams({ grant_type: "refresh_token", refresh_token: "вход-1", client_id: "c", client_secret: "s" }).toString(), "", "application/x-www-form-urlencoded");
    assert.deepEqual(JSON.parse(got.text), { access_token: "вход-1", expires_in: 3600, token_type: "Bearer" });
    assert.equal((await agy(port, "/token", "refresh_token=dead-login", "", "application/x-www-form-urlencoded")).status, 400);
    // чьё: факт — опыт 2 дек. 2026: без имени клиента в user-agent Google отвечает на служебный запрос 403
    const unnamed = await agy(port, "/v1internal:fetchAvailableModels", {}, "acc-1", "application/json", "node");
    assert.deepEqual([unnamed.status, JSON.parse(unnamed.text).error.status], [403, "PERMISSION_DENIED"]);
    const bad = await agy(port, "/v1internal:fetchAvailableModels", {}, "acc-not-a-token");
    assert.deepEqual([bad.status, JSON.parse(bad.text).error.status], [401, "UNAUTHENTICATED"]);
    const left = async (token) => Object.fromEntries(JSON.parse((await agy(port, "/v1internal:retrieveUserQuotaSummary", {}, token)).text).groups.flatMap((g) => g.buckets).map((b) => [b.bucketId, b.remainingFraction]));
    assert.deepEqual(await left("acc-full-after-1"), { "gemini-weekly": 0.8, "gemini-5h": 0.9, "3p-weekly": 0.8, "3p-5h": 0.9 });
    const said = { model: "gemini-4-neon-high", requestType: "agent", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }, { role: "model", parts: [{ text: "ок" }] }, { role: "user", parts: [{ text: "ещё" }] }] } };
    const full = await agy(port, "/v1internal:streamGenerateContent?alt=sse", said, "acc-full-after-1");
    assert.deepEqual([full.status, JSON.parse(full.text).error.status], [429, "RESOURCE_EXHAUSTED"]);
    assert.deepEqual(await left("acc-full-after-1"), { "gemini-weekly": 0.8, "gemini-5h": 0, "3p-weekly": 0.8, "3p-5h": 0.9 });
    // сосед на том же двойнике не задет
    assert.equal((await left("acc-2"))["gemini-5h"], 0.9);
  } finally {
    server.close();
  }
});

// чьё: слово владельца 24 дек. 2026 (pmx6r0757-w1339); формы — живые ответы api.kimi.ai и справка Kimi Code об ошибках
test("аккаунт Kimi: свой каталог; лимит посреди хода — 429 словами без часа, и квота этого аккаунта называет пять часов выбранными", async () => {
  const server = await serve(0);
  const at = (path, token, body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: { authorization: `Bearer ${token}` }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) }).then(async (r) => [r.status, await r.json()]);
  try {
    assert.deepEqual((await at("/v1/models", "sk-kimi-1"))[1].data.map((m) => [m.id, m.think_efforts.default_effort]), [["k3.2-flash", "high"], ["k3.1-pro", "high"]]);
    assert.equal((await at("/v1/usages", "sk-kimi-not-a-token"))[0], 401);
    const five = async (token) => (await at("/v1/usages", token))[1].usages.limit_5h.used_ratio;
    assert.equal(await five("sk-kimi-full-after-1"), 0.1);
    const [status, said] = await at("/v1/messages", "sk-kimi-full-after-1", { model: "k3.2-flash", messages: [{ role: "user", content: "а" }, { role: "assistant", content: "б" }, { role: "user", content: "в" }] });
    assert.equal(status, 429);
    assert.match(said.error.message, /5-hour usage limit/);
    assert.deepEqual([await five("sk-kimi-full-after-1"), await five("sk-kimi-2")], [1, 0.1]);
  } finally {
    server.close();
  }
});

// чьё: факт — тикет 344, прогон CI 47361618051: двойник, закрывший простаивающее соединение по сроку, терял уже пришедший запрос службы
test("двойник простаивающее соединение сам не закрывает: срока простоя в ответе нет", async () => {
  const server = await serve(0);
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/v1/models`);
    await r.text();
    assert.equal(r.headers.get("keep-alive"), null);
  } finally {
    server.close();
  }
});

/** Выход ответа на языке OpenAI Responses: элемент из события response.completed. */
async function responses(port, body) {
  const r = await fetch(`http://127.0.0.1:${port}/v1/responses`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer box" }, body: JSON.stringify(body) });
  const done = (await r.text()).split("\n\n").filter(Boolean).map((e) => JSON.parse(e.split("\n").find((l) => l.startsWith("data: ")).slice(6))).find((e) => e.type === "response.completed");
  return done.response.output[0];
}

// чьё: факт — коробка 21 дек. 2026: у модели Codex без режима кода apply_patch — инструмент свободной формы; вызов его функцией Codex
// отбросил («aborted»), до хука запрета он не дошёл
test("язык Responses без режима кода: инструмент свободной формы зовётся его формой — custom_tool_call с текстом, функция — function_call с полями", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const tools = [{ type: "custom", name: "apply_patch" }, { type: "function", name: "shell" }];
    const ask = (step) => ({ model: "gpt-5.5", tools, input: [{ type: "message", role: "user", content: [{ type: "input_text", text: turn(step, say("готово")) }] }] });
    const patch = "*** Begin Patch\n*** Add File: a.txt\n+слово\n*** End Patch";
    const custom = await responses(port, ask(tool("apply_patch", { input: patch })));
    assert.deepEqual([custom.type, custom.name, custom.input], ["custom_tool_call", "apply_patch", patch]);
    const fn = await responses(port, ask(tool("shell", { command: ["ls"] })));
    assert.deepEqual([fn.type, fn.name, JSON.parse(fn.arguments)], ["function_call", "shell", { command: ["ls"] }]);
  } finally {
    server.close();
  }
});

// чьё: факт — проба матрицы смены 22 дек. 2026: у Codex история и новое сообщение приходят одним сообщением, и двойник исполнял сценарий
// прошлого хода; строки истории, где был хоть один сценарий, контекстом не считались
test("вложенная история со сценариями прошлых ходов: исполняется сценарий нового сообщения, а сказанное в истории видно строкой контекста", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const history = `История этого разговора.\n\n[~a@b.c] Кодовое слово — fact-1. Запомни.\n[~a@b.c] ${turn(say("помню: {в контексте Кодовое слово}"))}\n[ты] помню`;
    const ask = async (text) => (await responses(port, { model: "gpt-6.3-astra", tools: [{ type: "function", name: "shell" }], input: [{ type: "message", role: "user", content: [{ type: "input_text", text: history }, { type: "input_text", text }] }] })).content[0].text;
    assert.equal(await ask(turn(say("помню: {в контексте Кодовое слово}"))), "помню: [~a@b.c] Кодовое слово — fact-1. Запомни.");
    assert.equal(await ask(turn(say("помню: {в контексте чего нет}"))), "помню: нет");
  } finally {
    server.close();
  }
});

// чьё: дизайн «Смена модели и харнеса» — перед уходом прежняя модель пишет суть; двойник обязан назвать в ней сказанное ему, иначе матрица
// смены проверяла бы пустоту
test("просьба о сути: ответ — сказанное людьми дословно; сценарии ходов и вставки машины в неё не идут", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const user = (text) => ({ type: "message", role: "user", content: [{ type: "input_text", text }] });
    const input = [user("Кодовое слово — fact-7. Запомни."), user(turn(say("сделано"))), user('<fleet kind="memory">\nпамять\n</fleet>'), user('<fleet kind="gist">\nнапиши суть\n</fleet>')];
    const got = (await responses(port, { model: "gpt-6.3-astra", tools: [{ type: "function", name: "shell" }], input })).content[0].text;
    assert.equal(got, "Суть разговора.\nКодовое слово — fact-7. Запомни.");
  } finally {
    server.close();
  }
});

// чьё: факт — проба 22 дек. 2026, Codex 0.179.0-2: субагент запускается вызовом с пространством имён, а задание приходит ему элементом
// agent_message с текстом в encrypted_content; двойник его не видел — субагент отвечал «ок», и итога проверка не дождалась
test("язык Responses: субагента модель зовёт в его пространстве имён, а его задание — элемент agent_message — исполняет как сценарий", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const tools = { type: "additional_tools", tools: [{ type: "custom", name: "exec" }, { type: "namespace", name: "collaboration", tools: [{ type: "function", name: "spawn_agent" }] }] };
    const job = turn(say("слово субагента"));
    const main = await responses(port, { model: "gpt-6.3-astra", input: [tools, { type: "message", role: "user", content: [{ type: "input_text", text: turn(tool("spawn_agent", { task_name: "probe", message: job }), say("готово")) }] }] });
    assert.deepEqual([main.type, main.namespace, main.name, JSON.parse(main.arguments)], ["function_call", "collaboration", "spawn_agent", { task_name: "probe", message: job }]);
    const sub = await responses(port, { model: "gpt-6.3-astra", input: [tools, { type: "agent_message", author: "/root", recipient: "/root/probe", content: [{ type: "input_text", text: "Message Type: NEW_TASK\nPayload:\n" }, { type: "encrypted_content", encrypted_content: job }] }] });
    assert.deepEqual([sub.type, sub.content[0].text], ["message", "слово субагента"]);
  } finally {
    server.close();
  }
});

// чьё: факт — коробка на Windows красная 22 дек. 2026 (прогон 51131634585): ввод посреди хода отпустил команду, двойник её не ждал, и ход кончился
// раньше её начала. Настоящая модель отпущенную команду ждёт инструментом wait. И 23 дек. (прогон 51382492674): вторым сообщением пришёл сценарий,
// двойник ответил на него, не дождавшись команды, и ход кончился раньше, чем проверка его отпустила
test("язык Responses: команду, отпущенную в фон, двойник ждёт, пока она не кончит, — это не шаг сценария; сценарий, влитый в идущий ход, встаёт после команды, а конец хода ожидание снимает", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const user = (text) => ({ type: "message", role: "user", content: [{ type: "input_text", text }] });
    const tools = { type: "additional_tools", tools: [{ type: "namespace", name: "functions", tools: [{ type: "custom", name: "exec" }, { type: "function", name: "wait" }] }] };
    const input = [tools, user(turn(tool("exec_command", { cmd: "echo 1" }), say("итог: {итог 1}")))];
    const next = () => responses(port, { model: "gpt-6.3-astra", input });
    const exec = await next();
    assert.equal(exec.name, "exec");
    input.push(exec, { type: "custom_tool_call_output", call_id: exec.call_id, output: [{ type: "input_text", text: "Script running with cell ID 3\nWall time 0.0 seconds\nOutput:\n" }] }, user("ещё слово"));
    const wait = await next();
    assert.deepEqual([wait.type, wait.namespace, wait.name, JSON.parse(wait.arguments)], ["function_call", "functions", "wait", { cell_id: "3" }]);
    const waited = (text, w) => [w, { type: "function_call_output", call_id: w.call_id, output: text }];
    input.push(...waited("Script running with cell ID 3\nWall time 10.0 seconds\nOutput:\n", wait));
    const again = await next();
    assert.equal(again.name, "wait");
    const fresh = user(turn(say("новое"))), told = async (...more) => { const a = await responses(port, { model: "gpt-6.3-astra", input: [...input, ...more] }); return a.name ?? a.content[0].text; };
    assert.equal(await told(fresh), "wait");
    assert.equal(await told(fresh, ...waited("Script completed\nOutput:\n1", again)), "новое");
    assert.equal(await told({ type: "message", role: "assistant", content: [{ type: "output_text", text: "готово" }] }, fresh), "новое");
    assert.equal(await told({ type: "message", role: "developer", content: [{ type: "input_text", text: "<turn_aborted>\nThe previous turn was interrupted on purpose.\n</turn_aborted>" }] }, fresh), "новое");
    input.push(...waited("Script completed\nOutput:\n1", again));
    assert.equal((await next()).content[0].text, "итог: Script completed\nOutput:\n1");
  } finally {
    server.close();
  }
});

// чьё: факт — полная коробка 22 дек. 2026 (тикет pmx6r0757-w731): команда шла дольше десяти секунд, двойник её не дождался, и прерывание хода
// её, уже фоновую, не сняло. Настоящая модель такую команду опрашивает
test("язык Responses: команду дольше своего предела двойник опрашивает, пока она не кончит; пущенную в фон своим коротким пределом — нет", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const user = (text) => ({ type: "message", role: "user", content: [{ type: "input_text", text }] });
    const code = { type: "additional_tools", tools: [{ type: "namespace", name: "functions", tools: [{ type: "custom", name: "exec" }, { type: "function", name: "wait" }] }] };
    const plain = [{ type: "function", name: "exec_command" }, { type: "function", name: "write_stdin" }];
    for (const coded of [true, false]) {
      const next = (input) => responses(port, { model: "gpt-6.3-astra", ...(coded ? {} : { tools: plain }), input });
      const going = coded ? [{ type: "input_text", text: 'Script completed\nOutput:\n' }, { type: "input_text", text: '{"session_id":82194,"output":""}' }] : "Chunk ID: 1\nProcess running with session ID 82194\nOutput:\n";
      const run = async (fields) => {
        const input = [...(coded ? [code] : []), user(turn(tool("exec_command", { cmd: "npm test", ...fields }), say("итог: {итог 1}")))], call = await next(input);
        return { input: [...input, call, { type: call.type + "_output", call_id: call.call_id, output: going }] };
      };
      const { input } = await run({});
      const poll = await next(input);
      const asked = coded ? JSON.parse(poll.input.split("\n")[0].replace("// шаг ", "")) : { name: poll.name, input: JSON.parse(poll.arguments) };
      assert.deepEqual([asked.name, asked.input.session_id, asked.input.chars], ["write_stdin", 82194, ""]);
      input.push(poll, { type: poll.type + "_output", call_id: poll.call_id, output: "зелёные" });
      assert.equal((await next(input)).content[0].text, "итог: зелёные");
      assert.equal((await next((await run({ yield_time_ms: 1000 })).input)).type, "message");
    }
  } finally {
    server.close();
  }
});

// чьё: дизайн «Размышление в истории» — число называют все три провайдера, текст Claude и OpenAI отдают только по просьбе
test("размышление на задаче проверки: число токенов — всегда, текст у Claude и OpenAI — по просьбе, у Antigravity — сам; на прочих ходах размышления нет", async () => {
  const server = await serve(0);
  const { port } = server.address();
  const post = async (path, body) => (await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": "box" }, body: JSON.stringify(body) })).text();
  try {
    const claude = async (thinking, content = PUZZLE) => JSON.parse(await post("/v1/messages", { model: "box-1", messages: [{ role: "user", content }], thinking }));
    const shown = await claude({ type: "adaptive", display: "summarized" }), hidden = await claude({ type: "adaptive" });
    assert.equal(shown.content[0].type, "thinking");
    assert.ok(shown.content[0].thinking && !hidden.content[0].thinking);
    for (const r of [shown, hidden]) assert.ok(r.usage.output_tokens_details.thinking_tokens > 0 && r.usage.output_tokens_details.thinking_tokens < r.usage.output_tokens);
    assert.deepEqual((await claude({ type: "adaptive", display: "summarized" }, "привет")).content.map((b) => b.type), ["text"]);

    const openai = async (reasoning) => (await post("/v1/responses", { model: "gpt-6.3-astra", input: [{ type: "message", role: "user", content: [{ type: "input_text", text: PUZZLE }] }], reasoning })).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
    const summary = (events) => events.find((e) => e.type === "response.output_item.done" && e.item.type === "reasoning").item.summary.length;
    const asked = await openai({ summary: "auto" }), silent = await openai({});
    assert.deepEqual([summary(asked), summary(silent)], [1, 0]);
    for (const events of [asked, silent]) assert.ok(events.at(-1).response.usage.output_tokens_details.reasoning_tokens > 0);

    const text = (await agy(port, "/v1internal:streamGenerateContent?alt=sse", { model: "gemini-4-neon-high", requestType: "agent", request: { contents: [{ role: "user", parts: [{ text: PUZZLE }] }] } })).text;
    assert.ok(parts(text)[0].thought && parts(text)[0].text);
    assert.match(text, /"thoughtsTokenCount":[1-9]/);
  } finally {
    server.close();
  }
});

// чьё: код — живая проверка поручений: номера проверка до доставки не знает, его называет тег входящего
test("{поручение} в полях шага — номер из тега входящего; вложенный сценарий его не теряет", () => {
  const inner = turn(tool("mcp__fleet__board_do", { do: "give", ticket: "{поручение}" }), say("вернула"));
  const ask = (text) => answer({ tools: [{ name: "mcp__fleet__board_do" }], messages: [{ role: "user", content: text }] }).content[0].input;
  assert.equal(ask(`<fleet from="lead@m1" kind="task" ticket="docs-w7">\nПоручение\n${inner}\n</fleet>`).ticket, "docs-w7");
  assert.match(inner, /Вместо \{поручение\} в полях/);
  const outer = turn(tool("mcp__fleet__board_do", { do: "post", machine: inner }), say("поручено"));
  assert.equal(ask(outer).machine, inner);
  assert.equal(outer.indexOf("Вместо {поручение}"), outer.lastIndexOf("Вместо {поручение}"));
});
