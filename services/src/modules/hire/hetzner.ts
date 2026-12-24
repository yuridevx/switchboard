// Драйвер hetzner — сервер Hetzner Cloud. Ключ видит весь проект Hetzner, а в нём стоят и постоянные серверы: свой — только тот, у кого метка этого
// флота, и смотрят её в самом ответе, а не фильтром запроса — потерянный фильтр отдал бы все, и сверка сочла бы их лишними. Сервер платится, пока не
// удалён, хоть и выключен; начатый час — целиком. Адрес IPv4 живёт отдельно и платится сам: удалить его вместе с сервером просят до удаления.
import { type HireHetzner, READ_MS, Refusal, z } from "@sb/protocol";
import type { Driver } from "./driver.ts";
import { DO_MS, http, type Net } from "./http.ts";

const API = "https://api.hetzner.cloud/v1", FLEET = "sb2.fleet", MACHINE = "sb2.machine";
const Page = z.object({
  servers: z.array(z.object({ id: z.number(), status: z.string(), created: z.string(), labels: z.record(z.string(), z.string()), public_net: z.object({ ipv4: z.object({ id: z.number().nullish() }).nullable() }) })),
  meta: z.object({ pagination: z.object({ next_page: z.number().nullable() }) }),
});
type Server = z.infer<typeof Page>["servers"][number];

/** Первый запуск, от root: вход по ssh закрыт, команда флота идёт от обычного пользователя в своей группе процессов — её корень пуст, счёт памяти у
 *  сессий есть. Приглашение — вводом из файла root. После перезагрузки не запускается: сервер без связи служба заказа меняет на новый. */
export const boot = (script: string, input: string) => `#!/bin/bash
set -eu
systemctl disable --now ssh.socket ssh.service || true
command -v git >/dev/null || { apt-get update && apt-get install -y --no-install-recommends git; }
useradd -m -s /bin/bash sb
install -d /sb2
cat > /sb2/script <<'SCRIPT'
${script}
SCRIPT
(umask 077; cat > /sb2/input) <<'INPUT'
${input}
INPUT
systemd-run --unit sb2 --uid sb --gid sb -p WorkingDirectory=/home/sb -p Delegate=yes -p DelegateSubgroup=main -p StandardInput=file:/sb2/input /bin/bash /sb2/script
`;

/** Серверы этого флота — со всех страниц: неполный список счёл бы живых умершими. */
async function own(c: Net, def: HireHetzner): Promise<Server[]> {
  const all: Server[] = [];
  for (let page: number | null = 1; page; ) {
    const got = Page.safeParse(await http(c, def.key, "GET", `${API}/servers?per_page=50&page=${page}`, READ_MS));
    if (!got.success) throw new Refusal("provider", "Hetzner ответил не списком серверов");
    all.push(...got.data.servers);
    page = got.data.meta.pagination.next_page;
  }
  return all.filter((s) => s.labels[FLEET] === c.fleet && s.labels[MACHINE]);
}

export const hetzner: Driver<HireHetzner> = {
  async create(c, def, { name, size, start }) {
    await http(c, def.key, "POST", `${API}/servers`, DO_MS, {
      name: `sb2-${c.fleet}-${name}`, server_type: size, location: def.location, image: "ubuntu-24.04", labels: { [FLEET]: c.fleet, [MACHINE]: name },
      public_net: { enable_ipv4: true, enable_ipv6: false }, user_data: boot(start.script, start.input),
    });
  },
  list: async (c, def) => (await own(c, def)).map((s) => ({ name: s.labels[MACHINE]!, alive: !["off", "stopping", "deleting"].includes(s.status), born: Date.parse(s.created) })),
  async destroy(c, def, name) {
    for (const s of (await own(c, def)).filter((x) => x.labels[MACHINE] === name && x.status !== "deleting")) {
      const ip = s.public_net.ipv4?.id;
      if (ip) await http(c, def.key, "PUT", `${API}/primary_ips/${ip}`, DO_MS, { auto_delete: true }, true);
      await http(c, def.key, "DELETE", `${API}/servers/${s.id}`, DO_MS, undefined, true);
    }
  },
};
