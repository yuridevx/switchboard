// Канал Host ↔ посредник. Источник свойств — дизайн «Посредник и ключи», блок «Канал», договор канала и условие совета 3 дек.
// (Astra: переименование, снятие и перенос не завершены, пока снимок не применён).
import { describe, expect, it } from "vitest";
import { proxyChanged, proxyRun, proxySeat, proxySecret, proxySessions, RUN_MS } from "@sb/protocol";
import { FakeHost, until } from "../stand/index.ts";
import { answer, frames, live, mcp, reply, S1, S2, seen, session, up } from "./kit.ts";

describe("канал с Host", () => {
  it("без ключа канал закрыт: соединение с чужим ключом получает причину и закрывается, запрос не обслужен", async () => {
    const s = await up();
    const stranger = await FakeHost.open(s.data, "x".repeat(72));
    void stranger.call(proxySecret, { who: S1 }).catch(() => {});
    await until(() => stranger.closed, "канал с чужим ключом закрыт");
    expect(stranger.frames).toMatchObject([{ type: "bye", word: "bad_key" }]);
    // молчащее соединение закрывается по сроку
    const mute = await FakeHost.open(s.data, "");
    await until(() => mute.closed, "канал с пустым ключом закрыт");
  });

  it("снимок → места всех сессий: место из снимка берётся только для сессии, о которой посредник ничего не знает", async () => {
    const { s, host, seats } = await live([session(S1, "site@laptop", { seat: { account: "a@example.com", at: 5 } }), session(S2, "new@laptop")]);
    expect(seats).toEqual([{ serial: S1, account: "a@example.com" }, { serial: S2 }]);
    // Host помнит другое место — посредник своё уже знает
    const next = await host.call(proxySessions, { sessions: [session(S1, "site@laptop", { seat: { account: "b@example.com", at: 9 } })] });
    expect(next.seats).toEqual([{ serial: S1, account: "a@example.com" }]);
    // кадр места уходит Host по каналу; слово «изменилось» принято
    expect(await host.call(proxyChanged, { what: "keys" })).toEqual({});
    expect(s.proxy.send(proxySeat, { serial: S1, wait: 7, why: "годных аккаунтов нет" })).toBe(true);
    await until(() => host.frames.length, "кадр места у Host");
    expect(host.frames).toEqual([{ type: "proxy.seat", serial: S1, wait: 7, why: "годных аккаунтов нет" }]);
  });

  it("обрыв канала не рвёт идущий вызов инструмента, и следующий вызов идёт по последнему снимку", async () => {
    const { s, host, secret } = await live();
    const res = mcp(s, secret);
    await seen(s);
    host.drop();
    await until(() => s.journal.some((l) => l.msg === "channel" && /канал закрыт/.test(l.why ?? "")), "посредник увидел обрыв канала");
    await answer(s, 0, '{"ok":1}');
    expect(await (await res).text()).toBe('{"ok":1}');
    const after = mcp(s, secret);
    await answer(s, 1);
    expect((await after).status).toBe(200);
    expect(s.proxy.send(proxySeat, { serial: S1 })).toBe(false);
  });

  it("сессия, снятая снимком, больше не пускается", async () => {
    const { s, host, secret } = await live();
    await host.call(proxySessions, { sessions: [session(S2, "other@laptop")] });
    expect((await mcp(s, secret)).status).toBe(403);
    expect(s.tools.seen).toHaveLength(0);
  });

  it("переименование: после ответа на снимок вызов инструмента идёт под новым позывным", async () => {
    const { s, host, secret } = await live();
    const before = mcp(s, secret);
    expect((await answer(s, 0)).req.headers["x-sb-as"]).toBe("site@laptop");
    await before;
    await host.call(proxySessions, { sessions: [session(S1, "shop@laptop")] });
    const after = mcp(s, secret);
    expect((await answer(s, 1)).req.headers["x-sb-as"]).toBe("shop@laptop");
    await after;
  });

  it("разовый запуск: вызов по секрету запуска идёт ключом его пары, пока не вышел срок маршрута", async () => {
    const { s, host } = await live();
    s.fleet.values.router = { value: "sk-router", protocol: "anthropic", base: s.provider.base };
    const run = await host.call(proxyRun, { pair: { key: "router", model: "glm-5", protocol: "anthropic" } });
    expect(run.secret.startsWith(`${run.id}.`)).toBe(true);
    const model = () => fetch(`${s.proxy.door}/v1/messages`, { method: "POST", headers: { "x-api-key": run.secret }, body: JSON.stringify({ model: "claude-fable-5-2", messages: [] }) });
    const res = model();
    const q = await reply(s);
    // значение ключа ставит посредник, модель — пары запуска
    expect([q.req.headers["x-api-key"], (JSON.parse(q.body) as { model: string }).model]).toEqual(["sk-router", "glm-5"]);
    expect((await res).status).toBe(200);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ run: run.id, key: "router", status: 200 }]);
    s.clock.advance(RUN_MS);
    expect((await model()).status).toBe(403);
    expect(s.provider.seen).toHaveLength(1);
  });
});
