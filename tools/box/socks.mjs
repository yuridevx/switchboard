// Прокси SOCKS5 для флота в коробке: двойник статического прокси аккаунта. Принимает вход именем и паролем, соединяет с названным адресом
// и пишет строку на каждое соединение (ask — первая строка запроса, когда он идёт без защиты: по ней видно, чей это запрос и о чём) — по ним живая проверка видит, что вызов аккаунта прошёл через прокси, а не мимо.
import net from "node:net";

/** Имя и пароль, которые принимает двойник. */
export const USER = "box", PASS = "box-proxy-secret";

export function serve(port, log = () => {}) {
  const server = net.createServer((sock) => {
    /** ровно n байт от клиента */
    const take = (n) =>
      new Promise((ok) => {
        const read = () => {
          const b = sock.read(n);
          if (b) (sock.off("readable", read), ok(b));
        };
        sock.on("readable", read);
        read();
      });
    sock.on("error", () => {});
    void (async () => {
      await take((await take(2))[1]);
      sock.write(Buffer.from([5, 2]));
      const user = (await take((await take(2))[1])).toString(), pass = (await take((await take(1))[0])).toString();
      if (user !== USER || pass !== PASS) return void sock.end(Buffer.from([1, 1]));
      sock.write(Buffer.from([1, 0]));
      const host = (await take((await take(5))[4])).toString(), to = (await take(2)).readUInt16BE(0);
      const up = net.connect(to, host, () => {
        // строка — на каждый запрос соединения без защиты: посредник держит соединение открытым и шлёт по нему следующий; иного — одна на соединение
        let told = false;
        const tell = (bytes) => {
          const ask = /^([A-Z]+ \S+) HTTP\/1\.[01]$/.exec(bytes?.toString("latin1").split("\r\n")[0] ?? "")?.[1];
          if (told && !ask) return;
          told = true;
          log(JSON.stringify({ t: Date.now(), to: `${host}:${to}`, ...(ask ? { ask } : {}) }));
        };
        sock.on("data", tell);
        sock.once("close", () => tell());
        sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        sock.pipe(up);
        up.pipe(sock);
      });
      up.on("error", () => sock.destroy());
      sock.on("close", () => up.destroy());
    })();
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => done({ url: `socks5://${USER}:${PASS}@127.0.0.1:${port}`, close: () => server.close() }));
  });
}
