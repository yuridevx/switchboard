// Соединение с провайдером через прокси SOCKS5 (RFC 1928, вход именем и паролем — RFC 1929). Имя хоста провайдера уходит прокси как есть:
// его адрес узнаёт прокси, машина имя не разрешает. В Node хода через SOCKS нет: сокет, срок и обрыв — здесь, само рукопожатие — правило договора.
import net from "node:net";
import { socksAddress, socksConnect, socksName } from "@sb/protocol";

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
  // рукопожатие — правило договора: одно у посредника и у службы ключей; здесь — только сокет, срок и обрыв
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
