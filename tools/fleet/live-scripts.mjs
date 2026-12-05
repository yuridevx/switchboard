// Живая проверка «машина для скриптов»: node tools/fleet/live-scripts.mjs [флот] [устройство] [машина для скриптов]
// На компьютере машины — одна служба (Keeper), Host нет: флот исполняет на ней скрипты и отказывает сессиям словом scripts_only.
// Машину заводит коробка приглашением с видом scripts (tools/box/box.mjs); её имя приходит третьим аргументом.
import { check, Failed } from "./harness.mjs";

await check(async (t) => {
  const machine = t.machine;
  if (!machine) throw new Failed("машина для скриптов не названа: её имя — третий аргумент (в коробке — SB2_SCRIPTS)");
  const win = process.platform === "win32";

  await t.step("в картине флота машина вида «для скриптов» на связи — по связи её службы", async () => {
    const row = (await t.must("fleet.list", { machine })).machines.find((m) => m.name === machine);
    if (row?.kind !== "scripts" || !row.online || !row.keeper || !row.os) throw new Failed(`строка машины: ${JSON.stringify(row)}`);
    // сессий на ней нет и быть не может: сборку Host и SDK строка не называет
    if (row.build !== undefined || row.sdk !== undefined) throw new Failed(`строка называет Host: сборка ${row.build}, SDK ${row.sdk}`);
    return `${machine}: ${row.os}`;
  });

  await t.step("в плане машины одна часть — сама служба: Host не поставлен", async () => {
    let last = "служба не ответила";
    const k = await t.wait(`${machine}: план исполнен`, async () => {
      const r = await t.call("keeper.state", { to: `.keeper@${machine}` });
      last = r.ok ? `ревизия ${r.result.rev}, части: ${r.result.parts?.map((p) => `${p.name} ${p.state}`).join(", ")}` : `${r.error}: ${r.why ?? ""}`;
      return r.ok && r.result.rev !== undefined && r.result;
    }, () => last);
    // Host служба называет всегда, и без процесса: поставленная часть — та, у которой есть состояние
    const placed = k.parts.filter((p) => p.state !== "none").map((p) => p.name);
    if (placed.join() !== "keeper" || k.host.state !== "stopped" || k.host.pid !== undefined) throw new Failed(`части: ${JSON.stringify(k.parts)}, Host: ${JSON.stringify(k.host)}`);
    return `ревизия ${k.rev}: ${placed.join(", ")}`;
  });

  await t.step("скрипт на машине без Host выполняется, сведения о машине отдаёт её служба", async () => {
    const r = await t.shell(machine, { shell: win ? "powershell" : "bash", script: `echo sb2-${t.tag}` });
    if (r.state !== "done" || !String(r.out ?? r.stdout ?? "").includes("sb2-" + t.tag)) throw new Failed(`запуск: ${r.state}, вывод: ${String(r.out ?? r.stderr ?? "").slice(0, 120)}`);
    const info = await t.must("shell.info", { to: "@" + machine });
    if (!info.shells.length || !info.home) throw new Failed(`shell.info: ${JSON.stringify(info).slice(0, 200)}`);
    return `${info.os}, оболочки: ${info.shells.join(", ")}`;
  });

  await t.step("открыть на ней сессию и спросить её Host — отказ словом scripts_only", async () => {
    const open = await t.call("session.open", { to: "@" + machine, spec: { name: "no" + t.tag, cwd: "~" } });
    const host = await t.call("machine.metrics", { to: "@" + machine });
    for (const r of [open, host]) if (r.ok || r.error !== "scripts_only") throw new Failed(`ответ: ${JSON.stringify(r).slice(0, 200)}`);
    return open.why;
  });
});
