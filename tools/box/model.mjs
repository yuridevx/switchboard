// Поддельная модель коробки: сервер с API сообщений Anthropic. Не понимает просьб — исполняет сценарий хода (tools/fleet/turn.mjs):
// на каждый запрос — один шаг сценария: вызов инструмента с названными полями или ответ текстом. Сценария нет — отвечает «ок».
// Состояния нет: сценарий — в последнем сообщении человека с ним, сделанные шаги — ответы модели после него в том же разговоре.
// Два языка провайдеров: Anthropic (/v1/messages) и OpenAI Responses (/v1/responses). Сценарий хода один:
// запрос чужого языка приводится к виду Anthropic, ответ — обратно, как его ждёт перевод Host.
// Третий язык — Antigravity: API Cloud Code, которым ходит agy (/v1internal:‹запрос›) — вызов модели потоком, каталог, квота и обмен входа (/token).
// Тот же сервер играет Claude по аккаунту: запрос с токеном в Authorization без x-api-key — так его шлёт Host. Тогда каталог — модели Claude,
// у ответа — заголовки недельного лимита и срок кэша, а отказ заказывает сам токен аккаунта (см. refusal).
import http from "node:http";
import { filled, headAt, outside, parse, PUZZLE, TURN_END } from "../fleet/turn.mjs";
import { listen } from "./double.mjs";

/** Каталог ключа коробки: две модели с окном — проверкам смены модели и кольца контекста. */
export const MODELS = [{ id: "box-1", display_name: "Box 1", max_input_tokens: 200_000 }, { id: "box-2", display_name: "Box 2", max_input_tokens: 200_000 }];
/** Маленькая модель: окно между размером сжатого разговора проверки (замер 16 дек.: около 4 тыс. токенов по счёту Claude Code) и
 *  разговором с длинным выводом команды (больше 15 тыс.): смена на неё идёт через сжатие, и сжатый разговор в окно влезает. */
export const SMALL = { id: "box-small", display_name: "Box Small", max_input_tokens: 8000 };
/** Уровни усилия модели Claude, как их отдаёт каталог Anthropic (capabilities.effort): supported и каждый уровень со своим supported. */
const effort = (...on) => ({ effort: { supported: on.length > 0, ...Object.fromEntries(["low", "medium", "high", "xhigh", "max"].map((k) => [k, { supported: on.includes(k) }])) } });
/** Каталог Claude: по модели на семейство, с окном и уровнями усилия; у Haiku уровней нет, как у настоящей Haiku 4.5. */
export const CLAUDE_MODELS = [
  { id: "claude-haiku-5-5", display_name: "Claude Haiku 5.5", max_input_tokens: 200_000, capabilities: effort() },
  { id: "claude-sonnet-5-5", display_name: "Claude Sonnet 5.5", max_input_tokens: 500_000, capabilities: effort("low", "medium", "high", "max") },
  { id: "claude-opus-5-5", display_name: "Claude Opus 5.5", max_input_tokens: 1_000_000, capabilities: effort("low", "medium", "high", "xhigh", "max") },
];
/** Каталог Kimi — его строками: окно и уровни усилия зовутся по-своему. */
const KIMI_MODELS = [["k3.2-flash", "K3.2 Flash", 1_048_576], ["k3.1-pro", "K3.1 Pro", 262_144]]
  .map(([id, display_name, context_length]) => ({ id, display_name, context_length, think_efforts: { support: true, valid_efforts: ["low", "high", "max"], default_effort: "high" } }));
/** Аккаунт Kimi узнаётся по началу ключа. */
const isKimi = (token) => token?.startsWith("sk-kimi-");
const SEARCH = "ToolSearch";
/** Ответ «обрыв …»: первый вызов кончается обрывом соединения на середине текста, повтор программы отвечает целиком. Половина стоит секунду:
 *  Codex копит куски, и обрыв вплотную за ними унёс бы их — человек не увидел бы ничего. torn — ответы, уже оборванные раз. */
const torn = new Set();
const tears = (text) => text.startsWith("обрыв ") && !torn.has(text) && !!torn.add(text);
/** Ответ «<первое> ‖ <второе>» у Codex — два сообщения: первое готово, обрыв — на втором. В повторном запросе Codex несёт первое сам. */
const PAIR = " ‖ ";
const half = (text) => text.slice(0, Math.ceil(text.length / 2));
const U = "anthropic-ratelimit-unified";
const HOUR = 3_600_000;

/** Токен аккаунта Claude из запроса; запрос по ключу провайдера (с x-api-key) — не аккаунт. */
const accountOf = (req) => (req.headers["x-api-key"] ? null : /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? null);
/** Заголовки окна недели, как их шлёт Claude: сколько потрачено и когда сброс. */
const week = (used, rejected) => ({
  [`${U}-status`]: rejected ? "rejected" : "allowed", [`${U}-7d-utilization`]: String(used), [`${U}-7d-reset`]: String(Math.floor((Date.now() + 100 * HOUR) / 1000)),
  ...(rejected ? { [`${U}-representative-claim`]: "seven_day", [`${U}-7d-status`]: "rejected", [`${U}-reset`]: String(Math.floor((Date.now() + 100 * HOUR) / 1000)) } : {}),
});
/** Отказ Claude аккаунту вместо ответа модели. Заказ — в самом токене аккаунта, состояния у двойника нет:
 *    …not-a-token    — 401: токен не принят;
 *    …full-after-N   — 429 «лимит недели» (у Kimi — пяти часов), когда в разговоре уже есть N ответов модели: лимит кончился посреди хода.
 *  И без заказа, как сам Claude: документ PDF без таблицы ссылок (startxref) — 400 со словами. */
