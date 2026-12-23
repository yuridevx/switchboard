// Живая проверка «правило замены»: node tools/fleet/live-rule.mjs [флот] [устройство] [машина]
// Цепочка целиком: правило записано службе → «изменилось» дошло до посредника → текст запроса настоящей программы к модели правится по нему.
// Звенья держат proxy/test (rules, model, moved); что правило применилось к запросу программы, видно только здесь.
import { check } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

await check(async (t) => {
  await t.step("слово в запросе к модели заменено по правилу флота; срабатывание — в строке вызова журнала машины", async () => {
    const { rules } = await t.must("rewrite.get", {}), was = "SB2MARK" + t.tag.toUpperCase(), now = "swapped-" + t.tag, ask = script(say("слово: " + was));
    // правила флота — общее: прежний список возвращает уборка, чем бы шаг ни кончился
    t.defer("правила замены", (go) => go("rewrite.set", { rules }));
    await t.must("rewrite.set", { rules: [...rules, { name: "live-" + t.tag, scopes: ["user"], kind: "literal", unit: "match", action: "replace", pattern: was, replacement: now }] });
    const s = await t.session({ name: "rule" });
    // правило посредник читает по кадру «изменилось» — отдельным событием: ход, который его опередил, повторяется
    let reply;
    await t.wait("в ответе модели замена, метки нет", async () => ((reply = await s.turn(ask)).has(now) && !reply.has(was)), () => reply?.quote);
    const line = await t.wait("строка вызова со срабатыванием правила", async () => (await t.must("machine.journal", { to: "@" + t.machine, session: s.callsign, limit: 200 })).lines.find((l) => l.msg === "call" && l.rules > 0));
    return `${was} → ${now} · срабатываний в строке вызова ${line.rules}`;
  });
});
