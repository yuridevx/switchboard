// Выход службы к провайдеру через прокси аккаунта — в настоящей рабочей среде службы, против двойника прокси флота в коробке и двойника
// провайдера (services/stand/doubles.mjs).
// чьё: дизайн «Токен и каталоги — через прокси аккаунта»: «Служба сама соединяется с прокси; обхода нет», «Предел — как сейчас»
import { describe, expect, inject, it } from "vitest";
import { viaProxy } from "./via-proxy.ts";

const d = inject("doubles" as never) as { proxy: string; dead: string; provider: string; stats: string };
/** Сколько соединений дошло до двойника провайдера и сколько из них — через двойник прокси. */
const stats = async () => (await (await fetch(d.stats)).json()) as { provider: number; via: number };

describe("выход службы через прокси аккаунта", () => {
  it("запрос дошёл до провайдера через прокси: метод, путь, заголовки и тело — как посланы; ответ с длиной и ответ кусками прочитаны; мимо прокси — 0 соединений", async () => {
    const was = await stats();
    const r = await viaProxy(d.proxy, { url: `${d.provider}/echo?x=1`, method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=refresh_token&слово=да" }, 8000);
    expect(r.status).toBe(200);
    const seen = JSON.parse(r.body);
    expect(seen).toMatchObject({ method: "POST", url: "/echo?x=1", body: "grant_type=refresh_token&слово=да" });
    expect(seen.headers).toMatchObject({ "content-type": "application/x-www-form-urlencoded", connection: "close", "content-length": String(new TextEncoder().encode("grant_type=refresh_token&слово=да").length) });
    expect(await viaProxy(d.proxy, { url: `${d.provider}/chunked` }, 8000)).toEqual({ status: 200, body: "первый·второй" });
    // чьё: совет о сборке 109, находка 6 — промежуточный 100 Continue не окончательный ответ
    expect(JSON.parse((await viaProxy(d.proxy, { url: `${d.provider}/continue`, method: "POST", body: "x" }, 8000)).body)).toMatchObject({ url: "/continue", body: "x" });
    // отказ провайдера — его статус и тело, а не ошибка выхода
    expect((await viaProxy(d.proxy, { url: `${d.provider}/no` }, 8000)).status).toBe(400);
    const now = await stats();
    expect([now.provider - was.provider, now.via - was.via]).toEqual([4, 4]);
  });

  // чьё: совет о сборке 109, находка 7 — токен через прокси без защиты допустим только у стенда
  it("адрес провайдера без защиты не на этом компьютере: отказ словами до соединения с прокси", async () => {
    const was = await stats();
    const e = (await viaProxy(d.proxy, { url: "http://provider.example.com/token", method: "POST", body: "refresh_token=secret" }, 8000).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(`через прокси ${new URL(d.proxy).host}: адрес провайдера provider.example.com — без защиты: запрос не отправлен`);
    expect((await stats()).via).toBe(was.via);
  });

  it("пароль не принят: отказ словами с адресом прокси, без имени и пароля; до провайдера соединений нет", async () => {
    const was = await stats();
    const wrong = d.proxy.replace("box-proxy-secret", "wrong-pass");
    const e = (await viaProxy(wrong, { url: `${d.provider}/echo` }, 8000).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(`через прокси ${new URL(d.proxy).host}: прокси не принял имя и пароль`);
    expect(e.message).not.toMatch(/wrong-pass|box@/);
    expect((await stats()).provider).toBe(was.provider);
  });

  it("прокси не слушает: отказ словами, напрямую запрос не повторяется", async () => {
    const was = await stats();
    const e = (await viaProxy(d.dead, { url: `${d.provider}/echo` }, 8000).catch((x: Error) => x)) as Error;
    expect(e.message.startsWith(`через прокси ${new URL(d.dead).host}: `)).toBe(true);
    expect((await stats()).provider).toBe(was.provider);
  });

  it("предел: провайдер молчит — отказ словами по пределу на всё вместе", async () => {
    const e = (await viaProxy(d.proxy, { url: `${d.provider}/hang` }, 300).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(`через прокси ${new URL(d.proxy).host}: провайдер ${new URL(d.provider).host} не ответил за 0.3 с`);
  });
});
