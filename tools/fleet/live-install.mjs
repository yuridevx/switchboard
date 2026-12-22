// Живая проверка «установка службы машины»: node tools/fleet/live-install.mjs [флот] [устройство]
// Машина ставится так, как её ставит человек: keeper install с приглашением — служба ОС этого флота; сборку Host служба берёт из каталога сама.
// Служба, сменённая при живой сессии, сессию не трогает. Снимается так же: keeper uninstall файлом из папки флота — служба, процессы флота и папка; снятая машина сама уходит из списка флота —
// её пропуск отзывает себя, имя свободно; после снятия машина ставится снова.
// Ставит службу в ОС этого компьютера, поэтому идёт только по SB2_INSTALL=1 (раннер CI) и только на флоте в коробке.
// На Windows служба работает под текущим пользователем: его пароль — SB2_INSTALL_PASSWORD, службе он уходит строкой stdin.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { place } from "../box/programs.mjs";
import { fleetEnv } from "../dev.mjs";
import { check, Failed, local, root } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

await check(async (t) => {
  if (!local() || process.env.SB2_INSTALL !== "1") throw new Failed("проверка ставит службу в ОС: только флот в коробке и SB2_INSTALL=1");
  const win = process.platform === "win32";
  const machine = "svc" + t.tag;
  const build = (await t.must("builds.list", {})).stable;
  const keeper = path.join(root, "dist/builds", String(build), win ? "keeper-windows-amd64.exe" : "keeper-linux-amd64");
  const home = path.join(os.homedir(), ".switchboard2", t.fleet);
  /** keeper с аргументами и строками stdin; ответ — код выхода и вывод. Ждём выхода самого процесса. */
  const run = (args, lines = [], file = keeper) => new Promise((done, fail) => {
    const child = spawn(file, args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", fail);
    child.on("close", (code) => done({ code, out: out.trim() }));
    child.stdin.end(lines.map((l) => l + "\n").join(""));
  });

  const placed = path.join(home, win ? "keeper.exe" : "keeper");
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
  /** Процессы флота по записям папки флота: процесс и его держатель. */
  const held = () => {
    const procs = path.join(home, "procs");
    return (fs.existsSync(procs) ? fs.readdirSync(procs) : []).filter((n) => n.endsWith(".json"))
      .flatMap((n) => { const r = JSON.parse(fs.readFileSync(path.join(procs, n), "utf8")); return [r.pid, r.holder]; });
  };
  const invite = await t.must("invite", { addr: "@" + machine });
  const again = await t.must("invite", { addr: "@" + machine + "b" });
  // убрать за собой при любом исходе: пропуска — с ними флот убирает и строки машин; машину с компьютера — только поставленную этим прогоном
  let installed = false;
  t.defer(`служба и машина ${machine}`, async (go) => {
    const r = installed ? await run(["uninstall", "--name", t.fleet], [], fs.existsSync(placed) ? placed : keeper) : { code: 0 };
    const revoked = [await go("revoke", { kid: again.kid }), await go("revoke", { kid: invite.kid })];
    if (r.code !== 0) throw new Failed(`машина не снята: ${r.out.split("\n").at(-1)}`);
    // отказ отзыва обвязка читает из ответа уборки
    return revoked.find((x) => x && x.ok === false && x.error !== "not_found") ?? revoked[1];
  });

  await t.step("keeper install принял приглашение и поставил службу ОС", async () => {
    if (win && !process.env.SB2_INSTALL_PASSWORD) throw new Failed("на Windows нужен SB2_INSTALL_PASSWORD — пароль пользователя службы");
    if (win) {
      // неверный пароль — отказ до приёма приглашения: то же приглашение ниже принимается
      const bad = await run(["install", "--base", fleetEnv.SB2_BASE], [invite.invite, process.env.SB2_INSTALL_PASSWORD + "-не-тот"]);
      if (bad.code === 0 || !bad.out.includes("не принят ОС") || fs.existsSync(home)) throw new Failed(`неверный пароль: код ${bad.code}, папка флота ${fs.existsSync(home)}: ${bad.out.split("\n").at(-1)}`);
    }
    const r = await run(["install", "--base", fleetEnv.SB2_BASE], [invite.invite, ...(win ? [process.env.SB2_INSTALL_PASSWORD] : [])]);
    if (r.code !== 0) throw new Failed(`код ${r.code}: ${r.out.split("\n").at(-1)}`);
    installed = true;
    return `служба switchboard2-keeper-${t.fleet}, папка флота ~/.switchboard2/${t.fleet}`;
  });

  await t.step("машина на связи: служба взяла сборку каталога и подняла Host", async () => {
    let last = "строки машины нет";
    const seen = await t.wait(`${machine}: на связи, Host сборки ${build} запущен`, async () => {
      const row = (await t.must("fleet.list", {})).machines.find((m) => m.name === machine);
      // машина ещё не на связи — службу не спрашиваем; пока Host не поднят, запрос к службе отказывает: это «ещё нет», а не сбой
      const r = row?.online ? await t.call("keeper.state", { to: `.keeper@${machine}` }) : null;
      const k = r?.ok ? r.result : null;
      last = `на связи ${row?.online ?? "нет строки"}, Host ${k?.host?.build} (${k?.host?.state}${k?.host?.why ? ": " + k.host.why : ""})${r && !r.ok ? `, служба: ${r.error}` : ""}`;
      return k?.host.build === build && k.host.state === "running" && { row, k };
    }, () => last);
    return `${machine}: ${seen.row.os}, служба ${seen.k.build}, Host ${seen.k.host.build}`;
  });

  // репозиторий кусочков коробки есть только на её диске: клон сведён с адреса file:// — служба ОС ходила к двойнику, а не в сеть
  await t.step("кусочки профилей машина клонировала с двойника GitHub коробки", async () => {
    let last = "клона нет";
    const repo = await t.wait(`${machine}: клон кусочков сведён`, async () => {
      const r = (await t.must("profile.list", { to: "@" + machine })).repos?.[0];
      last = r ? `${r.repo}: ${r.state}${r.error ? " — " + r.error.split("\n").at(-1) : ""}` : "клона нет";
      return r?.state === "ok" && r;
    }, () => last);
    const url = await t.node(machine, `const { execFileSync } = await import("node:child_process");process.stdout.write(execFileSync("git", ["-C", ${JSON.stringify(repo.dir)}, "ls-remote", "--get-url"]).toString().trim())`);
    if (!url.startsWith("file://")) throw new Failed(`адрес клона: ${url}`);
    return `${repo.repo} ← ${url}`;
  });

  await t.step("скрипт на поставленной машине выполняется", async () => {
    const out = await t.node(machine, `console.log("sb2-" + ${JSON.stringify(t.tag)}, process.env.SB_MACHINE)`);
    if (!out.includes("sb2-" + t.tag)) throw new Failed(`вывод: ${out.slice(0, 80)}`);
    return out.trim();
  });

  // чьё: договор «Машины и места», раздел 3, эталон 13. Программы живут со счётом памяти в своём юните, а не в группе службы: в группу со счётом
  // systemd новую службу не поставил бы и поднимал бы без конца
  if (!win) await t.step("служба сменилась при живой сессии: снова на связи, процессы Host и сессии те же, память их групп считается", async () => {
    const s = await t.session({ name: "kept", machine });
    const unit = `switchboard2-keeper-${t.fleet}.service`, ctl = (...args) => execFileSync("systemctl", ["--user", ...args], { encoding: "utf8" }).trim();
    const pids = () => Object.fromEntries(fs.readdirSync(path.join(home, "procs")).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(fs.readFileSync(path.join(home, "procs", n), "utf8"))).map((r) => [r.id, r.pid]));
    const main = () => ctl("show", "--property=MainPID", "--value", unit), before = pids(), was = main();
    if (Object.keys(before).length < 3) throw new Failed(`до смены службы записей о процессах: ${Object.keys(before).join(", ")}`);
    ctl("kill", "--signal=KILL", "--kill-whom=main", unit);
    let last = "";
    await t.wait(`${machine}: новая служба на связи`, async () => {
      const now = main(), r = now !== "0" && now !== was ? await t.call("keeper.state", { to: `.keeper@${machine}` }) : null;
      last = `служба ${ctl("show", "--property=ActiveState,SubState,Result", "--value", unit).split("\n").join(" ")}, Host ${r?.result?.host?.state ?? r?.error ?? "не спрошен"}`;
      return r?.ok && r.result.host.state === "running";
      // не встала — причину знает только systemd: его строки о службе идут в отказ
    }, () => `${last}\n${execFileSync("sh", ["-c", `systemctl --version | head -1; systemctl --user show -p Result,ExecMainStatus,NRestarts,ControlGroup,Delegate,DelegateControllers ${unit} switchboard2-places-${t.fleet}.service; journalctl --user -u ${unit} -u switchboard2-places-${t.fleet}.service -n 25 --no-pager -o short-monotonic`], { encoding: "utf8" })}`);
    const after = pids(), other = Object.keys(before).filter((id) => after[id] !== before[id] || !alive(before[id]));
    if (other.length) throw new Failed(`процессы сменились: ${other.map((id) => `${id} ${before[id]} → ${after[id]}`).join(", ")}`);
    const reply = await s.ended(await s.send(turn(say("тут"))));
    if (reply.end.stop !== "done") throw new Failed(`ход после смены службы кончился не ответом — ${reply.end.stop}`);
    const bare = fs.readdirSync(path.join(home, "journal")).flatMap((n) => fs.readFileSync(path.join(home, "journal", n), "utf8").split("\n")).filter((l) => l.includes('"group_bare"'));
    if (bare.length) throw new Failed(`счёта нет: ${bare[0]}`);
    const peaks = Object.entries(after).map(([id, pid]) => [id, Number(fs.readFileSync(path.join("/sys/fs/cgroup", /^0::(.*)$/m.exec(fs.readFileSync(`/proc/${pid}/cgroup`, "utf8"))[1], "memory.peak"), "utf8"))]);
    if (peaks.some(([, b]) => !b)) throw new Failed(`счёта нет: ${JSON.stringify(peaks)}`);
    return `служба ${was} → ${main()}, процессов ${Object.keys(after).length} — те же; пик памяти, МБ: ${peaks.map(([id, b]) => `${id} ${Math.round(b / 2 ** 20)}`).join(", ")}`;
  });

  await t.step("повтор установки поверх стоящей службы отказан, приглашение цело", async () => {
    const r = await run(["install", "--base", fleetEnv.SB2_BASE], [again.invite, ...(win ? [process.env.SB2_INSTALL_PASSWORD] : [])]);
    if (r.code === 0 || !r.out.includes("уже стоит")) throw new Failed(`код ${r.code}: ${r.out.split("\n").at(-1)}`);
    return r.out.split("\n").at(-1);
  });

  await t.step("keeper uninstall снял машину: процессов флота 0, папки флота нет, в списке флота её нет, имя свободно", async () => {
    const pids = held();
    const rows = async () => (await t.must("fleet.list", {})).machines.map((m) => m.name);
    const before = await rows();
    const secret = fs.readFileSync(path.join(home, "machine.key"), "utf8").trim().split(":")[2];
    if (!before.includes(machine)) throw new Failed(`до снятия машины ${machine} нет в списке флота`);
    if (pids.length < 2) throw new Failed(`до снятия записей о процессах: ${pids.length / 2}`);
    const r = await run(["uninstall", "--name", t.fleet], [], placed);
    if (r.code !== 0) throw new Failed(`код ${r.code}: ${r.out.split("\n").at(-1)}`);
    const left = pids.filter(alive);
    if (left.length || fs.existsSync(home)) throw new Failed(`живых процессов ${left.length} (${left.join(", ")}), папка флота ${fs.existsSync(home) ? "осталась" : "удалена"}`);
    const places = win ? "" : execFileSync("systemctl", ["--user", "show", "--property=LoadState,ActiveState", "--value", `switchboard2-places-${t.fleet}.service`], { encoding: "utf8" }).trim().split("\n").join(" ");
    if (!win && places !== "not-found inactive") throw new Failed(`юнит мест после снятия: ${places}`);
    if (!r.out.includes("данными Host")) throw new Failed(`вывод не называет цену снятия: ${r.out}`);
    if (win && !r.out.includes("ОС удалит его при перезагрузке")) throw new Failed(`работающий файл не отдан ОС на удаление: ${r.out}`);
    installed = false;
    // уход из списка — делом снятия, без отзыва руками: запись машины ушла, её пропуска нет, имя принимает новое приглашение
    const after = await rows();
    if (!r.out.includes(`машина ${machine} ушла из списка флота`) || after.includes(machine) || after.length !== before.length - 1) throw new Failed(`записей машин ${before.length} → ${after.length}, ${machine} в списке: ${after.includes(machine)}; вывод: ${r.out}`);
    if (!secret || r.out.includes(secret)) throw new Failed("вывод снятия несёт секрет");
    const gone = await t.call("passes", { kids: [invite.kid] });
    if (!gone.ok || gone.result.passes.length) throw new Failed(`пропуск снятой машины жив: ${JSON.stringify(gone).slice(0, 200)}`);
    const free = await t.must("invite", { addr: "@" + machine });
    t.defer(`приглашение ${free.kid}`, (go) => go("revoke", { kid: free.kid }));
    return `остановлено процессов ${pids.length}, папки нет, записей машин ${before.length} → ${after.length}, имя ${machine} свободно`;
  });

  await t.step("после снятия машина ставится снова — тем приглашением, которому отказал повтор", async () => {
    // доставку программ планом показала первая установка: второй они лежат готовыми. На Windows папка флота и коробка на разных дисках — ссылок нет
    if (!win) (fs.mkdirSync(home, { recursive: true, mode: 0o700 }), place(process.env.SB2_BOX_PROGRAMS, home));
    const r = await run(["install", "--base", fleetEnv.SB2_BASE], [again.invite, ...(win ? [process.env.SB2_INSTALL_PASSWORD] : [])]);
    if (r.code !== 0) throw new Failed(`код ${r.code}: ${r.out.split("\n").at(-1)}`);
    installed = true;
    await t.wait(`${machine}b на связи`, async () => (await t.must("fleet.list", {})).machines.find((m) => m.name === machine + "b")?.online);
    return `${machine}b на связи`;
  });
});
