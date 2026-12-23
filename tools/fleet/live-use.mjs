// Живая проверка «чем пользуются люди»: node tools/fleet/live-use.mjs <флот> <устройство> <машина>
// Действия с меткой человека проходят вход служб, ложатся в историю и возвращаются счётом по фичам: запинки ровно те, что заданы.
// Только коробка: метки человека у других проверок нет, и счёт здесь — весь её; на флоте она прибавила бы людям чужие разы.
import http from "node:http";
import { httpTransport, newId, UseRow } from "@sb/protocol";
import { check, Failed } from "./harness.mjs";

const MIN = 60_000, SLOW = 3_000;
const KINDS = Object.keys(UseRow.shape).filter((k) => ["stuck", "refused", "again", "slow", "left"].includes(k));
const none = Object.fromEntries(KINDS.map((k) => [k, 0]));

await check(async (t) => {
  // окно — двое суток: «одиннадцать минут назад» сразу после полуночи UTC — это вчера
  const hand = "pc", { person: me } = await t.must("whoami", {});
  /** Строка фичи в счёте, коротко: раз у человека, запинки и знак. */
  const seen = (rows, page, who = me) => {
    const r = rows.find((x) => x.page === page);
    return { n: r.people.find((p) => p.person === who)?.n ?? 0, sign: r.sign, ...Object.fromEntries(KINDS.map((k) => [k, r[k]])) };
  };
  const same = (a, b) => Object.keys({ ...a, ...b }).every((k) => a[k] === b[k]);
  let s;

  await t.step("до действий человека счёт пуст: проверки, сессии и сама проверка без метки в него не идут", async () => {
    s = await t.session({ name: "use" });
    await t.must("session.update", { to: s.callsign, patch: { mode: "all" } });
    const { of, rows } = await t.must("use.get", { days: 2 });
    const busy = rows.filter((r) => r.people.length);
    if (of || busy.length) throw new Failed(`записей за ${of} дней, занятых фич ${busy.length}: ${busy.map((r) => r.page).slice(0, 5).join(", ")}`);
    return `фич ${rows.length}`;
  });

  await t.step("отказ, повтор, долгое ожидание, «открыл и ушёл» — ровно эти; сообщения подряд, проба и запрос без метки — ноль", async () => {
    // четыре отказа подряд — одна запинка
    for (let k = 0; k < 4; k++) if ((await t.call("session.stop", { to: `no-such-${t.tag}@${t.machine}`, hand })).ok) throw new Failed("остановка несуществующей сессии прошла");
    for (let k = 0; k < 2; k++) await t.must("session.update", { to: s.callsign, patch: { mode: "all" }, hand });
    await t.call("session.rewind", { to: s.callsign, dry: true, hand });
    for (const text of ["раз", "два"]) await t.must("message", { to: s.callsign, text, hand });
    await t.must("use.add", { rows: [{ action: "open:persist", at: Date.now() - 11 * MIN }, { action: "screen:docs", at: Date.now() }], hand });
    // сервер входа держит ответ, пока не прошло больше трёх секунд
    const held = [], server = http.createServer((req, res) => void (req.url === "/token" ? held.push({ res, at: Date.now() }) : res.writeHead(404).end()));
    await new Promise((up) => server.listen(0, "127.0.0.1", up));
    const name = `gemini/use-${t.tag}@example.com`;
    t.defer(`ключ ${name}`, (go) => go("keys.remove", { name }));
    try {
      const put = t.must("keys.set", { name, protocol: "gemini", base: `http://127.0.0.1:${server.address().port}`, value: JSON.stringify({ refresh_token: "r", client_id: "box", client_secret: "box" }), hand });
      const { res } = await t.wait("сервер входа продержал ответ больше трёх секунд", () => held.find((h) => Date.now() - h.at > SLOW + 200));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "a", expires_in: 3600 }));
      await put;
    } finally {
      server.close();
    }
    const want = {
      "session-stop": { n: 1, sign: "ok", ...none, stuck: 1, refused: 1 }, "session-values": { n: 2, sign: "ok", ...none, stuck: 1, again: 1 },
      persist: { n: 1, sign: "ok", ...none, stuck: 1, left: 1 }, accounts: { n: 1, sign: "ok", ...none, stuck: 1, slow: 1 },
      "talk-input": { n: 2, sign: "ok", ...none }, "docs-screen": { n: 1, sign: "ok", ...none }, rewind: { n: 0, sign: "none", ...none },
    };
    let last = "";
    const rows = await t.wait("счёт сошёлся с заданным", async () => {
      const got = (await t.must("use.get", { days: 2 })).rows, off = Object.entries(want).filter(([page, w]) => !same(seen(got, page), w));
      last = off.map(([page]) => `${page} ${JSON.stringify(seen(got, page))}`).join(" · ");
      return !off.length && got;
    }, () => last);
    const extra = rows.filter((r) => r.people.length && !(r.page in want));
    if (extra.length) throw new Failed(`лишние фичи в счёте: ${extra.map((r) => r.page).join(", ")}`);
    return "запинок 4 из 4 заданных";
  });

  await t.step("второй человек, не админ, видит только свои действия, админ — обоих", async () => {
    const person = `~use-${t.tag}@example.com`;
    await t.must("people.set", { person });
    t.defer(`человек ${person}`, (go) => go("people.remove", { person }));
    const { key } = await t.must("redeem", { invite: (await t.must("invite", { addr: `use${t.tag}${person}` })).invite });
    const link = httpTransport({ base: t.base, key }), ask = async (type, fields) => {
      const r = await link.call({ type, id: newId("r"), trace: newId("t"), ...fields });
      if (!r.ok) throw new Failed(`${type}: ${r.error} ${r.why ?? ""}`);
      return r.result;
    };
    await ask("use.add", { rows: [{ action: "screen:work", at: Date.now() }], hand: "phone" });
    const own = await t.wait("своя строка второго человека", async () => { const { rows } = await ask("use.get", { days: 2 }); return rows.some((r) => r.people.length) && rows; });
    const names = [...new Set(own.flatMap((r) => r.people.map((p) => p.person)))];
    if (names.join() !== person || own.some((r) => r.stuck)) throw new Failed(`второй человек видит чужое: ${names.join(", ")}, запинок ${own.reduce((n, r) => n + r.stuck, 0)}`);
    const all = new Set((await t.must("use.get", { days: 2 })).rows.flatMap((r) => r.people.map((p) => p.person)));
    if (all.size !== 2) throw new Failed(`админ видит людей: ${[...all].join(", ")}`);
  });
});
