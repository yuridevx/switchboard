// Соединение с провайдером через прокси SOCKS5 (RFC 1928, вход именем и паролем — RFC 1929). Имя хоста провайдера уходит прокси как есть:
// его адрес узнаёт прокси, машина имя не разрешает. В Node хода через SOCKS нет, поэтому рукопожатие — здесь: три обмена до первого байта запроса.
import net from "node:net";

/** Сколько прокси даётся на соединение и рукопожатие. */
export const SOCKS_MS = 30_000;

/** Отказ прокси на просьбу соединить — словами его кода ответа. */
const REPLY: Record<number, string> = {
  1: "сбой прокси", 2: "соединение запрещено правилами прокси", 3: "сеть недоступна", 4: "хост недоступен", 5: "в соединении отказано",
  6: "истёк срок соединения", 7: "команда не поддерживается", 8: "вид адреса не поддерживается",
};

/** Прокси словами журнала: хост и порт, без имени и пароля. */
export const proxyWord = (proxy: string) => new URL(proxy).host;

/** Сокет, соединённый через прокси с host:port. proxy — socks5://имя:пароль@хост:порт. Прокси не ответил, не принял вход или не соединил — отказ словами. */
export function tunnel(proxy: string, host: string, port: number): Promise<net.Socket> {
  const u = new URL(proxy), user = Buffer.from(decodeURIComponent(u.username)), pass = Buffer.from(decodeURIComponent(u.password));
  const sock = net.connect(Number(u.port) || 1080, u.hostname);
  /** ровно n байт ответа прокси */
  const take = (n: number) =>
    new Promise<Buffer>((ok) => {
      const read = () => {
        const b = sock.read(n) as Buffer | null;
        if (b) (sock.off("readable", read), ok(b));
      };
      sock.on("readable", read);
      read();
    });
  async function shake(): Promise<void> {
    // способы входа: без входа и, если записаны имя и пароль, именем и паролем
    sock.write(Buffer.from(user.length ? [5, 2, 0, 2] : [5, 1, 0]));
    const [ver, method] = await take(2);
    if (ver !== 5) throw new Error("это не прокси SOCKS5");
    if (method === 2) {
      sock.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]));
      if ((await take(2))[1] !== 0) throw new Error("прокси не принял имя и пароль");
    } else if (method !== 0) throw new Error("прокси не принял ни один способ входа");
    const name = Buffer.from(host);
    sock.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([port >> 8, port & 255])]));
    const [, rep, , atyp] = await take(4);
    if (rep !== 0) throw new Error(`прокси не соединил с ${host}:${port}: ${REPLY[rep!] ?? `код ${rep}`}`);
    // адрес, с которого прокси вышел: дочитать и забыть
    await take((atyp === 1 ? 4 : atyp === 4 ? 16 : (await take(1))[0]!) + 2);
  }
  return new Promise<net.Socket>((ok, fail) => {
    const bad = (e: Error) => (sock.destroy(), fail(e));
    const closed = () => bad(new Error("прокси закрыл соединение"));
    sock.setTimeout(SOCKS_MS, () => bad(new Error(`прокси не ответил за ${SOCKS_MS / 1000} с`)));
    sock.once("error", bad);
    sock.once("close", closed);
    sock.once("connect", () => shake().then(() => (sock.setTimeout(0), sock.off("error", bad), sock.off("close", closed), ok(sock)), bad));
  });
}
