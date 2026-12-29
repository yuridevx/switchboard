// Очереди по имени: работы одной очереди идут по одной, в порядке просьб; отказ одной следующую не держит.
export type Queues = {
  /** Работа — в очередь what. key — просьба: такая же, ещё не начатая, уже ждёт — ответ один на обеих. */
  inLine<T>(what: string, work: () => T | Promise<T>, key?: string): Promise<T>;
  /** Начатые и ждущие работы кончены. */
  settled(): Promise<void>;
};

export function queues(): Queues {
  const lines = new Map<string, { tail: Promise<void>; waits: Map<string, Promise<unknown>> }>();
  return {
    inLine<T>(what: string, work: () => T | Promise<T>, key?: string): Promise<T> {
      const line = lines.get(what) ?? lines.set(what, { tail: Promise.resolve(), waits: new Map() }).get(what)!;
      const waits = key === undefined ? undefined : line.waits.get(key);
      if (waits) return waits as Promise<T>;
      const answer = line.tail.then(() => (key !== undefined && line.waits.delete(key), work()));
      if (key !== undefined) line.waits.set(key, answer);
      // ответа очередь не держит, а кончилась — её нет
      const tail = (line.tail = answer.then(() => {}, () => {}).then(() => void (line.tail === tail && lines.delete(what))));
      return answer;
    },
    settled: async () => void (await Promise.all([...lines.values()].map((l) => l.tail))),
  };
}
