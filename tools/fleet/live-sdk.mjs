// Живая проверка методов SDK вне публичных типов: Host зовёт их у процесса claude, и при обновлении SDK метод может пропасть.
// node tools/fleet/live-sdk.mjs <флот> <устройство> <машина>
// Одна сессия, один ход — процесс claude жив; затем каждый метод запросом session.call, как со страницы.
// Метод дошёл до claude — шаг зелёный, даже если claude отказал по сути (нет такой задачи, нет такого сервера):
// красный — только отказ «метода нет» у SDK или «запрос не знаю» у claude.
import { check } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

const short = (v, n = 90) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, n);
/** Отказ, который значит «метода в этой версии нет», а не отказ по сути. */
const MISSING = /is not a function|unsupported|unknown (control|request|subtype)|not supported/i;

/** session.call → метод SDK, с аргументами, на которые claude отвечает по сути. */
const CALLS = [
  ["status", "getStatus", undefined],
  ["hooks", "getHooksListing", undefined],
  ["taskOutput", "getTaskOutput", ["нет-такой-задачи"]],
  ["mcpAuthenticate", "mcpAuthenticate", ["нет-такого-сервера"]],
  ["sideQuestion", "askSideQuestion", ["Ответь одним словом: да"]],
];

await check(async (t) => {
  let s;
  await t.step("сессия открыта, процесс claude жив", async () => {
    s = await t.session({ name: "sdk", prompt: script(say("готово")) });
    return short(s.first.text);
  });

  for (const [method, sdkName, args] of CALLS) await t.step(`${sdkName} у claude`, async () => {
    const r = await t.call("session.call", { to: s.callsign, method, ...(args ? { args } : {}) });
    if (!r.ok && MISSING.test(String(r.why ?? r.error))) throw new Error(`метода нет: ${short(r.why ?? r.error, 200)}`);
    return r.ok ? `ответ ${short(r.result)}` : `отказ по сути: ${short(r.why ?? r.error)}`;
  });

  // отмена из очереди: ход стоит на шаге сценария, второе сообщение ждёт в очереди claude — его и отменяем
  await t.step("cancelAsyncMessage у claude", async () => {
    const hold = await s.hold();
    const uuid = await s.send(script(say("не должно прийти")));
    const r = await t.call("message.cancel", { to: s.callsign, uuid });
    await hold.release();
    if (!r.ok) throw new Error(`отмена не прошла: ${short(r.why ?? r.error, 200)}`);
    if (!r.result?.cancelled) throw new Error("сообщение из очереди не снято");
    return "сообщение снято из очереди";
  });
});
