// Рукопожатие с прокси аккаунта — одно правило договора: им пользуются посредник машины и служба ключей, каждый на своём соединении.
// чьё: дизайн «Токен и каталоги — через прокси аккаунта», блок «Служба сама соединяется с прокси» — «Рукопожатие с прокси — одно
// правило на службу и машину»; RFC 1928, RFC 1929
import { describe, expect, it } from "vitest";
import { proxyWord, socksConnect, socksName, type SocksWire } from "../index.ts";

const PROXY = "socks5://anna:s3cret@proxy.example.com:1080";
/** Поддельное соединение: что рукопожатие записало и ответы прокси подряд, байтами. */
function wire(...replies: number[][]): SocksWire & { sent: number[][] } {
  const left = replies.flat();
  const sent: number[][] = [];
  return { sent, write: (b) => void sent.push([...b]), take: async (n) => Uint8Array.from(left.splice(0, n)) };
}
const ascii = (s: string) => [...Buffer.from(s)];

describe("рукопожатие SOCKS5", () => {
  it("соединил: вход именем и паролем, просьба соединить по имени хоста — адрес узнаёт прокси; ответ с адресом выхода дочитан", async () => {
    const w = wire([5, 2], [1, 0], [5, 0, 0, 1], [10, 0, 0, 1, 0x1f, 0x90]);
    await socksConnect(w, PROXY, "auth.openai.com", 443);
    expect(w.sent).toEqual([
      [5, 2, 0, 2],
      [1, 4, ...ascii("anna"), 6, ...ascii("s3cret")],
      [5, 1, 0, 3, 15, ...ascii("auth.openai.com"), 0x01, 0xbb],
    ]);
    // ответ с адресом-именем дочитывается так же: длина имени, имя, порт
    const named = wire([5, 2], [1, 0], [5, 0, 0, 3], [4], [...ascii("exit"), 0, 80]);
    await expect(socksConnect(named, PROXY, "oauth2.googleapis.com", 443)).resolves.toBeUndefined();
  });

  it("пароль не принят: отказ словами, просьба соединить не уходит; в словах нет ни имени, ни пароля", async () => {
    const w = wire([5, 2], [1, 1]);
    const e = await socksConnect(w, PROXY, "auth.openai.com", 443).catch((x: Error) => x);
    expect((e as Error).message).toBe("прокси не принял имя и пароль");
    expect(w.sent).toHaveLength(2);
    expect(proxyWord(PROXY)).toBe("proxy.example.com:1080");
  });

  it("прокси не соединил: отказ словами его кода ответа с хостом и портом провайдера", async () => {
    const e = await socksConnect(wire([5, 2], [1, 0], [5, 5, 0, 1]), PROXY, "auth.openai.com", 443).catch((x: Error) => x);
    expect((e as Error).message).toBe("прокси не соединил с auth.openai.com:443: в соединении отказано");
    expect((e as Error).message).not.toMatch(/anna|s3cret/);
  });
});

// чьё: совет о сборке 109, находка 9 — длинное имя хоста отказывает до открытия сокета
describe("имя хоста для прокси", () => {
  it("длиннее 255 байт — ошибка словами: правило зовут до соединения, рукопожатие ничего не пишет", async () => {
    const long = `${"a".repeat(250)}.example.com`;
    expect(() => socksName(long)).toThrow(/длиннее 255 байт/);
    expect([...socksName("auth.openai.com")]).toEqual(ascii("auth.openai.com"));
    const w = wire();
    await expect(socksConnect(w, PROXY, long, 443)).rejects.toThrow(/длиннее 255 байт/);
    expect(w.sent).toEqual([]);
  });
});
