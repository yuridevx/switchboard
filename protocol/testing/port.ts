// Порт двери для теста, который сажает новый Host на порт прежнего. Прежний вышел, новый ещё не сел — в этот миг порт ничей, и его берёт дверь
// соседнего теста: в своём отрезке продукта (openPort) порт случаен, а полных прогонов на машине бывает несколько разом. Поэтому у каждого
// процесса тестов отрезок свой, по номеру процесса, — ниже отрезка продукта.
import { createServer } from "node:net";

const LOW = 10_000, EACH = 10, PROCESSES = 1_000;
let next = 0;

/** Свободный порт своего отрезка: по кругу, чтобы двери одного файла тестов не наследовали друг друга. */
export async function testPort(): Promise<number> {
  for (let left = EACH; left; left--) {
    const port = LOW + (process.pid % PROCESSES) * EACH + (next++ % EACH), server = createServer();
    const free = await new Promise<boolean>((done) => server.once("error", () => done(false)).listen(port, "127.0.0.1", () => done(true)));
    if (free) return new Promise((done) => server.close(() => done(port)));
  }
  throw new Error("порта для двери теста нет: весь отрезок этого процесса занят");
}
