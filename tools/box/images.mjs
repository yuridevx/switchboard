// Образы коробки на раннере CI: база истории и отдельное место. Издатель образов — внешний мир, а он не вход ворот слияния: 24 дек. 2026
// Docker Hub отказал словом 403, а образ места не собрался за предел заказа, и поезд встал дважды за ночь. Поэтому образы лежат одним архивом
// в кэше Actions, как программы машин: node tools/box/images.mjs <архив>. К издателю идёт только прогон, у которого образа нет, — сменилась версия
// базы или текст образа места; не вышло — красный этот шаг, со словами Podman, а не проверка мест. Здесь же поднимается база истории.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { IMAGE, imageTag } from "../../services/src/modules/hire/container.ts";

const HISTORY = "docker.io/clickhouse/clickhouse-server:26.10", SEAT = await imageTag();
const LIMIT_MS = 4 * 60_000; // предел одной команды: издатель отвечает и по две минуты
const file = process.argv[2], t0 = Date.now();
const say = (what) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} с · ${what}`);

function podman(args, input = "") {
  const r = spawnSync("podman", args, { input, stdio: ["pipe", "ignore", "inherit"], timeout: LIMIT_MS });
  if (r.status !== 0) throw new Error(`podman ${args.join(" ")}: ${r.error?.message ?? `код ${r.status}`}`);
}
const has = (tag) => spawnSync("podman", ["image", "exists", tag]).status === 0;

if (fs.existsSync(file)) {
  podman(["load", "-q", "-i", file]);
  say("образы взяты из кэша");
}
const missing = [HISTORY, SEAT].filter((tag) => !has(tag));
for (const tag of missing) {
  podman(...(tag === SEAT ? [["build", "-q", "-t", SEAT, "-"], IMAGE] : [["pull", "-q", HISTORY]]));
  say(`${tag} — от издателя`);
}
if (missing.length) {
  fs.rmSync(file, { force: true });
  podman(["save", "-q", "-m", "-o", file, HISTORY, SEAT]);
  say(`архив для кэша: ${(fs.statSync(file).size / 2 ** 20).toFixed(0)} МБ`);
}
podman(["run", "-d", "-p", "127.0.0.1:8123:8123", "-e", "CLICKHOUSE_PASSWORD=box", HISTORY]);
say("база истории пущена");
