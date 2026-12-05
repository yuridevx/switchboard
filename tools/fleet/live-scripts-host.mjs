// Живая проверка «скрипты при остановленном Host»: node tools/fleet/live-scripts-host.mjs [флот] [устройство] [машина]
// Скрипты на обычной машине исполняет её Keeper: Host не работает — запуск проходит. Запроса «останови Host» у Keeper нет:
// Host останавливает ожидаемая ветка падений — первое падение Keeper поднимает сам, второе оставляет часть в failed до слова агента.
// Процесс Host снимает скрипт на самой машине — тем же запросом shell.run; поднимает Host обратно part.restart.
import { check, Failed } from "./harness.mjs";

await check(async (t) => {
  const machine = t.machine;
  const keeper = `.keeper@${machine}`;
  const host = async () => (await t.must("keeper.state", { to: keeper })).host;
  const online = async () => (await t.must("fleet.list", { machine })).machines.find((m) => m.name === machine)?.online;
  /** Снять процесс Host: скрипт на машине, исполняет Keeper. */
  const fell = async (pid) => {
    const r = await t.shell(machine, { shell: "node", script: `process.kill(${pid}, "SIGKILL")` });
    if (r.state !== "done") throw new Failed(`снять Host ${pid}: ${r.state} ${String(r.stderr ?? r.out ?? "").slice(0, 160)}`);
  };
  let last;
  const seen = () => `Host: ${last?.state} ${last?.pid ?? ""} ${last?.why ?? ""}`;

  const first = await host();
  if (first.state !== "running" || !first.pid) throw new Failed(`Host до проверки: ${JSON.stringify(first)}`);
  // что бы ни случилось в шагах, Host машины поднят: упавшую часть part.restart поднимает, работающую — перезапускает один раз
  t.defer("Host машины поднят", async (go) => {
    const k = await go("keeper.state", { to: keeper });
    return k.ok && k.result.host.state === "running" ? k : go("part.restart", { to: keeper, part: "host" });
  });

  await t.step("Host упал дважды — Keeper поднял его один раз и оставил остановленным", async () => {
    await fell(first.pid);
    const raised = await t.wait("Keeper поднял Host после первого падения", async () => ((last = await host()).state === "running" && last.pid !== first.pid ? last : undefined), seen);
    await fell(raised.pid);
    const down = await t.wait("Host остановлен после второго падения", async () => ((last = await host()).state === "failed" ? last : undefined), seen);
    await t.wait("машина в картине флота не на связи", async () => !(await online()));
    return `${down.state}: ${down.why ?? ""}`;
  });

  await t.step("Host остановлен — скрипт на машине выполняется, сведения о машине отдаёт её Keeper", async () => {
    const r = await t.shell(machine, { shell: "node", script: `console.log("sb2-${t.tag}")` });
    if (r.state !== "done" || !String(r.out ?? r.stdout ?? "").includes("sb2-" + t.tag)) throw new Failed(`запуск: ${r.state}, вывод: ${String(r.out ?? r.stderr ?? "").slice(0, 120)}`);
    const info = await t.must("shell.info", { to: "@" + machine });
    if (!info.shells.length || !info.home) throw new Failed(`shell.info: ${JSON.stringify(info).slice(0, 200)}`);
    // Host за это время не поднялся: скрипт исполнил не он
    const now = await host();
    if (now.state !== "failed") throw new Failed(`Host во время запуска: ${JSON.stringify(now)}`);
    return `Host ${now.state}; ${info.os}, оболочки: ${info.shells.join(", ")}`;
  });

  await t.step("part.restart поднимает Host — машина снова на связи", async () => {
    await t.must("part.restart", { to: keeper, part: "host" });
    const up = await t.wait("Host работает", async () => ((last = await host()).state === "running" ? last : undefined), seen);
    await t.wait("машина в картине флота на связи", online);
    return `Host ${up.pid}`;
  });
});
