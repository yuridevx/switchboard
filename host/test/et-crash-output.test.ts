// Эталон перехода потоку 3 «держатель и дерево» — «обрыв до подтверждения». Host исчез после обработки единицы вывода, до её
// подтверждения держателю; новый Host получает единицы заново. Записей разговора — ровно сколько в сценарии, подтверждение дошло до
// значения сценария, на служебной строке (records: 0) поток не застрял.
// чьё: договор protocol/src/wire.ts, комментарий «Держатель»; вход — сценарии crash из protocol/golden/wire.json.
// Единица сценария — строка процесса, которая порождает столько записей разговора, сколько в её поле records: 0 — служебная строка,
// n — итог хода, взявшего n − 1 сообщение (записи «вход» и «конец хода»).
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { crashed, FakeHolders, stand, until, type FakeProc, type Stand } from "../stand/index.ts";

const golden = JSON.parse(readFileSync(new URL("../../protocol/golden/wire.json", import.meta.url), "utf8"));
type Unit = { seq: number; records: number };
const units: Unit[] = golden.crash.units;
const CS = "site@laptop";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const keep = (st: Stand): Stand => (stands.push(st), st);

/** Записей разговора от единиц по номер upto включительно. */
const records = (upto: number): number => units.filter((u) => u.seq <= upto).reduce((n, u) => n + u.records, 0);

describe("эталон перехода: обрыв Host до подтверждения единицы вывода", () => {
  for (const name of ["afterSave", "afterSaveIdle", "midUnit", "exitSaved"] as const) {
    it(`${name}: новый Host получает единицы заново — записей разговора ровно ${golden.crash[name].records}, подтверждение дошло до ${golden.crash[name].second.ack}`, async () => {
      const c = golden.crash[name];
      const holders = new FakeHolders();
      const st = keep(await stand({ holders, modules: [chat()] }));
      expect(await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }), "сессия открыта на держателе по договору").toMatchObject({ ok: true });
      const proc: FakeProc = st.proc(CS);
      const w = proc.wire;
      // сообщения, которые возьмут ходы сценария, — у процесса до первой единицы
      const need = units.reduce((n, u) => n + Math.max(0, u.records - 1), 0);
      for (let i = 0; i < need; i++) await st.request("message", { to: CS, text: `сообщение ${i + 1}` });
      await until(() => proc.inputs.length === need, "сообщения у процесса");
      await until(() => w.acked === w.last, "всё, что процесс сказал до сценария, подтверждено");
      // номера сценария идут от base: до него — строки запуска сессии
      const base = w.last;
      let taken = 0;
      const say = (seq: number): void => {
        const n = units[seq - 1]!.records;
        if (n === 0) return proc.send({ type: "system", subtype: "status", status: "requesting" });
        const uuids = proc.inputs.slice(taken, (taken += n - 1)).map((i) => i.uuid as string);
        // единица из нескольких записей: взятое называет один итог хода
        proc.told(uuids);
        proc.play("tool", (m) => m.type === "result", { result: `единица ${seq}`, ...(uuids.length ? { user_message_uuids: uuids } : {}) });
      };

      // прежний Host: подтверждения дошли до ackSent, дальше держатель его не слышит
      const stop: { after?: number; at?: number; written?: number; afterExit?: boolean } = c.first.stop;
      // новый Host посреди единицы поднимается не сразу: запущенный тут же получил бы единицу заново и дописал её записи
      const mid = stop.at !== undefined ? crashed(st, { modules: [chat()], start: false, when: () => st.talk().length === records(stop.at! - 1) + stop.written! }) : undefined;
      for (const seq of c.first.sent as number[]) {
        if (seq === c.first.ackSent + 1) proc.cutAfter(base + seq);
        say(seq);
        if (seq <= c.first.ackSent) await until(() => w.acked === base + seq, `подтверждение ${seq} дошло`);
      }
      if (c.first.exit) {
        // обрыв на самом выходе — с этого момента и для входа держателей: возобновление от прежнего Host нового процесса не запустит
        if (c.first.exit === c.first.ackSent + 1) st.cut();
        proc.exit(0);
      }
      // обрыв: посреди единицы — на её записи разговора; после обработки — когда прежний Host сохранил единицу и подтверждает её в пустоту
      const done = stop.afterExit ? c.first.exit : stop.after;
      if (!mid) await until(() => w.missed === base + done, `прежний Host обработал единицу ${done}`);
      const next = keep(await (mid ?? crashed(st, { modules: [chat()] })));
      // оборванная посреди единица не записана ни одной записью. Выход записей разговора не даёт: их столько, сколько дали единицы до него
      expect(next.talk().length).toBe(stop.at !== undefined ? records(stop.at - 1) : records(stop.afterExit ? (c.first.sent as number[]).at(-1)! : done!));
      if (mid) await next.kernel.start();

      // новый Host: держатель шлёт заново всё после подтверждённого; чего прежний не видел, процесс пишет уже при новом
      for (const seq of c.second.sent as number[]) if (seq > c.first.sent.at(-1)) say(seq);
      if (c.second.exit && !c.first.exit) proc.exit(0);
      if (c.second.exit) await until(() => next.holders.procs.get(CS) !== proc, "выход подтверждён: держатель ушёл");
      else await until(() => w.acked >= base + c.second.ack && w.acked === w.last, `подтверждение дошло до ${c.second.ack}, поток не застрял`);
      const talk = next.talk();
      expect(talk.map((r) => r.kind), "записей разговора — как в сценарии, повторов нет").toHaveLength(c.records);
      expect(new Set(talk.map((r) => `${r.talk} ${r.seq}`)).size).toBe(c.records);
      // выход, сохранённый прежним Host, новый не берёт заново: сессия возобновлена один раз
      if (c.exits !== undefined) {
        await until(() => next.kernel.sessions.get(CS)!.state === "idle", "сессия возобновлена");
        expect(holders.spawns.filter((x) => x.id === CS)).toHaveLength(1 + c.exits);
      }
    });
  }
});
