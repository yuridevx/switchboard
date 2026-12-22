// Соединение с провайдером через прокси SOCKS5 (RFC 1928, вход именем и паролем — RFC 1929). Имя хоста провайдера уходит прокси как есть:
// его адрес узнаёт прокси, машина имя не разрешает. В Node хода через SOCKS нет: сокет, срок, обрыв и рукопожатие — здесь.
import net from "node:net";
import { socksAddress } from "@sb/protocol";

/** Отказ прокси на просьбу соединить — словами его кода ответа (RFC 1928). */
const SOCKS_REPLY: Record<number, string> = {
  1: "сбой прокси", 2: "соединение запрещено правилами прокси", 3: "сеть недоступна", 4: "хост недоступен", 5: "в соединении отказано",
  6: "истёк срок соединения", 7: "команда не поддерживается", 8: "вид адреса не поддерживается",
};

/** Имя хоста провайдера байтами, как оно уходит прокси. Длиннее 255 байт прокси не примет — ошибка словами: хозяин соединения зовёт
 *  правило до того, как открыть сокет. */
export function socksName(host: string): Uint8Array {
  const name = new TextEncoder().encode(host);
  if (name.length > 255) throw new Error(`имя хоста ${host.slice(0, 40)}… длиннее 255 байт: прокси его не примет`);
  return name;
}

/** Соединение, по которому идёт рукопожатие: записать байты и взять ровно n байт ответа. Срок и обрыв ведёт хозяин соединения. */
export type SocksWire = { write(bytes: Uint8Array): void | Promise<void>; take(n: number): Promise<Uint8Array> };

/** Рукопожатие SOCKS5 (RFC 1928, вход именем и паролем — RFC 1929) на уже открытом соединении с прокси: после него соединение ведёт к
 *  host:port. Имя хоста уходит прокси как есть: адрес узнаёт прокси. proxy — адрес по правилу socksAddress.
 *  Прокси не принял вход или не соединил — ошибка словами; адреса прокси в словах нет: его называет хозяин
 *  соединения (proxyWord). */
export async function socksConnect(wire: SocksWire, proxy: string, host: string, port: number): Promise<void> {
  const text = new TextEncoder();
  const at = socksAddress(proxy), user = text.encode(at.user), pass = text.encode(at.pass), name = socksName(host);
  const bytes = (...parts: Array<number[] | Uint8Array>) => Uint8Array.from(parts.flatMap((p) => [...p]));
  // способы входа: без входа и, если записаны имя и пароль, именем и паролем
  await wire.write(bytes(user.length ? [5, 2, 0, 2] : [5, 1, 0]));
  const [ver, method] = await wire.take(2);
  if (ver !== 5) throw new Error("это не прокси SOCKS5");
  if (method === 2) {
    await wire.write(bytes([1, user.length], user, [pass.length], pass));
    if ((await wire.take(2))[1] !== 0) throw new Error("прокси не принял имя и пароль");
  } else if (method !== 0) throw new Error("прокси не принял ни один способ входа");
  await wire.write(bytes([5, 1, 0, 3, name.length], name, [port >> 8, port & 255]));
  const [v, rep, , atyp] = await wire.take(4);
  if (v !== 5) throw new Error("ответ прокси на просьбу соединить — не SOCKS5");
  if (rep !== 0) throw new Error(`прокси не соединил с ${host}:${port}: ${SOCKS_REPLY[rep!] ?? `код ${rep}`}`);
  if (atyp !== 1 && atyp !== 3 && atyp !== 4) throw new Error(`ответ прокси называет адрес неизвестного вида ${atyp}`);
  // адрес, с которого прокси вышел: дочитать и забыть
  await wire.take((atyp === 1 ? 4 : atyp === 4 ? 16 : (await wire.take(1))[0]!) + 2);
}

/** Сколько прокси даётся на соединение и рукопожатие — срок на всё, а не на тишину между байтами. */
export const SOCKS_MS = 30_000;

/** Сокет, соединённый через прокси с host:port. proxy — socks5://имя:пароль@хост:порт (правило адреса — socksAddress договора).
 *  Прокси не ответил за срок, не принял вход или не соединил — отказ словами. Срок — на всё рукопожатие, а не на тишину.
 *  signal — сигнал вызова: снят — рукопожатие обрывается. */
export async function tunnel(proxy: string, host: string, port: number, signal?: AbortSignal): Promise<net.Socket> {
  const at = socksAddress(proxy);
  // имя длиннее предела прокси не примет: отказ до соединения, сокет не открывается
  socksName(host);
  const sock = net.connect(at.port, at.host);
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
  const shake = () => socksConnect({ write: (bytes) => void sock.write(bytes), take }, proxy, host, port);
  return new Promise<net.Socket>((ok, fail) => {
    // сокет дальше живёт у запроса: слушатели и срок рукопожатия сняты в любом исходе — чужой простой его не трогает
    const done = () => (clearTimeout(late), sock.off("error", bad), sock.off("close", closed), signal?.removeEventListener("abort", cut));
    // вызов снят — рукопожатие обрывается сразу, срока не ждёт
    const cut = () => bad(new Error("вызов снят"));
    if (signal?.aborted) return void (sock.destroy(), fail(new Error("вызов снят")));
    signal?.addEventListener("abort", cut, { once: true });
    const bad = (e: Error) => (done(), sock.destroy(), fail(e));
    const closed = () => bad(new Error("прокси закрыл соединение"));
    const late = setTimeout(() => bad(new Error(`прокси не довёл соединение за ${SOCKS_MS / 1000} с`)), SOCKS_MS);
    sock.once("error", bad);
    sock.once("close", closed);
    sock.once("connect", () => shake().then(() => (done(), ok(sock)), bad));
  });
}
