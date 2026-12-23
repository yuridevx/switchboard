// Мок флота — запросы второй итерации экранов: перезапуск Host, ссылка на Keeper, состояние Keeper с pid и планом,
// точки с веткой, лимиты с временем замера. Ложатся поверх обработчиков screens.ts.
import { type Frame, Refusal } from "@sb/protocol";
import type { MockCtx } from "./screens.ts";

type H = Record<string, (f: any) => unknown>;

export function iter2Handlers(c: MockCtx, base: H): H {
  const { machines, now } = c;
  /** машины, у которых Host сейчас перезапускается: до какого времени */
  const restarting = new Map<string, number>();
  const keeperMachine = (f: Frame) => String(f.to).replace(/^\.keeper@/, "");
  return {
    "part.restart": (f) => {
      const m = keeperMachine(f);
      if (!(machines[m]?.keeper ?? machines[m]?.online)) throw new Refusal("offline", `машина ${m} не на связи`);
      restarting.set(m, now() + 6000);
      c.ledger.unshift({ id: "e" + now().toString(36), at: now(), what: "host.restarted", who: c.MY_ADDR, machine: m, text: `Host на ${m} перезапущен` });
      return {};
    },
    "keeper.state": (f) => {
      const m = keeperMachine(f);
      const row = c.need(machines[m], "такой машины нет");
      if (!(row.keeper ?? row.online)) throw new Refusal("offline", `машина ${m} не на связи`);
      // машина для скриптов: Host нет — Keeper называет его без процесса, себя — частью с отпечатком кода из плана
      if (row.kind === "scripts") return { build: 412, os: row.os, host: { build: 0, state: "stopped" }, plan: 0, parts: [{ name: "keeper", state: "ready", build: 412, print: "k412", since: row.since }, { name: "host", state: "none", build: 0, since: row.since }] };
      const until = restarting.get(m) ?? 0;
      const up = until > now();
      const built = row.build ?? 412;
      return {
        parts: ["keeper", "host", "proxy"].map((name) => ({ name, state: up && name === "host" ? "started" : "ready", build: built, print: name[0] + built, since: row.since })),
        build: built, os: row.os,
        host: { build: built, state: up ? "updating" : "running", since: up ? now() : until || row.since, pid: 4000 + (m.length * 137) % 900 },
        plan: built, pid: 900 + (m.length * 53) % 700,
      };
    },
    "builds.keeper": (f) => {
      const stable = (base["builds.list"]!({}) as { stable: number | null }).stable;
      if (stable === null) throw new Refusal("not_found", "сборка флоту не назначена");
      const file = f.os === "windows" ? "keeper-windows-amd64.exe" : f.os === "darwin" ? "keeper-darwin-arm64" : "keeper-linux-amd64";
      return { build: stable, file, url: `https://files.example.com/builds/${stable}/${file}?sig=mock`, sha256: "9f2c".padEnd(64, "0") };
    },
    // у каждой третьей сессии архива — ветка: точка, поднятая не с последней
    "points.list": (f) => {
      const r = base["points.list"]!(f) as { points?: Array<{ point: string; base?: string }> };
      if ((f.sid || f.talk) && r.points && r.points.length > 3) r.points = r.points.map((p, i, all) => (i === 0 ? { ...p, base: all.at(-2)!.point } : p));
      return r;
    },
    // лимиты с временем замера: старше часа подписаны «от ЧЧ:ММ»; вход с датой окончания
  };
}
