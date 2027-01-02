// Живая проверка «отдельное место в контейнере»: node tools/fleet/live-container.mjs [флот] [устройство] [машина с Podman]
// Круг: место заказано и сессия открыта на нём сразу → ответила → Keeper места убит, цикл поднял его, а процесс сессии тот же и отвечает → место
// отпущено. После всех: контейнеров этого провайдера на машине 0. Кругов — SB2_ROUNDS; время до первого ответа — медианой.
// Много кругов — мимо общего списка, у него предел проверки четыре минуты.
import { partIn } from "@sb/protocol";
import { check, Failed, local, LIVE_PROJECT } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

const ROUNDS = Number(process.env.SB2_ROUNDS ?? 1), ROUND_MS = 4 * 60_000, RAM = 4;

await check(async (t) => {
  const driver = "seat" + t.tag, held = new Set(), times = [], peaks = [];
  t.defer("провайдер", async (go) => {
    for (const name of held) await go("hire.release", { name });
    return go("hire.set", { driver: { name: driver, def: null } });
  });
  // флот коробки живёт на петле этого компьютера: из своей сети контейнер до него не достаёт
  const def = { kind: "container", machine: t.machine, ...(local() ? { loopback: true } : {}), sizes: { small: { price: 0, cpu: 2, ram: RAM } } };
  /** Скрипт в самом контейнере — его же Keeper. */
  const inside = (name, script) => t.call("shell.run", { to: "@" + name, shell: "bash", script, wait: 30 });
  /** Номера процессов Claude Code в контейнере. */
  const model = async (name) => (await inside(name, "pgrep -f '[c]laude' | sort -n | tr '\\n' ' '")).result?.out?.trim();
  const keeper = async (name) => partIn((await t.call("keeper.state", { to: ".keeper@" + name })).result, "keeper")?.pid;

  async function round(n) {
    const w = (k) => `seat-${t.tag}-${n}-${k}`, at = Date.now();
    const { name } = await t.must("hire.order", { driver });
    held.add(name);
    const { callsign } = await t.must("session.open", { to: "@" + name, spec: { name: "inbox", cwd: "~/in", key: process.env.SB2_KEY, model: process.env.SB2_MODEL, project: LIVE_PROJECT }, prompt: turn(say(w(1))) });
    const s = t.handle(callsign, "~/in");
    let seen = "";
    await t.wait(`${name} на связи`, async () => { const { orders } = await t.must("hire.get", {}), o = orders.find((x) => x.name === name); seen = JSON.stringify(o); if (!o || (o.state === "asleep" && o.why)) throw new Failed(`${name} не встал: ${o?.why ?? "заказа нет"}`); return o.state === "up" && !o.waits; }, () => seen);
    const first = await s.ended();
    if (!first.has(w(1))) throw new Failed(first.quote);
    times.push(Date.now() - at);
    await inside(name, "setsid -f bash -c 'exec -a claude-stray sleep 300' >/dev/null 2>&1 </dev/null; sleep 1");
    console.log("чужой есть:", (await inside(name, "pgrep -af '[c]laude-stray'")).result?.out);
    const was = await model(name);
    if (!was) throw new Failed("процесса Claude Code в контейнере нет");
    // потолок сессий — три четверти памяти места: предел контейнера виден его службе; пик частей машины — чтобы заметить, что остатка мало
    const [limit, peak] = String((await inside(name, "cat /sys/fs/cgroup/p/memory.max /sys/fs/cgroup/parts/memory.peak")).result?.out).trim().split("\n").map((v) => Number(v) / 2 ** 30);
    if (limit !== RAM * 0.75) throw new Failed(`потолок сессий в месте на ${RAM} ГБ: ${limit} ГБ`);
    peaks.push(peak);
    const pid = await keeper(name);
    // ответа на этот скрипт нет: служба, которая его исполняет, убита им самим
    await inside(name, `kill -9 ${pid}`);
    await t.wait("Keeper места поднят снова", async () => { const now = await keeper(name); return now && now !== pid; });
    const next = await s.turn(turn(say(w(2))));
    if (!next.has(w(2))) throw new Failed(next.quote);
    await inside(name, "pkill -f '[c]laude-stray'");
    console.log("чужой после:", JSON.stringify((await inside(name, "pgrep -af '[c]laude-stray'")).result?.out));
    const now = await model(name);
    if (now !== was) throw new Failed(`процесс сессии сменился: был ${was}, стал ${now}`);
    await t.must("hire.release", { name });
    held.delete(name);
  }

  await t.step("машина с Podman стала провайдером мест", async () => void (await t.must("hire.set", { driver: { name: driver, def } })));
  await t.step(`${ROUNDS} раз: место заказано, сессия ответила, Keeper подменён — процесс сессии тот же, место отпущено`, async () => {
    for (let n = 1; n <= ROUNDS; n++) await round(n);
    const { code, out } = await t.shell(t.machine, { shell: "bash", script: `podman ps -aq --filter label=sb2.fleet=${t.fleet} --filter name=sb2-${t.fleet}-p-`, wait: 60 }), left = (out ?? "").trim();
    if (code !== 0) throw new Failed(`Podman на ${t.machine}: ${out}`);
    if (left) throw new Failed(`контейнеры остались: ${left.split("\n").length}`);
    times.sort((a, b) => a - b);
    return `до первого ответа: медиана ${(times[Math.floor(times.length / 2)] / 1000).toFixed(1)} с, дольше всего ${(times.at(-1) / 1000).toFixed(1)} с; контейнеров осталось 0; пик частей машины ${Math.max(...peaks).toFixed(2)} ГБ`;
  });
}, { budgetMs: Math.max(ROUND_MS - 15_000, ROUNDS * ROUND_MS) });
