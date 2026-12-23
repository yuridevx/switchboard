// Постоянная корневая у проекта проверок. Единственная сессия проекта становится корневой сама, и убрать её нельзя: без постоянной ею стала бы
// первая же пробная. Список и проба выкладки зовут это до первой своей сессии; повтор ничего не меняет. Ходов у неё нет — токенов она не тратит.
const SEEN_MS = 20_000; // предел: строка открытой сессии легла в картину флота

/** У проекта project есть корневая; нет — открыта и назначена live-root на машине machine. must — запрос, отказ которого — ошибка. */
export async function rooted(must, { project, machine, key, model }) {
  const has = async () => (await must("people.list")).projects.some((p) => p.id === project && p.root);
  if (await has()) return;
  const name = `live-root-${project}`, callsign = `${name}@${machine}`;
  const row = async () => (await must("fleet.list", { project, q: name })).sessions.find((s) => s.callsign === callsign);
  const was = await row();
  if (!was) await must("session.open", { to: "@" + machine, mkdir: true, spec: { name, cwd: "~/sb-live-root", key, model, project, title: "Корневая проекта проверок" } });
  else if (["stopped", "failed"].includes(was.state)) await must("session.start", { to: callsign });
  for (const end = Date.now() + SEEN_MS; !["starting", "idle", "busy"].includes((await row())?.state); await new Promise((r) => setTimeout(r, 250)))
    if (Date.now() > end) throw new Error(`корневая проекта проверок ${callsign} не встала за ${SEEN_MS / 1000} с`);
  if (!(await has())) await must("project.set", { project, root: callsign });
}
