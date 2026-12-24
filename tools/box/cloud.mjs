// Провайдер компьютеров для флота в коробке: двойник драйвера address — три просьбы POST {do: create | list | destroy} с ключом флота.
// Компьютер — папка на этом же диске и свои процессы: первая команда идёт в ней от обычного пользователя, приглашение — на её ввод, как у
// настоящего провайдера. Час компьютера двойник умеет отмотать: POST {do: "age", name} — провайдер считает его на час старше, и служба
// заказа усыпляет свободный сразу, а не через час.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { openPort } from "@sb/protocol";
import { killHolders, killTree } from "./holders.mjs";

/** Имя провайдера и его ключ — как их знает флот коробки. */
export const DRIVER = "cloud", TOKEN = "box-cloud-0000";
const HOUR = 3_600_000;

/** dir — папка компьютеров; fleet — имя флота; place(home) — положить программы харнесов, чтобы не качать; group(name) — группа процессов компьютера;
 *  env — окружение первой команды. Ответ — сервер; clear() снимает все компьютеры. */
export async function serve({ dir, fleet, place, group, env, log = () => {} }) {
  /** имя → процесс первой команды и час, когда компьютер создан */
  const up = new Map(), count = { create: 0, destroy: 0 };
  const homeOf = (name) => path.join(dir, name);
  const acts = {
    async create({ name, size, start }) {
      await up.get(name)?.gone;
      if (up.has(name)) return {};
      const home = homeOf(name), sb = path.join(home, ".switchboard2", fleet), own = group(name);
      fs.mkdirSync(sb, { recursive: true });
      place(sb);
      const out = fs.openSync(path.join(dir, name + ".log"), "a");
      const { SB_HOME: _s, ...clean } = env;
      const child = spawn("/bin/sh", ["-c", 'if [ -n "$0" ]; then echo $$ > "$0/cgroup.procs"; fi; exec /bin/sh -c "$1"', own ?? "", start.script], { cwd: home, detached: true, stdio: ["pipe", out, out], env: { ...clean, HOME: home } });
      child.stdin.end(start.input + "\n");
      up.set(name, { child, born: Date.now(), size });
      count.create++;
      return {};
    },
    list: () => ({ machines: [...up].map(([name, c]) => ({ name, alive: c.child.exitCode === null && c.child.signalCode === null, born: c.born })) }),
    // папку убирают, когда процессы компьютера вышли: живой дописал бы в неё, и следующий компьютер под этим именем встал бы на чужое
    async destroy({ name }) {
      const c = up.get(name);
      await (c && (c.gone ??= (async () => {
        await killTree(c.child.pid);
        await killHolders(path.join(homeOf(name), ".switchboard2", fleet));
        fs.rmSync(homeOf(name), { recursive: true });
        up.delete(name);
        count.destroy++;
      })()));
      return {};
    },
    // рычаги проверки
    age({ name }) {
      up.get(name).born -= HOUR;
      return {};
    },
    count: () => ({ ...count, up: [...up.keys()] }),
  };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const d of req) body += d;
    const say = (code, v) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return say(401, { why: "ключ не тот" });
    const a = JSON.parse(body);
    if (a.do !== "list") log(`${new Date().toISOString()} ${a.do} ${a.name ?? ""}`);
    try {
      say(200, await acts[a.do](a));
    } catch (e) {
      say(500, { why: e.message });
    }
  });
  // встаёт после машин, поэтому порт берёт сам и сразу держит: выбранный заранее успевала занять дверь машины
  await openPort(server, 0);
  return Object.assign(server, { clear: () => Promise.all([...up.keys()].map((name) => acts.destroy({ name }))) });
}
