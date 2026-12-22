// Порт двери для теста, который сажает новый Host на порт прежнего. Прежний вышел, новый ещё не сел — в этот миг порт ничей, и его берёт дверь
// соседнего теста: в своём отрезке продукта (openPort) порт случаен, а полных прогонов на машине бывает несколько разом. Поэтому у каждого
// процесса тестов отрезок свой, ниже отрезка продукта: первый порт отрезка процесс занимает и держит, пока жив, — двое на один не встанут.
import { createServer, type Server } from "node:net";

const LOW = 10_000, EACH = 10, PROCESSES = 1_000;
let next = 0, mine: Promise<number> | undefined;

/** Сервер на порту; занят — ничего. */
const held = (port: number) => new Promise<Server | undefined>((done) => {
  const server = createServer().once("error", () => done(undefined)).listen(port, "127.0.0.1", () => done(server));
});

/** Отрезок процесса — первый ничей, считая от его номера. Держит его сервер на первом порту; выйти процессу он не мешает. */
async function own(): Promise<number> {
  for (let i = 0; i < PROCESSES; i++) {
    const low = LOW + ((process.pid + i) % PROCESSES) * EACH, guard = await held(low);
    if (guard) return (guard.unref(), low);
  }
  throw new Error("порта для двери теста нет: заняты отрезки всех процессов");
}

/** Свободный порт своего отрезка: по кругу, чтобы двери одного файла тестов не наследовали друг друга. */
export async function testPort(): Promise<number> {
  const low = await (mine ??= own());
  for (let left = EACH; left; left--) {
    const port = low + 1 + (next++ % (EACH - 1)), server = await held(port);
    if (server) return new Promise((done) => server.close(() => done(port)));
  }
  throw new Error("порта для двери теста нет: весь отрезок этого процесса занят");
}
