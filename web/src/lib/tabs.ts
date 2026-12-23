// Вкладки одного браузера: устройство у них одно, а экраны разные. Браузер сам знает, какая вкладка жива: закрытая или упавшая отпускает всё, что держала.

/** Держать имя, пока экран открыт. Ответ — отпустить: true — в этом браузере его больше никто не держит. */
export function holding(name: string): () => Promise<boolean> {
  let free!: () => void;
  const until = new Promise<void>((r) => (free = r)), held = navigator.locks.request(name, { mode: "shared" }, () => until);
  return async () => {
    free();
    await held;
    const { held: now = [], pending = [] } = await navigator.locks.query();
    return ![...now, ...pending].some((l) => l.name === name);
  };
}
