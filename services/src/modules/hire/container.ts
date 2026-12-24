// Драйвер container — отдельное место в контейнере на своей машине флота: заводит его Keeper этой машины скриптом. Денег не стоит. Podman, а не
// Docker: право на Docker — это root на всей машине, а Podman работает от того же обычного пользователя, что и служба, и другого не видит. Ставят его
// на машину один раз: podman, crun, catatonit, uidmap. Имя контейнера и метки — от флота и имени компьютера: на одной машине уживаются два флота.
import { errFields, type HireContainer, HIRE, newId, READ_MS, Refusal, sha256hex, shellRun } from "@sb/protocol";
import { relay } from "../../machine.ts";
import type { Computer, Driver } from "./driver.ts";
import type { Net } from "./http.ts";

/** Образ места: система с git; служба машины приходит первым запуском. Метка образа — от этого текста: сменился текст — соберётся новый. */
export const IMAGE = `FROM docker.io/library/ubuntu:24.04
RUN (apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl) >/dev/null && rm -rf /var/lib/apt/lists/* && useradd -m -s /bin/bash sb
ENTRYPOINT ["sh", "/sb2/entry"]
`;
export const imageTag = async () => `sb2-seat:${(await sha256hex(IMAGE)).slice(0, 12)}`;
/** Первый процесс — от root самого контейнера, на машине это тот же обычный пользователь: службе нужны права на группы процессов, а сессии в режиме «разрешено всё» под root не идут. Из корня групп уходят все
 *  процессы, вместе с первым: иначе ядро не включит в нём счёт памяти. Свои файлы, и приглашение с ними, он стирает, прочитав. */
const ENTRY = `set -eu
mkdir /sys/fs/cgroup/main
for p in $(cat /sys/fs/cgroup/cgroup.procs); do echo "$p" > /sys/fs/cgroup/main/cgroup.procs || true; done
chown -R sb /sys/fs/cgroup
script=$(cat /sb2/script) input=$(cat /sb2/input)
rm -r /sb2
cd /home/sb
printf '%s\\n' "$input" | setpriv --reuid sb --regid sb --init-groups env HOME=/home/sb USER=sb sh -c "$script"
`;

/** Ждать создания: первый образ собирается около минуты. Не успел — сборка идёт дальше, и следующий заказ возьмёт готовый. */
const CREATE_S = 100;
const boxOf = (fleet: string, name: string) => `sb2-${fleet}-${name}`;

/** Скрипт на машине драйвера: ответ — его вывод. Не дошёл или не кончил — timeout: сделано ли, неизвестно; Podman отказал — provider. */
async function run(c: Net, def: HireContainer, script: string, wait: number, stdin?: string): Promise<string> {
  const silent = (why: string) => new Refusal("timeout", `машина ${def.machine} с контейнерами: ${why}`);
  const got = shellRun.output.parse(await relay(c, c.fleet, newId("t"), HIRE, { type: shellRun.name, to: `@${def.machine}`, shell: "bash", script, wait, timeout: 600, ...(stdin === undefined ? {} : { stdin }) })
    .catch((e: unknown) => { throw silent(errFields(e).why ?? String(e)); }));
  if (got.state !== "done" && got.state !== "failed") throw silent(got.state === "running" ? `Podman не уложился в ${wait} с — закажите снова` : `скрипт не кончил, ${got.state}`);
  if (got.code !== 0) throw new Refusal("provider", `Podman на ${def.machine} отказал: ${(got.out ?? got.state).trim().slice(-300)}`);
  return got.out ?? "";
}

export const container: Driver<HireContainer> = {
  async create(c, def, { name, size, start }) {
    const { cpu, ram } = def.sizes[size]!, box = boxOf(c.fleet, name), image = await imageTag();
    await run(c, def, [
      "set -eu",
      `[ "$(podman inspect -f '{{.State.Running}}' ${box} 2>/dev/null)" = true ] && exit 0`,
      `podman ps -aq --filter 'name=^${box}$' | xargs -r podman rm -fv >/dev/null`,
      'd=$(mktemp -d); trap \'rm -r "$d"\' EXIT',
      `podman image inspect ${image} >/dev/null 2>&1 || podman build -q -t ${image} -f - "$d" >/dev/null <<'IMAGE'\n${IMAGE}IMAGE`,
      // приглашение — вводом и файлом: ни список процессов, ни podman inspect его не покажут; контейнер стирает файл, прочитав
      'cat > "$d/input"', `cat > "$d/script" <<'SCRIPT'\n${start.script}\nSCRIPT`, `cat > "$d/entry" <<'ENTRY'\n${ENTRY}ENTRY`,
      `podman create --init --name ${box} --label sb2.fleet=${c.fleet} --label sb2.machine=${name} --cpus ${cpu} --memory ${ram}g --memory-swap ${ram}g --security-opt unmask=/sys/fs/cgroup --security-opt seccomp=unconfined${def.loopback ? " --network pasta:-T,auto" : ""} ${image} >/dev/null`,
      `podman cp "$d" ${box}:/sb2`, `podman start ${box} >/dev/null`,
    ].join("\n"), CREATE_S, start.input);
  },
  async list(c, def) {
    const out = await run(c, def, `podman ps -aq --filter label=sb2.fleet=${c.fleet} | xargs -r podman inspect -f '{{index .Config.Labels "sb2.machine"}} {{.State.Running}} {{json .Created}}'`, READ_MS / 1000);
    return out.trim().split("\n").filter(Boolean).map((line): Computer => {
      const [name, alive, born] = line.split(" ");
      return { name: name!, alive: alive === "true", born: Date.parse(JSON.parse(born!) as string) };
    });
  },
  async destroy(c, def, name) {
    await run(c, def, `podman ps -aq --filter 'name=^${boxOf(c.fleet, name)}$' | xargs -r podman rm -fv >/dev/null`, 60);
  },
};
