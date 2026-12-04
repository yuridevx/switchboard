// Живая проверка действий над сессией (session.call): Host зовёт методы SDK у процесса claude — часть их вне публичных типов, и при
// обновлении SDK метод может пропасть или сменить форму ответа; ответ настоящего claude должен пройти форму договора (CALL_REPLY).
// node tools/fleet/live-sdk.mjs <флот> <устройство> <машина>
// Одна сессия, один ход — процесс claude жив; затем каждый метод запросом session.call, как со страницы.
// Метод дошёл до claude — шаг зелёный, даже если claude отказал по сути (нет такой задачи, нет такого сервера):
// красный — отказ «метода нет» у SDK, «запрос не знаю» у claude и ответ мимо формы договора (его не пускает движок: отказ sdk_error «мимо формы»).
import { CALL_REPLY } from "@sb/protocol";
import { check, Failed } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

const short = (v, n = 90) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, n);
/** Отказ, который значит «метода в этой версии нет», а не отказ по сути. */
const MISSING = /is not a function|unsupported|unknown (control|request|subtype)|not supported|не умеет|мимо формы/i;

/** session.call → метод SDK, с аргументами, на которые claude отвечает по сути. */
const CALLS = [
  ["contextUsage", "getContextUsage", undefined],
  ["mcpStatus", "mcpServerStatus", undefined],
  ["permissionRules", "listPermissionRules", undefined],
  ["agents", "supportedAgents", undefined],
  ["commands", "supportedCommands", undefined],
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
    return s.callsign;
  });

  for (const [method, sdkName, args] of CALLS) await t.step(`${sdkName} у claude`, async () => {
    const r = await t.call("session.call", { to: s.callsign, method, ...(args ? { args } : {}) });
    if (!r.ok && MISSING.test(String(r.why ?? r.error))) throw new Failed(`метода нет: ${short(r.why ?? r.error, 200)}`);
    if (!r.ok) return `отказ по сути: ${short(r.why ?? r.error)}`;
    // то, что дошло до клиента, — в форме договора
    const formed = CALL_REPLY[method].safeParse(r.result);
    if (!formed.success) throw new Failed(`ответ мимо формы договора: ${short(formed.error.issues[0], 200)}`);
    return `ответ ${short(r.result)}`;
  });

  // отмена из очереди: ход стоит на шаге сценария, второе сообщение ждёт в очереди claude — его и отменяем
  await t.step("cancelAsyncMessage у claude", async () => {
    const hold = await s.hold();
    const uuid = await s.send(script(say("не должно прийти")));
    const r = await t.call("message.cancel", { to: s.callsign, uuid });
    await hold.release();
    if (!r.ok) throw new Failed(`отмена не прошла: ${short(r.why ?? r.error, 200)}`);
    if (!r.result?.cancelled) throw new Failed("сообщение из очереди не снято");
    return "сообщение снято из очереди";
  });
});
