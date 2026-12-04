// Команда с пределом: вывод, код выхода и время. Предел вышел — снимается всё дерево процессов, в выводе «предел вышел».
// На Windows `timeout` и kill снимают только обёртку — дерево снимает taskkill; на Linux и macOS команда идёт своей группой процессов,
// снимается группа: иначе внук (go test → файл теста → его процессы) живёт дальше и держит вывод, а команда не кончается.
import { spawn, spawnSync } from "node:child_process";

const win = process.platform === "win32";

/** cmd с args в папке cwd; env — добавка к окружению; limitMs — предел; live — получает каждую строку вывода по ходу команды.
 *  Ответ: { code, out, ms }; цвета из вывода убраны. */
export function run(cmd, args, cwd, { env = {}, limitMs, live }) {
  return new Promise((res) => {
    const t0 = Date.now();
    const child = spawn(cmd, args, { cwd, shell: true, detached: !win, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
    let out = "";
    // у каждого потока свой неполный хвост строки: строки двух потоков не склеиваются
    const rests = [];
    for (const stream of [child.stdout, child.stderr]) {
      let rest = "";
      rests.push(() => rest);
      stream.on("data", (d) => {
        out += d;
        if (!live) return;
        const lines = (rest + d).split("\n");
        rest = lines.pop();
        for (const l of lines) live(l);
      });
    }
    const timer = setTimeout(() => {
      if (win) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
      else process.kill(-child.pid, "SIGKILL");
      out += "\nпредел вышел";
    }, limitMs);
    // цвета вывода в счёт не идут: в CI vitest красит числа
    child.on("close", (code) => {
      clearTimeout(timer);
      if (live) for (const rest of rests) if (rest()) live(rest());
      res({ code, out: out.replace(/\x1b\[[0-9;]*m/g, ""), ms: Date.now() - t0 });
    });
  });
}