function refusal(token, body) {
  if (token.includes("not-a-token")) return { status: 401, headers: {}, type: "authentication_error", message: "OAuth token is not valid" };
  if (documents(body?.messages ?? []).some((d) => d.source?.media_type === "application/pdf" && !Buffer.from(String(d.source.data ?? ""), "base64").includes("startxref"))) return { status: 400, headers: {}, type: "invalid_request_error", message: "Could not process PDF: the document is not a valid PDF file" };
  const after = /full-after-(\d+)/.exec(token), full = after && (body?.messages ?? []).filter((m) => m.role === "assistant").length >= Number(after[1]);
  // Kimi окно называет словами, а час сброса — только ответом о квоте
  if (full && isKimi(token)) return exhausted.set(token, "limit_5h"), { status: 429, headers: {}, type: "rate_limit_error", message: "You've reached your 5-hour usage limit. Your quota will reset when the current 5-hour window ends." };
  if (full) return { status: 429, headers: week(1, true), type: "rate_limit_error", message: "This request would exceed your account's rate limit" };
  return null;
}
/** Блоки-документы запроса: в сообщениях и в итогах инструментов. */
const documents = (v) => (Array.isArray(v) ? v.flatMap(documents) : v && typeof v === "object" ? (v.type === "document" ? [v] : documents(v.content)) : []);
/** Просит ли запрос часовой кэш: Claude называет срок записи кэша по просьбе. */
const hourCache = (body) => JSON.stringify([body.system ?? "", body.tools ?? "", body.messages ?? ""]).includes('"ttl":"1h"');

