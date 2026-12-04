// Живая проверка «выкладка сборки»: node tools/fleet/live-roll.mjs [флот] [устройство] [машина] [вторая машина]
// Тем же шагом, которым выкладывает CI (tools/deploy/machines.mjs): новая сборка уходит в каталог флота, служба каждой машины
// скачивает её часть, сверяет, ставит и подменяет Host — сессии на месте. В сборке новый только Host (--remake host): код службы
// машины не менялся — сборка называет её прежний файл, и служба себя не подменяет.
// Идёт только на флоте в коробке и одна: подменяет Host на всех машинах флота. На живой флот сборку доводит CI, проверка её туда не несёт.
import { rollLine, rollMachines } from "../deploy/machines.mjs";
import { check, Failed, local } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

await check(async (t) => {
  if (!local()) throw new Failed("выкладка сборки проверяется только на флоте в коробке: на живой флот сборку доводит CI");
  const machines = [t.machine, t.second].filter(Boolean);
  const made = [];
  let was = 0;
  const keepers = new Map(); // служба машины до выкладки: сборка и процесс
  await t.step("сессии открыты на каждой машине и ответили", async () => {
    was = (await t.must("builds.list", {})).stable;
    for (const m of machines) keepers.set(m, await t.must("keeper.state", { to: `.keeper@${m}` }));
    for (const m of machines) {
      // сессия открыта с первой задачей: обвязка ждёт итог её первого хода
      const s = await t.session({ name: "roll", machine: m, prompt: turn(say("до")) });
      if (s.first.end.stop !== "done") throw new Failed(`${s.callsign}: первый ход кончился не ответом — ${s.first.end.stop}`);
      made.push(s);
    }
    return `${made.map((s) => s.callsign).join(", ")}; на флоте сборка ${was}`;
  });

  let build = 0;
  await t.step("новая сборка дошла до машин шагом выкладки: Host подменён, сессии на месте", async () => {
    const r = await rollMachines(t.fleet, t.device, { remake: ["host"] });
    build = r.build;
    if (r.build <= was) throw new Failed(`номер сборки не вырос: ${was} → ${r.build}`);
    if (r.lost.length || r.failed.length) throw new Failed(`пропало: ${r.lost.join(", ") || "—"}; упало: ${r.failed.join(", ") || "—"}`);
    // своя сессия — в картине флота: строка вернулась после подмены Host (упавшая сессия — отказ сразу)
    for (const s of made) await t.wait(`${s.callsign} в картине после подмены Host`, () => s.row());
    return rollLine(r);
  });

  await t.step("сменился только Host: служба машины — тот же процесс прежней сборки, держит Host новой", async () => {
    const seen = [];
    for (const m of machines) {
      const before = keepers.get(m);
      // выкладка уже дождалась исполненной ревизии: ответ службы — итог, а не «ещё нет»
      const x = await t.must("keeper.state", { to: `.keeper@${m}` });
      if (x.pid !== before.pid || x.build !== before.build) throw new Failed(`${m}: служба машины подменена, хотя её код не менялся: сборка ${before.build} → ${x.build}, процесс ${before.pid} → ${x.pid}`);
      if (x.host.build !== build || x.host.state !== "running" || x.host.pid === before.host.pid) throw new Failed(`${m}: Host сборки ${x.host.build} (${x.host.state}), ждали новый процесс сборки ${build}`);
      seen.push(`${m}: служба ${x.build}, Host ${before.host.build} → ${x.host.build}`);
    }
    return seen.join("; ");
  });

  await t.step("сессии после подмены отвечают на новый ход", async () => {
    for (const s of made) {
      const reply = await s.turn(turn(say("после")));
      if (reply.end.stop !== "done") throw new Failed(`${s.callsign}: ход после подмены кончился не ответом — ${reply.end.stop}`);
    }
    return `ответили ${made.length} из ${made.length}`;
  });
});
