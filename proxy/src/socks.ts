// Соединение с провайдером через прокси SOCKS5 (RFC 1928, вход именем и паролем — RFC 1929). Имя хоста провайдера уходит прокси как есть:
// его адрес узнаёт прокси, машина имя не разрешает. В Node хода через SOCKS нет, поэтому рукопожатие — здесь: три обмена до первого байта запроса.
import net from "node:net";
import { socksAddress } from "@sb/protocol";

/** Сколько прокси даётся на соединение и рукопожатие — срок на всё, а не на тишину между байтами. */
export const SOCKS_MS = 30_000;

/** Отказ прокси на просьбу соединить — словами его кода ответа. */
const REPLY: Record<number, string> = {
  1: "сбой прокси", 2: "соединение запрещено правилами прокси", 3: "сеть недоступна", 4: "хост недоступен", 5: "в соединении отказано",
  6: "истёк срок соединения", 7: "команда не поддерживается", 8: "вид адреса не поддерживается",
};

/** Прокси словами журнала: хост и порт, без имени и пароля. */
export const proxyWord = (proxy: string) => new URL(proxy).host;

/** Сокет, соединённый через прокси с host:port. proxy — socks5://имя:пароль@хост:порт (правило адреса — socksAddress договора).
 *  Прокси не ответил за срок, не принял вход или не соединил — отказ словами. Срок — на всё рукопожатие, а не на тишину.
 *  signal — сигнал вызова: снят — рукопожатие обрывается. */
export async function tunnel(proxy: string, host: string, port: number, signal?: AbortSignal): Promise<net.Socket> {
  const at = socksAddress(proxy), user = Buffer.from(at.user), pass = Buffer.from(at.pass), name = Buffer.from(host);
  if (name.length > 255) throw new Error(`имя хоста ${host.slice(0, 40)}… длиннее 255 байт: прокси его не примет`);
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
  async function shake(): Promise<void> {
    // способы входа: без входа и, если записаны имя и пароль, именем и паролем
    sock.write(Buffer.from(user.length ? [5, 2, 0, 2] : [5, 1, 0]));
    const [ver, method] = await take(2);
    if (ver !== 5) throw new Error("это не прокси SOCKS5");
    if (method === 2) {
      sock.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]));
      if ((await take(2))[1] !== 0) throw new Error("прокси не принял имя и пароль");
    } else if (method !== 0) throw new Error("прокси не принял ни один способ входа");
    sock.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([port >> 8, port & 255])]));
    const [v, rep, , atyp] = await take(4);
    if (v !== 5) throw new Error("ответ прокси на просьбу соединить — не SOCKS5");
    if (rep !== 0) throw new Error(`прокси не соединил с ${host}:${port}: ${REPLY[rep!] ?? `код ${rep}`}`);
    if (atyp !== 1 && atyp !== 3 && atyp !== 4) throw new Error(`ответ прокси называет адрес неизвестного вида ${atyp}`);
    // адрес, с которого прокси вышел: дочитать и забыть
    await take((atyp === 1 ? 4 : atyp === 4 ? 16 : (await take(1))[0]!) + 2);
  }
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
