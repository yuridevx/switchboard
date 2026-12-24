// Снять процессы машины с компьютера. Host и процессы сессий живут у держателей и службу машины переживают:
// их снимает тот, кто убирает машину, — коробка при снятии и проверка «установка службы машины» за собой.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const win = process.platform === "win32", GONE_MS = 10_000; // предел выхода снятого процесса

/** Жив ли процесс с этим номером; отрицательный — жив ли кто-то в группе. */
export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // процесс есть, но чужой — тоже жив
    return e.code === "EPERM";
  }
}

/** Снять процесс вместе с потомками и дождаться, пока вышли. */
export async function killTree(pid) {
  const all = win ? pid : -pid;
  try {
    if (win) execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(all, "SIGKILL");
  } catch {
    // процесса уже нет
  }
  for (const end = Date.now() + GONE_MS; alive(all); await sleep(20)) if (Date.now() > end) throw new Error(`процесс ${pid} снят, но за ${GONE_MS / 1000} с не вышел`);
}

/** Снять всё, что у держателей машины: home — её папка флота, держатели записаны в procs/. Держатель уходит вместе с программой: оставшись, он
 *  дописывал бы журнал машины, и папка, которую под ним убирают, появлялась снова. Запись старше загрузки компьютера не трогаем: её процессы
 *  кончились вместе с прежней загрузкой, а номер мог достаться чужому. */
export async function killHolders(home) {
  const procs = path.join(home, "procs"), booted = Date.now() - os.uptime() * 1000;
  const live = () => (fs.existsSync(procs) ? fs.readdirSync(procs) : []).filter((n) => n.endsWith(".json")).flatMap((f) => {
    try { if (fs.statSync(path.join(procs, f)).mtimeMs < booted) return []; const { holder, pid } = JSON.parse(fs.readFileSync(path.join(procs, f), "utf8")); return [holder, pid].filter((x) => x && alive(x)); } catch { return []; /* файл держателя дописывают */ }
  });
  for (let held; (held = live()).length;) await Promise.all(held.map(killTree));
}
