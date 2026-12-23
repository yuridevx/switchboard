// Живая проверка «чем пользуются люди»: node tools/fleet/live-use.mjs <флот> <устройство> <машина>
// Действия с меткой человека проходят вход служб, ложатся в историю и возвращаются счётом по фичам: запинки ровно те, что заданы.
// Всё делает свой человек, заведённый проверкой, и читает он только своё: история у коробок бывает общая, и чужие строки в ней — не сбой.
// Только коробка: на флоте проверка прибавила бы людям чужие разы.
import http from "node:http";
import { httpTransport, newId, UseRow } from "@sb/protocol";
import { check, Failed } from "./harness.mjs";

const MIN = 60_000, SLOW = 3_000;
const KINDS = Object.keys(UseRow.shape).filter((k) => ["stuck", "refused", "again", "slow", "left"].includes(k));
const none = Object.fromEntries(KINDS.map((k) => [k, 0]));

await check(async (t) => {
  // окно — двое суток: «одиннадцать минут назад» сразу после полуночи UTC — это вчера
  const hand = "pc", days = 2, person = `~use-${t.tag}@example.com`;
  /** Строка фичи в счёте своего человека, коротко: раз, запинки и знак. */
  const seen = (rows, page) => {
    const r = rows.find((x) => x.page === page);
    return { n: r.people[0]?.n ?? 0, sign: r.sign, ...Object.fromEntries(KINDS.map((k) => [k, r[k]])) };
  };
  const same = (a, b) => Object.keys({ ...a, ...b }).every((k) => a[k] === b[k]);
  let call, s;
  /** Запрос своего человека: ответ, отказ — красный. */
  const ask = async (type, fields) => {
    const r = await call(type, fields);
    if (!r.ok) throw new Failed(`${type}: ${r.error} ${r.why ?? ""}`);
    return r.result;
  };

  await t.step("свой человек — пока админ: достаёт до машины и пишет ключ", async () => {
    await t.must("people.set", { person, admin: true });
    t.defer(`человек ${person}`, (go) => go("people.remove", { person }));
    const { key } = await t.must("redeem", { invite: (await t.must("invite", { addr: `use${t.tag}${person}` })).invite }), link = httpTransport({ base: t.base, key });
    call = (type, fields) => link.call({ type, id: newId("r"), trace: newId("t"), ...fields });
    s = await t.session({ name: "use" });
    return s.callsign;
  });

  await t.step("действия: четыре запинки и то, что запинкой не бывает", async () => {
    // без метки человека — не действие
    await ask("session.update", { to: s.callsign, patch: { mode: "all" } });
    // четыре отказа подряд — одна запинка
    for (let k = 0; k < 4; k++) if ((await call("session.stop", { to: `no-such-${t.tag}@${t.machine}`, hand })).ok) throw new Failed("остановка несуществующей сессии прошла");
    for (let k = 0; k < 2; k++) await ask("session.update", { to: s.callsign, patch: { mode: "all" }, hand });
    await call("session.rewind", { to: s.callsign, dry: true, hand });
    for (const text of ["раз", "два"]) await ask("message", { to: s.callsign, text, hand });
    await ask("use.add", { rows: [{ action: "open:persist", at: Date.now() - 11 * MIN }, { action: "screen:docs", at: Date.now() }], hand });
    // сервер входа держит ответ, пока не прошло больше трёх секунд
    const held = [], server = http.createServer((req, res) => void (req.url === "/token" ? held.push({ res, at: Date.now() }) : res.writeHead(404).end()));
    await new Promise((up) => server.listen(0, "127.0.0.1", up));
    const name = `gemini/use-${t.tag}@example.com`;
    t.defer(`ключ ${name}`, (go) => go("keys.remove", { name }));
    try {
      const put = ask("keys.set", { name, protocol: "gemini", base: `http://127.0.0.1:${server.address().port}`, value: JSON.stringify({ refresh_token: "r", client_id: "box", client_secret: "box" }), hand });
      const { res } = await t.wait("сервер входа продержал ответ больше трёх секунд", () => held.find((h) => Date.now() - h.at > SLOW + 200));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "a", expires_in: 3600 }));
      await put;
    } finally {
      server.close();
    }
  });

  await t.step("не админ видит только своё, и счёт ровно тот, что задан: сообщения подряд, проба и запрос без метки — ноль; админ видит и его", async () => {
    await t.must("people.set", { person, admin: false });
    const want = {
      "session-stop": { n: 1, sign: "ok", ...none, stuck: 1, refused: 1 }, "session-values": { n: 2, sign: "ok", ...none, stuck: 1, again: 1 },
      persist: { n: 1, sign: "ok", ...none, stuck: 1, left: 1 }, accounts: { n: 1, sign: "ok", ...none, stuck: 1, slow: 1 },
      "talk-input": { n: 2, sign: "ok", ...none }, "docs-screen": { n: 1, sign: "ok", ...none }, rewind: { n: 0, sign: "none", ...none },
    };
    let last = "";
    const rows = await t.wait("счёт сошёлся с заданным", async () => {
      const got = (await ask("use.get", { days })).rows, off = Object.entries(want).filter(([page, w]) => !same(seen(got, page), w));
      last = off.map(([page]) => `${page} ${JSON.stringify(seen(got, page))}`).join(" · ");
      return !off.length && got;
    }, () => last);
    const extra = rows.filter((r) => r.people.length && !(r.page in want)), strange = rows.flatMap((r) => r.people).filter((p) => p.person !== person);
    if (extra.length || strange.length) throw new Failed(`лишнее в счёте: фичи ${extra.map((r) => r.page).join(", ") || "—"}, чужих строк ${strange.length}`);
    if (!(await t.must("use.get", { days })).rows.some((r) => r.people.some((p) => p.person === person))) throw new Failed("админ не видит действий своего человека");
    return `запинок 4 из 4 заданных · фич ${rows.length}`;
  });
});
