// Живая проверка «заказанный компьютер»: node tools/fleet/live-hire.mjs [флот] [устройство]
// Много кругов — мимо общего списка, у него предел проверки четыре минуты: SB2_ROUNDS=20 SB2_LANES=4 node tools/box/box.mjs node tools/fleet/live-hire.mjs box cli
// Круг: место заказано и сессия открыта на нём сразу, не дожидаясь компьютера → свободный уснул, компьютера нет → сообщение его подняло, сессия та же и
// ответила один раз → отпущен. Кругов — SB2_ROUNDS, дорожек разом — SB2_LANES. После всех: у провайдера ни одного лишнего компьютера.
// Идёт только на флоте в коробке: провайдер — её двойник (tools/box/cloud.mjs), час компьютера он отматывает по просьбе.
import { randomBytes } from "node:crypto";
import { TOKEN } from "../box/cloud.mjs";
import { check, Failed, local } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

const ROUNDS = Number(process.env.SB2_ROUNDS ?? 1), LANES = Number(process.env.SB2_LANES ?? 1);
const MACHINE_MS = 3 * 60_000;

await check(async (t) => {
  if (!local() || !process.env.SB2_CLOUD) throw new Failed("провайдер компьютеров — двойник коробки: проверка идёт только в ней");
  const cloud = async (act) => (await t.fetch(process.env.SB2_CLOUD, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(act) })).json();
  const orderOf = async (name) => (await t.must("hire.get", {})).orders.find((o) => o.name === name);
  const held = new Set();
  t.defer("заказы", async (go) => { for (const name of held) await go("hire.release", { name }); return { ok: true }; });
  /** Записи разговора сессии из истории флота: читаются и у спящего. */
  const records = async (to) => { const r = await t.call("session.history", { to, limit: 200 }); return r.ok ? r.result.records : []; };
  const answered = (to, word) => t.wait(`${to}: ответ со словом ${word}`, async () => {
    // компьютер не встал — ждать нечего: причину назвал заказ
    const o = await orderOf(to.split("@")[1]);
    if (o?.why) throw new Failed(`${to}: ${o.why}`);
    return (await records(to)).some((r) => r.kind === "out" && JSON.stringify(r).includes(word));
  }, () => "ответа в истории нет");

  let messages = 0, slowest = 0;
  async function round() {
    const words = [1, 2, 3].map(() => "hire-" + randomBytes(3).toString("hex"));
    const { name } = await t.must("hire.order", { driver: "cloud", size: "own" });
    held.add(name);
    const to = `inbox@${name}`, at = Date.now();
    const opened = await t.must("session.open", { to: "@" + name, spec: { name: "inbox", cwd: "~/in", key: process.env.SB2_KEY, model: process.env.SB2_MODEL, project: "docs" }, prompt: turn(say(words[0])) });
    if (opened.callsign !== to || !opened.queued) throw new Failed(`открытие на встающем компьютере: ${JSON.stringify(opened)}`);
    await answered(to, words[0]);
    slowest = Math.max(slowest, Date.now() - at);
    await cloud({ do: "age", name });
    let o;
    await t.wait(`${name} уснул`, async () => (o = await orderOf(name)).state === "asleep", () => JSON.stringify(o));
    // «спит» записано раньше, чем провайдер снял компьютер
    await t.wait(`${name} снят у провайдера`, async () => !(await cloud({ do: "count" })).up.includes(name));
    const stop = await t.call("session.stop", { to });
    if (stop.error !== "asleep") throw new Failed(`остановка спящей: ${JSON.stringify(stop)}`);
    for (const w of words.slice(1)) {
      const sent = await t.must("message", { to, text: turn(say(w)) });
      if (!sent.queued) throw new Failed(`сообщение спящему: ${JSON.stringify(sent)}`);
    }
    for (const w of words.slice(1)) await answered(to, w);
    // каждое сообщение принято один раз — и до сна, и после
    const got = (await records(to)).filter((r) => r.kind === "in" && r.id);
    for (const w of words) {
      const n = got.filter((r) => JSON.stringify(r).includes(w)).length;
      if (n !== 1) throw new Failed(`${to}: сообщение ${w} принято ${n} раз`);
    }
    messages += words.length;
    await t.must("hire.release", { name });
    held.delete(name);
    if ((await t.must("fleet.list", {})).machines.some((m) => m.name === name)) throw new Failed(`${name} отпущен, а машина во флоте осталась`);
  }

  await t.step(`${ROUNDS} раз: заказать, усыпить, разбудить, отпустить — сообщения дошли по одному, лишних компьютеров 0`, async () => {
    let left = ROUNDS;
    await Promise.all(Array.from({ length: LANES }, async () => { while (left-- > 0) await round(); }));
    let got;
    await t.wait("у провайдера ни одного компьютера", async () => !(got = await cloud({ do: "count" })).up.length, () => JSON.stringify(got));
    const { create, destroy } = got;
    if (create !== destroy || create !== 2 * ROUNDS) throw new Failed(`кругов ${ROUNDS}, а создано ${create}, уничтожено ${destroy}`);
    return `кругов ${ROUNDS}, компьютеров создано и уничтожено ${create}, сообщений ${messages} — потерянных и повторных 0; до первого ответа не дольше ${(slowest / 1000).toFixed(0)} с`;
  });

  await t.step("сверх предела денег — отказ, и провайдера не просят", async () => {
    const before = (await cloud({ do: "count" })).create;
    const r = await t.call("hire.order", { driver: "cloud", name: "always" + t.tag, size: "paid", keep: "always" });
    if (r.error !== "over_limit") throw new Failed(`заказ навсегда за $1 в час при пределе $10: ${JSON.stringify(r)}`);
    if ((await cloud({ do: "count" })).create !== before) throw new Failed("предела нет, а компьютер создан");
    return r.why;
  });
  // один круг идёт в общем списке, у него свой предел: бюджет — обычный, иначе проверку снимают молча, без названного шага и без уборки
}, ROUNDS > 1 ? { budgetMs: Math.ceil(ROUNDS / LANES) * 2 * MACHINE_MS + 60_000 } : {});