const blocks = (m) => (Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content ?? "") }]);
const textOf = (m) => blocks(m).filter((b) => b.type === "text").map((b) => b.text).join("\n");
const uses = (m) => (m.role === "assistant" ? blocks(m).filter((b) => b.type === "tool_use") : []);
/** Текст итога инструмента по номеру его вызова. */
function resultOf(msgs, id) {
  for (const m of msgs) for (const b of m.role === "user" ? blocks(m) : []) {
    if (b.type === "tool_result" && b.tool_use_id === id) return (typeof b.content === "string" ? b.content : (b.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n")).trim();
  }
  return "";
}

/** Строки контекста запроса вне сценариев: системный промпт и блоки сообщений — так модель «видит» добавки машины и вложенную историю. */
const context = (body) => [
  ...(Array.isArray(body.system) ? body.system.map((b) => b.text ?? "") : [String(body.system ?? "")]),
  ...(body.messages ?? []).flatMap((m) => blocks(m).filter((b) => b.type === "text").map((b) => b.text)),
].filter(Boolean).flatMap(outside);

/** Просьба записать суть разговора перед сменой модели: её тег ставит Host (protocol/src/transcript.ts, GIST). */
const GIST = '<fleet kind="gist">';
/** Суть глазами двойника: сказанное ему вне сценариев и вставок машины — начало каждого сообщения дословно; полученный им самим вид прошлого —
 *  тоже его прошлое. */
const gist = (msgs) => ["Суть разговора.", ...msgs.filter((m) => m.role === "user").flatMap((m) => blocks(m).flatMap((b) => (b.type === "text" && !/<(fleet|system-reminder)\b/.test(b.text ?? "") ? outside(b.text ?? "").filter((l) => l.trim()).slice(0, 60) : [])))].map((l) => l.slice(0, 300)).join("\n");

/** Размышление двойника: просят ответить на задачу PUZZLE — модель размышляет. Число токенов называют все три языка, текст — каждый по-своему. */
const THOUGHT = { text: "Перебираю наборы из четырёх разных цифр с суммой 17.", tokens: 7 };
const thinks = (body) => { const last = (body.messages ?? []).findLast((m) => m.role === "user"); return !!last && textOf(last).includes(PUZZLE); };

/** Ответ модели на запрос: блоки и причина остановки. */
export function answer(body) {
  const msgs = body.messages ?? [];
  const asked = msgs.at(-1);
  if (asked?.role === "user" && textOf(asked).includes(GIST)) return { content: [{ type: "text", text: gist(msgs.slice(0, -1)) }], stop: "end_turn" };
  let at = msgs.length - 1;
  while (at >= 0 && !(msgs[at].role === "user" && parse(textOf(msgs[at])))) at--;
  const text = (t) => ({ content: [{ type: "text", text: t }], stop: "end_turn" });
  if (at < 0) return text("ок");
  const steps = parse(textOf(msgs[at]));
  const before = msgs.slice(0, at), after = msgs.slice(at + 1);
  // сделанный шаг — ответ модели после сценария; подгрузка описания инструмента шагом не считается
  const made = after.filter((m) => m.role === "assistant" && !uses(m).some((u) => u.name === SEARCH));
  const step = steps[made.length];
  if (!step) return text("ок");
  const call = (name, input) => ({ content: [{ type: "tool_use", id: `toolu_box_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, input }], stop: "tool_use" });
  if ("tool" in step) {
    const names = (body.tools ?? []).map((t) => t.name);
    // запрос без инструментов — побочный вопрос claude (заголовок, подсказка): сценарий не для него
    if (!names.length) return text("ок");
    const searched = after.some((m) => uses(m).some((u) => u.name === SEARCH && String(u.input?.query).includes(step.tool)));
    if (!names.includes(step.tool) && names.includes(SEARCH) && !searched) return call(SEARCH, { query: `select:${step.tool}`, max_results: 1 });
    // номер поручения — в теге входящего, которым пришёл этот сценарий
    const errand = /<fleet[^>]* ticket="([^"]+)"/.exec(textOf(msgs[at]))?.[1];
    const own = call(step.tool, errand ? filled(step.fields, errand) : step.fields);
    // последний шаг хода: слова и оба вызова — одним ответом
    return "last" in step ? { ...own, content: [{ type: "text", text: step.last }, ...own.content, ...call(TURN_END, {}).content] } : own;
  }
  const toolUses = made.flatMap(uses);
  const said = step.say
    .replace(/\{итог (\d+)\}/g, (_, n) => { const k = steps.slice(0, Number(n)).filter((s) => "tool" in s).length - 1; return toolUses[k] ? resultOf(after, toolUses[k].id) : ""; })
    .replace(/\{прошлый итог\}/g, () => { const last = before.flatMap(uses).at(-1); return (last && resultOf(before, last.id)) || "нет"; })
    .replace(/\{в контексте ([^}]+)\}/g, (_, x) => context(body).find((l) => l.includes(x))?.trim().slice(0, 300) ?? "нет");
  return text(said);
}

function reply(res, body, account) {
  const a = answer(body);
  // расход — по размеру запроса: кольцу контекста страницы нужен процент окна
  const size = Math.ceil(JSON.stringify(body.messages ?? []).length / 4);
  // размышление Claude: блок с подписью есть всегда, когда оно включено; пересказ в нём — только по просьбе (thinking.display)
  const thought = thinks(body) && body.thinking && body.thinking.type !== "disabled" ? { type: "thinking", thinking: body.thinking.display === "summarized" ? THOUGHT.text : "", signature: "box" } : null;
  if (thought) a.content = [thought, ...a.content];
  const usage = { input_tokens: size, output_tokens: 5 + (thought ? THOUGHT.tokens : 0), cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens_details: { thinking_tokens: thought ? THOUGHT.tokens : 0 } };
  // аккаунту Claude называет, на какой срок записал кэш: час — если час просили
  if (account) Object.assign(usage, { cache_creation_input_tokens: size, cache_creation: hourCache(body) ? { ephemeral_1h_input_tokens: size, ephemeral_5m_input_tokens: 0 } : { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: size } });
  const message = { id: "msg_box_" + Date.now().toString(36), type: "message", role: "assistant", model: body.model, content: a.content, stop_reason: a.stop, stop_sequence: null, usage };
  const head = { "request-id": "req_box_" + Date.now().toString(36), ...(account ? week(0.2) : {}) };
  if (!body.stream) return void res.writeHead(200, { ...head, "content-type": "application/json" }).end(JSON.stringify(message));
  res.writeHead(200, { ...head, "content-type": "text/event-stream", "cache-control": "no-cache" });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  // выход и размышление называет только итог вызова: в начале ответа выход — единица, размышление — ноль
  ev("message_start", { message: { ...message, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1, output_tokens_details: { thinking_tokens: 0 } } } });
  if (a.content[0].type === "text" && tears(a.content[0].text)) {
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    return void res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: half(a.content[0].text) } })}\n\n`, () => setTimeout(() => res.destroy(), 1000));
  }
  a.content.forEach((b, index) => {
    if (b.type === "thinking") {
      ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
      if (b.thinking) ev("content_block_delta", { index, delta: { type: "thinking_delta", thinking: b.thinking } });
      ev("content_block_delta", { index, delta: { type: "signature_delta", signature: b.signature } });
    } else if (b.type === "text") {
      ev("content_block_start", { index, content_block: { type: "text", text: "" } });
      ev("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
    } else {
      ev("content_block_start", { index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
    }
    ev("content_block_stop", { index });
  });
  ev("message_delta", { delta: { stop_reason: a.stop, stop_sequence: null }, usage: { output_tokens: usage.output_tokens, output_tokens_details: usage.output_tokens_details } });
  ev("message_stop", {});
  res.end();
}

const said = (c) => (typeof c === "string" ? c : (c ?? []).map((p) => p.text ?? "").join("\n"));
/** Чего модель ещё ждёт по итогу вызова — инструмент и его поля: Codex отпускает вызов раньше его конца. Ячейку exec — по времени и вводом
 *  посреди хода, даже если команда ещё не началась; саму команду — за её предел, 10 с, когда свой не назван. Не ждать — ход кончится или
 *  прервётся, а команда останется идти в фоне (пробы 22 дек. 2026, 0.179.0-2). Настоящая модель ждёт — двойник тоже. */
function waitOf(it, asked) {
  const text = said(it.output), cell = /^Script running with cell ID (\S+)/.exec(text)?.[1];
  if (cell) return { name: "wait", input: { cell_id: cell } };
  const id = /Process running with session ID (\d+)|"session_id":(\d+)/.exec(text), session = id?.[1] ?? id?.[2];
  // свой предел короче обычного — команду пустили в фон нарочно
  return session && !(asked?.yield_time_ms < 10_000) ? { name: "write_stdin", input: { session_id: Number(session), chars: "", yield_time_ms: 300_000 } } : undefined;
}
/** Имя и поля вызова инструмента; вызов exec, который написал двойник, — шаг его сценария. */
const callOf = (it) => (it.type === "custom_tool_call" ? stepOf(it) : it.type === "function_call" ? { name: it.name, input: JSON.parse(it.arguments || "{}") } : undefined);
/** Ожидание — часть вызова, которого ждут, а не шаг сценария: его итог встаёт итогом того вызова. wait — чего ждать дальше. */
function settled(input) {
  const asked = new Map(), heads = new Map(), waits = new Map();
  return input.flatMap((it) => {
    const call = callOf(it);
    if (call?.name === "wait" || call?.name === "write_stdin") return waits.set(it.call_id, heads.get(String(call.input.cell_id ?? call.input.session_id))), [];
    if (call) return asked.set(it.call_id, call.input), [it];
    if (it.type !== "custom_tool_call_output" && it.type !== "function_call_output") return [it];
    const head = waits.get(it.call_id), own = head ?? { ...it };
    own.output = it.output;
    own.wait = waitOf(own, asked.get(own.call_id));
    if (own.wait) heads.set(String(own.wait.input.cell_id ?? own.wait.input.session_id), own);
    return head ? [] : [own];
  });
}
/** Ход кончен: ответом модели либо прерван — Codex ставит об этом сообщение с пометкой. */
const over = (it) => it.type === "message" && (it.role === "assistant" || said(it.content).includes("<turn_aborted>"));
/** Чего ход ещё ждёт. Ожидание снимает конец хода, а не новый сценарий: влитый в идущий ход, он встаёт после команды. */
function pending(input) {
  const at = input.findLastIndex((it) => /_output$/.test(it.type));
  return at < 0 || input.slice(at).some(over) ? undefined : input[at].wait;
}

/** Запрос OpenAI Responses → вид Anthropic: сообщения, вызовы инструментов и их итоги — по одному на элемент input. */
function fromResponses(body) {
  const messages = settled(body.input ?? []).flatMap((it) =>
    // части сообщения — отдельными блоками: вложение, которое Codex несёт в одном сообщении со словами человека, — свой блок контекста
    it.type === "message" && (it.role === "user" || it.role === "assistant") ? [{ role: it.role, content: typeof it.content === "string" ? [{ type: "text", text: it.content }] : (it.content ?? []).map((p) => ({ type: "text", text: p.text ?? "" })) }]
    // задание субагенту и слова агентов друг другу: Codex несёт их своим элементом, сам текст — в поле encrypted_content (проба 22 дек. 2026, 0.179.0-2)
    : it.type === "agent_message" ? [{ role: "user", content: (it.content ?? []).map((p) => ({ type: "text", text: p.text ?? p.encrypted_content ?? "" })) }]
    : it.type === "function_call" ? [{ role: "assistant", content: [{ type: "tool_use", id: it.call_id, name: it.name, input: JSON.parse(it.arguments || "{}") }] }]
    : it.type === "function_call_output" ? [{ role: "user", content: [{ type: "tool_result", tool_use_id: it.call_id, content: said(it.output) }] }]
    // вызов exec режима кода Codex: шаг сценария — в его первой строке
    : it.type === "custom_tool_call" ? [{ role: "assistant", content: [{ type: "tool_use", id: it.call_id, ...stepOf(it) }] }]
    : it.type === "custom_tool_call_output" ? [{ role: "user", content: [{ type: "tool_result", tool_use_id: it.call_id, content: said(it.output) }] }]
    : []);
  // слова машины модели — поле instructions и сообщения роли developer (так добавку к промпту несёт Codex)
  const system = [body.instructions ?? "", ...(body.input ?? []).filter((it) => it.type === "message" && (it.role === "developer" || it.role === "system")).map((it) => said(it.content))].filter(Boolean).join("\n");
  return { model: body.model, ...(system ? { system } : {}), messages, tools: coded(body) ? [{ name: "exec" }] : (body.tools ?? []).filter((t) => t.type === "function" || t.type === "custom").map((t) => ({ name: t.name })) };
}

/** Режим кода Codex: у моделей с ним (gpt-6.3-astra) инструменты приходят не полем tools, а элементом additional_tools, и модель зовёт
 *  один инструмент свободной формы exec — JavaScript, где вложенные инструменты лежат на объекте tools. Шаг сценария двойник несёт первой
 *  строкой-пометкой сценария и исполняет вызовом вложенного инструмента; вход заплатки — текст, остальных — поля. */
const coded = (body) => (body.input ?? []).some((it) => it.type === "additional_tools");
/** Пространство имён, в котором объявлен инструмент name (запуск субагента): его зовут прямо, а не через exec, и в режиме кода. */
const spaceOf = (body, name) => [...(body.tools ?? []), ...(body.input ?? []).flatMap((it) => (it.type === "additional_tools" ? (it.tools ?? []) : []))].find((t) => t.type === "namespace" && t.tools?.some((x) => x.name === name))?.name;
/** Инструмент name объявлен свободной формы (type custom). */
const custom = (body, name) => (body.tools ?? []).some((t) => t.type === "custom" && t.name === name);
const STEP_MARK = "// шаг ";
const script = (b) => `${STEP_MARK}${JSON.stringify({ name: b.name, input: b.input })}\nconst r = await tools.${b.name}(${JSON.stringify(b.name === "apply_patch" ? String(b.input.input ?? "") : b.input)});\ntext(typeof r === "string" ? r : JSON.stringify(r));`;
/** Шаг сценария из вызова exec, который двойник сам и написал; чужой код — вызов exec как есть. */
function stepOf(it) {
  const first = String(it.input ?? "").split("\n")[0];
  if (it.name !== "exec" || !first.startsWith(STEP_MARK)) return { name: it.name, input: { input: it.input } };
  return JSON.parse(first.slice(STEP_MARK.length));
}
/** Ответ потоком OpenAI Responses: один элемент — сообщение или вызов инструмента. */
function replyResponses(res, body) {
  // повтор оборванного вызова: готовое сообщение ответа стоит в конце ввода — отвечает двойник на то же, что и до обрыва
  const again = body.input?.at(-1)?.role === "assistant";
  const asked = fromResponses(again ? { ...body, input: body.input.slice(0, -1) } : body), thought = thinks(asked);
  const wait = pending(settled(body.input ?? []));
  let b = wait ? { type: "tool_use", id: `toolu_box_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...wait } : answer(asked).content[0];
  const [first, second] = b.type === "text" ? b.text.split(PAIR) : [];
  if (again && second !== undefined) b = { ...b, text: second };
  const id = "resp_box_" + Date.now().toString(36);
  const size = Math.ceil(JSON.stringify(body.input ?? []).length / 4);
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "x-request-id": "req_box_" + Date.now().toString(36) });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev("response.created", { response: { id, model: body.model, status: "in_progress" } });
  // сжатие разговора Codex просит вызовом с элементом compaction_trigger и ждёт ровно один элемент compaction — сводку, которую хранит
  // вместо прежних ходов (проба 15 дек. 2026, Codex 0.177.4)
  if ((body.input ?? []).some((it) => it.type === "compaction_trigger")) {
    const item = { type: "compaction", encrypted_content: "box-compaction" };
    ev("response.output_item.done", { output_index: 0, item });
    ev("response.completed", { response: { id, model: body.model, status: "completed", output: [item], usage: { input_tokens: size, output_tokens: 5, total_tokens: size + 5 } } });
    res.end();
    return { type: "text", text: "сжатие" };
  }
  const item = b.type === "text" ? { type: "message", role: "assistant", content: [{ type: "output_text", text: b.text }] }
    : spaceOf(body, b.name) ? { type: "function_call", call_id: b.id, name: b.name, namespace: spaceOf(body, b.name), arguments: JSON.stringify(b.input) }
    : coded(body) ? { type: "custom_tool_call", call_id: b.id, name: "exec", input: script(b) }
    // инструмент свободной формы (apply_patch у моделей без режима кода) зовут его же формой: вход — текст, не поля
    : custom(body, b.name) ? { type: "custom_tool_call", call_id: b.id, name: b.name, input: String(b.input?.input ?? "") }
    : { type: "function_call", call_id: b.id, name: b.name, arguments: JSON.stringify(b.input) };
  // размышление OpenAI: число токенов — в расходе, сводка — своим элементом и только по просьбе (reasoning.summary); само размышление зашифровано
  if (thought) {
    const summary = body.reasoning?.summary ? [{ type: "summary_text", text: THOUGHT.text }] : [], head = { type: "reasoning", id: "rs_box_" + Date.now().toString(36) };
    ev("response.output_item.added", { output_index: 0, item: { ...head, summary: [] } });
    for (const part of summary) ev("response.reasoning_summary_text.delta", { item_id: head.id, output_index: 0, summary_index: 0, delta: part.text });
    ev("response.output_item.done", { output_index: 0, item: { ...head, summary, encrypted_content: "box-reasoning" } });
  }
  const out = 5 + (thought ? THOUGHT.tokens : 0);
  ev("response.output_item.added", { output_index: 0, item: b.type === "text" ? { ...item, content: [] } : item.type === "function_call" ? { ...item, arguments: "" } : item });
  if (second !== undefined && !again) {
    ev("response.output_text.delta", { output_index: 0, delta: first });
    ev("response.output_item.done", { output_index: 0, item: { ...item, content: [{ type: "output_text", text: first }] } });
    ev("response.output_item.added", { output_index: 1, item: { ...item, content: [] } });
    ev("response.output_text.delta", { output_index: 1, delta: half(second) });
    return setTimeout(() => res.destroy(), 1000), b;
  }
  if (b.type === "text" && tears(b.text)) return res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", output_index: 0, delta: half(b.text) })}\n\n`, () => setTimeout(() => res.destroy(), 1000)), b;
  if (b.type === "text") ev("response.output_text.delta", { output_index: 0, delta: b.text });
  else if (item.type === "function_call") ev("response.function_call_arguments.delta", { output_index: 0, delta: item.arguments });
  ev("response.output_item.done", { output_index: 0, item });
  ev("response.completed", { response: { id, model: body.model, status: "completed", output: [item], usage: { input_tokens: size, output_tokens: out, output_tokens_details: { reasoning_tokens: out - 5 }, total_tokens: size + out } } });
  res.end();
  return b;
}

/* ===== Antigravity ===== */

/** Модель каталога Antigravity. Поле model — имя из перечисления самого agy: с выдуманным он каталог показывает, а ход не начинает
 *  («plan model not specified» — опыт 2 дек., agy 1.5.21). */
const agyModel = (displayName, model, google = true) => ({
  displayName, model, supportsImages: true, supportsThinking: true, recommended: true, maxTokens: 1_048_576, maxOutputTokens: 65_535, thinkingLevel: 3,
  apiProvider: google ? "API_PROVIDER_GOOGLE_GEMINI" : "API_PROVIDER_ANTHROPIC_VERTEX", modelProvider: google ? "MODEL_PROVIDER_GOOGLE" : "MODEL_PROVIDER_ANTHROPIC",
});
/** Каталог Antigravity: две модели Gemini и одна модель канала «Claude и GPT». */
export const AGY_MODELS = {
  "gemini-4-neon-high": agyModel("Gemini 4 Neon (High)", "MODEL_PLACEHOLDER_M532"),
  "gemini-4-neon-low": agyModel("Gemini 4 Neon (Low)", "MODEL_PLACEHOLDER_M534"),
  "claude-sonnet-5-5-high": agyModel("Claude Sonnet 5.5 (High)", "MODEL_PLACEHOLDER_M405", false),
};
/** Служебные запросы agy на старте: наименьшие ответы, с которыми он проходит ход (опыт 2 дек.). */
const AGY_SERVICE = {
  loadCodeAssist: { currentTier: { id: "free-tier", name: "Antigravity" }, allowedTiers: [{ id: "free-tier", name: "Antigravity", isDefault: true }], cloudaicompanionProject: "aicode-consumers", gcpManaged: false, paidTier: { id: "g1-ultra-tier", name: "Google AI Ultra" } },
  fetchAvailableModels: {
    models: AGY_MODELS, defaultAgentModelId: "gemini-4-neon-high", agentModelSorts: [{ displayName: "Recommended", groups: [{ modelIds: Object.keys(AGY_MODELS) }] }],
    // линии: уровень — модель «ключ линии-суффикс», как в настоящем каталоге (GroupedModelsEntry)
    groupedModels: {
      "gemini-4-neon": { displayName: "Gemini 4 Neon", supportedThinkingLevels: [{ thinkingSuffix: "low", thinkingDisplayName: "Low" }, { thinkingSuffix: "high", thinkingDisplayName: "High" }], defaultThinkingSuffix: "high" },
      "claude-sonnet-5-5": { displayName: "Claude Sonnet 5.5", supportedThinkingLevels: [{ thinkingSuffix: "high", thinkingDisplayName: "High" }], defaultThinkingSuffix: "high" },
    },
    commandModelIds: ["gemini-4-neon-low"], mqueryModelIds: ["gemini-4-neon-low"], webSearchModelIds: ["gemini-4-neon-low"], commitMessageModelIds: ["gemini-4-neon-low"],
  },
  fetchUserInfo: { userSettings: {}, regionCode: "US" },
  fetchAdminControls: {},
  // флаги опытов, которые у настоящего Antigravity включены (опыты 2 дек.): без первых трёх agy подключает сервер MCP, но инструментов модели
  // не отдаёт; без следующих трёх не зовёт хуки-команды из config/hooks.json; без kind-rule и kind-skill не читает правил и скилов рабочей
  // папки; без последнего не объявляет команду «/compact» и шлёт её текст
  // модели обычным сообщением (находка 16 дек.: настоящий бэкенд этот флаг отдаёт)
  listExperiments: { experimentIds: [], flags: ["mcp-lazy-load-tools", "enable-mcp-non-blocking-turn-load", "enable-customization-kind-mcp", "json-hooks-enabled", "enable-customization-kind-hooks", "enable-hook-status", "enable-customization-kind-rule", "enable-customization-kind-skill", "enable-compact-slash-command"].map((name) => ({ name, boolValue: true })) },
};
/** Аккаунты, которым двойник уже отказал по лимиту: их квота называет пять часов канала закрытыми — как у Google после настоящего 429.
 *  Единственное состояние двойника: без него машина, спросив квоту после отказа, вернула бы вызов на тот же аккаунт. */
const exhausted = new Map();
/** Квота аккаунта: недели и пять часов двух каналов. */
function agyQuota(token) {
  const bucket = (bucketId, window, hours, left) => ({ bucketId, window, resetTime: new Date(Date.now() + hours * HOUR).toISOString(), remainingFraction: exhausted.get(token) === bucketId ? 0 : left });
  return { groups: [
    { displayName: "Gemini Models", buckets: [bucket("gemini-weekly", "weekly", 100, 0.8), bucket("gemini-5h", "5h", 3, 0.9)] },
    { displayName: "Claude and GPT models", buckets: [bucket("3p-weekly", "weekly", 100, 0.8), bucket("3p-5h", "5h", 3, 0.9)] },
  ] };
}
/** Квота аккаунта Kimi: пять часов и месяц подписки; месяц кода — часть того же месяца. */
function kimiUsages(token) {
  const w = (name, used, hours) => ({ used_ratio: exhausted.get(token) === name ? 1 : used, reset_time: new Date(Date.now() + hours * HOUR).toISOString() });
  return { usages: { limit_5h: w("limit_5h", 0.1, 3), limit_month_total: w("limit_month_total", 0.2, 300), limit_month_code: w("limit_month_code", 0.15, 300) } };
}
/** Отказ Antigravity аккаунту — заказ в самом токене, как у Claude: …not-a-token — 401; …full-after-N — 429, когда в разговоре уже N ответов модели. */
function agyRefusal(token, body) {
  if (token.includes("not-a-token")) return { code: 401, status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." };
  const after = /full-after-(\d+)/.exec(token);
  if (after && (body?.request?.contents ?? []).filter((c) => c.role === "model" && (c.parts ?? []).some((p) => p.functionCall || (typeof p.text === "string" && p.text))).length >= Number(after[1])) {
    exhausted.set(token, /^gemini/.test(body.model ?? "") ? "gemini-5h" : "3p-5h");
    return { code: 429, status: "RESOURCE_EXHAUSTED", message: "Resource has been exhausted (e.g. check quota)." };
  }
  return null;
}
/** Текст сообщения agy блоками: вложения (ресурсы) agy ставит в тот же текст перед словами сообщения — всё до сценария идёт
 *  своим блоком, как вложение у Claude Code: так оно остаётся контекстом модели, а не частью сценария. */
const split = (text) => {
  const at = headAt(text);
  return at > 0 && text.slice(0, at).trim() ? [text.slice(0, at), text.slice(at)] : [text];
};
/** Запрос Antigravity → вид Anthropic: части по порядку; вызов инструмента и его итог несёт один номер. */
function fromGemini(body) {
  const r = body.request ?? {};
  const said = (v) => (typeof v === "string" ? v : typeof v?.output === "string" ? v.output : JSON.stringify(v ?? ""));
  const messages = (r.contents ?? []).flatMap((c) => (c.parts ?? []).flatMap((p) =>
    p.functionCall ? [{ role: "assistant", content: [{ type: "tool_use", id: p.functionCall.id, name: p.functionCall.name, input: p.functionCall.args ?? {} }] }]
    : p.functionResponse ? [{ role: "user", content: [{ type: "tool_result", tool_use_id: p.functionResponse.id, content: said(p.functionResponse.response) }] }]
    : typeof p.text === "string" && p.text && !p.thought ? [{ role: c.role === "model" ? "assistant" : "user", content: split(p.text).map((text) => ({ type: "text", text })) }]
    : []));
  return { model: body.model, system: (r.systemInstruction?.parts ?? []).map((p) => p.text ?? "").join("\n"), messages, tools: (r.tools ?? []).flatMap((t) => t.functionDeclarations ?? []).map((t) => ({ name: t.name })) };
}
/** Ответ потоком Antigravity: кусок с частью ответа и кусок конца. Служебный вызов agy (заголовок разговора) — не ход: сценарий не для него. */
function replyGemini(res, body) {
  // просьба agy о сводке сжатия — тем же служебным видом, что и заголовок: узнаётся по словам. Ответ — в обёртке, которую просит agy
  const sum = body.requestType !== "agent" && JSON.stringify(body.request?.contents?.at(-1) ?? "").includes("continuation summary");
  const asks = body.requestType === "agent" ? fromGemini(body) : null, thought = !!asks && thinks(asks);
  const b = asks ? answer(asks).content[0] : { type: "text", text: sum ? "<summary>\nСводка двойника: сделано всё, что просили.\n</summary>" : "ок" };
  // ответ «занято N» называет расходом N токенов: по нему agy решает, что окно полно, и сжимает разговор перед следующим обращением
  // (проба 22 дек. 2026, agy 1.6.1) — набивать разговор до порога не нужно. Просьба дошла пересказом в сводке — разговор только что сжат, окно пусто
  const asked = JSON.stringify(body.request?.contents?.at(-1) ?? "").includes("<CONTEXT_SUMMARY>") ? undefined : /^занято (\d+)$/.exec(b.text ?? "")?.[1];
  const size = Number(asked) || Math.ceil(JSON.stringify(body.request?.contents ?? []).length / 4);
  const chunk = (part, done) => `data: ${JSON.stringify({ response: { candidates: [{ content: { role: "model", parts: [part] }, ...(done ? { finishReason: "STOP" } : {}) }], usageMetadata: { promptTokenCount: size, candidatesTokenCount: 5, ...(thought ? { thoughtsTokenCount: THOUGHT.tokens } : {}), totalTokenCount: size + 5 + (thought ? THOUGHT.tokens : 0), cachedContentTokenCount: Math.floor(size / 2) }, modelVersion: body.model, responseId: "box" }, traceId: "box", metadata: {} })}\r\n\r\n`;
  res.writeHead(200, { "content-type": "text/event-stream" });
  if (thought) res.write(chunk({ text: THOUGHT.text, thought: true }));
  if (b.type === "text" && b.text.startsWith("обрыв ")) res.write(chunk({ text: "думаю над ответом", thought: true }));
  if (b.type === "text" && tears(b.text)) return res.write(chunk({ text: half(b.text) }), () => setTimeout(() => res.destroy(), 1000)), b;
  if (b.type === "text") res.write(chunk({ text: b.text }, true));
  else res.write(chunk({ functionCall: { name: b.name, args: b.input, id: b.id } }) + chunk({ text: "" }, true));
  res.end();
  return b;
}
/** Модели каталога подписки ChatGPT у двойника. */
// имя — настоящей модели подписки: по нему Codex выбирает, как дать модели инструменты, — у gpt-6.3-astra это режим кода
// вторая — с окном меньше разговора: на неё проверка переводит сессию через сжатие
// уровни — как в файле моделей Codex: у gpt-6.3-astra семь, с ultra и persistent
export const GPT_MODELS = [{ id: "gpt-6.3-astra", window: 272_000, efforts: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"] }, { id: "gpt-6-luna", window: 8000, efforts: ["low", "medium", "high"] }];
const b64u = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
/** Вход с одноразовым долгим токеном, как у OpenAI, — заказ «rotating-метка~0»: обмен отдаёт следующий, ~1, ~2…; второй обмен тем же токеном губит вход
 *  целиком. Первый токен доступа провайдер не принимает. Семья входа → какими токенами просили обмен. */
const spent = new Map();
const ROTATING = /(rotating-[\w-]+)~(\d+)/;
/** Запросы подписки ChatGPT, как их шлют служба ключей (вход, каталог) и Codex через дверь посредника (вызовы модели — Responses API от
 *  корня бэкенда, служебные запросы); не её запрос — false. Аккаунт двойник узнаёт по токену: в нём refresh-токен входа. */
function chatgpt(req, res, url, raw, log) {
  const json = (status, v) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
  if (req.method === "POST" && url.pathname === "/oauth/token") {
    const refresh = String((raw ? JSON.parse(raw) : {}).refresh_token ?? "");
    if (!refresh || refresh.includes("dead-login")) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }), true;
    const [, family, n] = ROTATING.exec(refresh) ?? [];
    if (family) {
      const was = spent.get(family) ?? [];
      spent.set(family, [...was, Number(n)]);
      if (was.length !== new Set(was).size || was.includes(Number(n))) return json(401, { error: { code: "refresh_token_reused", message: "Your refresh token has already been used." } }), true;
    }
    const next = family ? `${family}~${Number(n) + 1}` : refresh;
    // токен доступа вида JWT: срок и номер аккаунта — в утверждениях, как у OpenAI
    return json(200, { access_token: `${b64u({ alg: "RS256" })}.${b64u({ exp: Math.floor(Date.now() / 1000) + 10 * 86_400, "https://api.openai.com/auth": { chatgpt_account_id: next } })}.${family ? `r${String(Number(n) + 1).padStart(3, "0")}` : "box"}`, refresh_token: next }), true;
  }
  // какими токенами службы просили обмен этого входа — спрашивает живая проверка
  if (req.method === "GET" && url.pathname === "/oauth/spent") return json(200, spent.get(url.searchParams.get("family")) ?? []), true;
  if (req.method === "GET" && url.pathname === "/codex-models.json") return json(200, { models: GPT_MODELS.map((m) => ({ slug: m.id, visibility: "list", context_window: m.window, default_reasoning_level: "low", supported_reasoning_levels: m.efforts.map((effort) => ({ effort })) })) }), true;
  if (!url.pathname.startsWith("/backend-api/")) return false;
  // отвергнутый токен доступа: словами OpenAI, тело не читается
  if (/\.r001$/.test(req.headers.authorization ?? "")) return log("ChatGPT · первый токен доступа одноразового входа → отказ 401"), json(401, { error: { message: "Your authentication token has expired." } }), true;
  if (req.method === "POST" && /\/responses$/.test(url.pathname)) {
    const body = JSON.parse(raw);
    const b = replyResponses(res, body);
    // итог прошлого вызова инструмента — в строке: по нему видно, что харнес сделал с вызовом
    const past = (body.input ?? []).filter((it) => /_output$/.test(it.type ?? "")).at(-1);
    return log(`${body.model} · язык Responses подписки · элементов ${body.input?.length}${past ? ` · итог прошлого вызова: ${JSON.stringify(past.output ?? (past.tools ?? []).map((t) => t.name)).slice(0, 200)}` : ""} → ${b.type === "text" ? b.text.slice(0, 60) : `${b.name} ${JSON.stringify(b.input).slice(0, 80)}`}`), true;
  }
  // служебные запросы Codex (каталог его моделей, проверка аккаунта, настройки) ответа по существу не ждут
  return json(200, /\/models$/.test(url.pathname) ? { models: [] } : {}), true;
}
/** Запросы языка Antigravity; не его запрос — false. */
function antigravity(req, res, url, raw, log) {
  const json = (status, v) => void res.writeHead(status, { "content-type": "application/json; charset=UTF-8" }).end(JSON.stringify(v));
  // обмен входа: вход тот же, срок — час; заказ отказа в refresh-токене переходит в токен доступа
  if (req.method === "POST" && url.pathname === "/token") {
    const refresh = new URLSearchParams(raw).get("refresh_token") ?? "";
    if (!refresh || refresh.includes("dead-login")) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }), true;
    return json(200, { access_token: refresh, expires_in: 3600, token_type: "Bearer" }), true;
  }
  const name = /^\/v1internal:(\w+)$/.exec(url.pathname)?.[1];
  if (req.method !== "POST" || !name) return false;
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
  const body = raw ? JSON.parse(raw) : {};
  // Google отвечает только клиенту, назвавшему себя agy: служебным запросам флота без имени клиента — 403 (факт 2 дек. 2026)
  if (!/antigravity/.test(req.headers["user-agent"] ?? "")) return log(`язык Antigravity · ${name} · клиент не назван → отказ 403`), json(403, { error: { code: 403, message: "The caller does not have permission", status: "PERMISSION_DENIED" } }), true;
  const no = agyRefusal(token, name === "streamGenerateContent" ? body : null);
  if (no) return log(`аккаунт Antigravity …${token.slice(-16)} → отказ ${no.code} ${no.status}`), json(no.code, { error: no }), true;
  if (name === "retrieveUserQuotaSummary") return json(200, agyQuota(token)), true;
  if (name === "streamGenerateContent") {
    const b = replyGemini(res, body);
    // вызов инструмента, которого харнес модели не объявил, — в журнале названы объявленные инструменты серверов: по ним видно, чего не хватило
    const declared = (body.request?.tools ?? []).flatMap((t) => t.functionDeclarations ?? []).map((t) => t.name);
    const missing = b.type !== "text" && !declared.includes(b.name) ? ` · не объявлен; инструментов ${declared.length}, серверов: ${declared.filter((n) => n.startsWith("mcp_")).join(", ") || "нет"}` : "";
    return log(`${body.model} · язык Antigravity · ${body.requestType} · частей ${body.request?.contents?.length} → ${b.type === "text" ? b.text.slice(0, 60) : `${b.name} ${JSON.stringify(b.input).slice(0, 80)}`}${missing}`), true;
  }
  // прочие служебные запросы agy (разбор хода, события) ответа не ждут
  return json(200, AGY_SERVICE[name] ?? {}), true;
}

/** Сервер модели на http://127.0.0.1:<порт>. log — строка на запрос: что спросили и что ответила. */
export function serve(port, log = () => {}) {
  const server = http.createServer((req, res) => {
    let raw = "";
    // поток — текстом: кусок тела, разорванный посреди буквы, иначе даёт «�» — и сценарий хода не узнаётся
    req.setEncoding("utf8");
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const url = new URL(req.url, "http://box");
      if (antigravity(req, res, url, raw, log)) return;
      if (chatgpt(req, res, url, raw, log)) return;
      const account = accountOf(req);
      const body = req.method === "POST" && raw ? JSON.parse(raw) : null;
      const no = account ? refusal(account, body) : null;
      if (no) {
        log(`аккаунт …${account.slice(-16)} → отказ ${no.status} ${no.type}`);
        return void res.writeHead(no.status, { ...no.headers, "content-type": "application/json", "request-id": "req_box_" + Date.now().toString(36) }).end(JSON.stringify({ type: "error", error: { type: no.type, message: no.message } }));
      }
      const kimi = isKimi(account);
      if (kimi && url.pathname === "/v1/usages") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(kimiUsages(account)));
      if (req.method === "GET" && url.pathname === "/v1/models") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: kimi ? KIMI_MODELS : account ? CLAUDE_MODELS : [...MODELS, SMALL], has_more: false }));
      if (req.method === "POST" && url.pathname === "/v1/responses") {
        const b = replyResponses(res, body);
        return void log(`${body.model} · язык Responses · элементов ${body.input?.length} → ${b.type === "text" ? b.text.slice(0, 60) : `${b.name} ${JSON.stringify(b.input).slice(0, 80)}`}`);
      }
      if (req.method === "POST" && url.pathname === "/v1/messages") {
        const a = answer(body).content[0];
        // «ок» — сценария не нашлось или он сделан: строка называет, что модель видела последним от человека, — по ней видно, куда делся сценарий
        const last = a.type === "text" && a.text === "ок" && body.tools?.length ? (body.messages ?? []).filter((m) => m.role === "user").at(-1) : undefined;
        const seen = last ? ` · последнее от человека: ${JSON.stringify(textOf(last).slice(0, 160))}` : "";
        log(`${body.model} · сообщений ${body.messages?.length} · инструментов ${body.tools?.length ?? 0} → ${a.type === "text" ? a.text.slice(0, 60) : `${a.name} ${JSON.stringify(a.input).slice(0, 80)}`}${seen}`);
        return reply(res, body, kimi ? null : account);
      }
      log(`нет такого: ${req.method} ${url.pathname}`);
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: `${req.method} ${url.pathname}` } }));
    });
  });
  return listen(server, port);
}
