// Живая проверка «новый компьютер под прежним именем»: node tools/fleet/live-again.mjs [флот] [устройство]
// Проверка ставит в коробке свою машину, ведёт на ней сессию и убивает компьютер — служба, Host, процессы сессий и папка флота разом, посреди
// хода или между ходами, — а потом ставит новый под тем же именем: приглашение again. Сессия обязана вернуться сама: тот же постоянный номер,
// в разговоре нет двух записей с одним местом, и модель знает всё, что приняла история. Харнес — ключом (SB2_KEY), убийств — SB2_KILLS (1).
// Идёт только на флоте в коробке: компьютер, который убивают, — папка на этом.
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { killHolders, killTree } from "../box/holders.mjs";
import { place } from "../box/programs.mjs";
import { dev, fleetEnv } from "../dev.mjs";
import { check, Failed, local, root } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

const KILLS = Number(process.env.SB2_KILLS ?? 1);
/** Где застаёт смерть: сразу после хода; сразу после хода, а снимок с памятью уже есть; посреди хода. */
const WHERE = ["после хода", "после снимка", "посреди хода"];

await check(async (t) => {
  if (!local()) throw new Failed("проверка убивает компьютер: только флот в коробке");
  const win = process.platform === "win32", machine = "again" + t.tag, home = path.join(path.dirname(dev), machine);
  const build = (await t.must("builds.list", {})).stable;
  let child = null, down = false;
  /** Поставить компьютер под именем машины; again — прежний погиб. */
  const install = async (again) => {
    const { invite } = await t.must("invite", { addr: "@" + machine, ...(again ? { again: true } : {}) });
    fs.mkdirSync(home, { recursive: true });
    place(process.env.SB2_BOX_PROGRAMS, home);
    fs.writeFileSync(path.join(home, "machine.key"), (await t.must("redeem", { invite })).key + "\n");
    fs.writeFileSync(path.join(home, "keeper.json"), JSON.stringify({ base: fleetEnv.SB2_BASE, machine }));
    const bin = path.join(home, win ? "keeper.exe" : "keeper");
    fs.copyFileSync(path.join(root, "dist/builds", String(build), win ? "keeper-windows-amd64.exe" : "keeper-linux-amd64"), bin);
    if (!win) fs.chmodSync(bin, 0o755);
    const run = () => {
      const p = (child = spawn(bin, ["run"], { cwd: home, detached: !win, stdio: "ignore", env: { ...process.env, SB_HOME: home } }));
      // код 3 — служба подменила себя: в системе её поднимает ОС, здесь — проверка
      p.on("exit", (code) => { if (code === 3 && !down && p === child) run(); });
    };
    down = false;
    run();
  };
  const kill = () => {
    down = true;
    if (child) killTree(child.pid);
    killHolders(home);
    if (child) killTree(child.pid);
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  t.defer(`машина ${machine}`, async (go) => {
    kill();
    const kid = (await t.must("passes", { kind: "machine" })).passes.find((p) => p.addr === "@" + machine)?.kid;
    return kid ? go("revoke", { kid }) : { ok: true };
  });
  const online = () => t.wait(`${machine} на связи, Host запущен`, async () => (await t.must("fleet.list", { machine })).machines[0]?.online);

  let s, serial, talk;
  await t.step("машина поставлена, сессия на ней отвечает", async () => {
    await install(false);
    await online();
    s = await t.session({ machine, name: "again" });
    await s.turn(turn(say("готово")));
    ({ serial } = await s.row());
    ({ talk } = (await s.records())[0]);
    return `${s.callsign} · ${serial}`;
  });

  const words = [];
  let lost = 0, twins = 0;
  /** Записи разговора в истории флота. */
  const history = async () => (await t.must("session.history", { talk, limit: 200 })).records;
  await t.step(`компьютер погиб ${KILLS} раз — сессия вернулась сама: потерянных записей 0, двойников 0`, async () => {
    const seen = { [WHERE[0]]: 0, [WHERE[1]]: 0, [WHERE[2]]: 0 };
    let slow = 0;
    for (let n = 0; n < KILLS; n++) {
      const where = WHERE[KILLS === 1 ? 1 : n % WHERE.length], word = "kept-" + randomBytes(3).toString("hex");
      const { end } = await s.turn(turn(say(word)));
      if (where === "после снимка") await t.must("points.save", { to: s.callsign });
      if (where === "посреди хода") {
        await s.hold();
      } else await s.history(end.seq);
      kill();
      fs.rmSync(s.cwd, { recursive: true, force: true });
      const had = await history();
      if (JSON.stringify(had).includes(word)) words.push(word);
      const at = Date.now();
      await install(true);
      await online();
      await t.wait("сессия снова ведёт разговор", async () => ["idle", "busy"].includes((await s.row())?.state));
      await s.idle();
      slow = Math.max(slow, Date.now() - at);
      const rows = (await t.must("fleet.list", { full: true })).sessions.filter((x) => x.serial === serial);
      if (rows.length !== 1 || rows[0].callsign !== s.callsign) throw new Failed(`сессия с номером ${serial}: ${rows.map((r) => r.callsign).join(", ") || "нет"}`);
      const ask = words.slice(-3), reply = await s.turn(turn(say(ask.map((w) => `{в контексте ${w}}`).join(" | "))));
      const gone = ask.filter((w) => !reply.has(w));
      if (gone.length) console.log(`  убийство ${n + 1}, ${where}: модель не знает ${gone.join(", ")}`);
      lost += gone.length;
      // двойник — второе место с тем же номером и то же сообщение, принятое дважды
      const { records } = await s.history(reply.end.seq), seqs = records.map((r) => r.seq), ids = records.filter((r) => r.kind === "in" && r.id).map((r) => r.id);
      twins += seqs.length - new Set(seqs).size + ids.length - new Set(ids).size;
      seen[where]++;
    }
    if (lost || twins) throw new Failed(`потерянных записей ${lost}, двойников ${twins} из ${KILLS} убийств`);
    return `${Object.entries(seen).filter(([, n]) => n).map(([w, n]) => `${w} — ${n}`).join(", ")}; самое долгое возвращение ${(slow / 1000).toFixed(1)} с`;
  });
}, { budgetMs: Math.max(210_000, KILLS * 60_000) });
