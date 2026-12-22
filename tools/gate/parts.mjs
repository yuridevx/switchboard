// Части репозитория и кто кого зовёт — одно место: по нему правило импортов (gate.mjs) не пускает чужое, запуск проверки (tools/test/run.mjs)
// знает имена частей, а CI — что гонять запросу (tools/test/changed.mjs). Без зависимостей: читается до установки пакетов.

/** Части Switchboard и кого из своих каждая вправе звать. */
export const ALLOWED = {
  protocol: [],
  platform: ["protocol"],
  services: ["protocol", "platform"],
  host: ["protocol"],
  proxy: ["protocol"],
  web: ["protocol"],
  web2: ["protocol"],
};
/** Проект памяти: пакеты `@memory/<имя>` в папке memory/<имя> и кого из своих каждый вправе звать. */
export const MEMORY = { core: [], git: ["core"] };
/** Части Switchboard, которые берут пакеты памяти, и какие. */
export const MEMORY_USERS = { host: ["core", "git"], services: ["core"] };
/** Части проверки по порядку запуска. */
export const PARTS = [...Object.keys(ALLOWED), "memory", "tools", "keeper"];
