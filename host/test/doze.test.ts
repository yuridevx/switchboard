// Сон заказанного компьютера (machine.sleep): занятый не засыпает; свободный нового не берёт, досылает историю и снимки и уходит со связи.
// Договор «Машины и места», раздел 4. Стенд: настоящее ядро, снимки и отправка журнала; архив и история флота — подделки.
import { appendFileSync, mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HIRE } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as machine } from "../src/modules/machine/machine.ts";
import { make as points } from "../src/modules/points/points.ts";
import { amend, memoryDir, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined, blocks: Server | undefined;
afterEach(async () => {
  await st?.stop();
  blocks?.closeAllConnections();
  await new Promise((r) => (blocks ? blocks.close(r) : r(null)));
  st = blocks = undefined;
});
const CS = "site@laptop";

/** Компьютер с сессией site: puts — принятые снимки, talk — строки разговора, дошедшие до истории; refuse — архив отказывает. */
async function box() {
  blocks = createServer((req, res) => void req.resume().on("end", () => res.writeHead(200).end("{}")));
  await new Promise<void>((r) => blocks!.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(blocks.address() as { port: number }).port}`, got = { puts: [] as any[], talk: [] as string[], refuse: false, hold: undefined as Promise<void> | undefined };
  st = await stand({ modules: [chat(), points(), machine()] });
  st.services.handlers["points.put"] = async (f: any) => {
    if (got.refuse) throw { word: "store_failed", message: "архив не отвечает" };
    if (f.commit) await got.hold;
    if (f.commit) got.puts.push(f);
    return f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${url}/b/${h}`])), done: false };
  };
  st.services.handlers["log.write"] = (f: any) => (got.talk.push(...(f.files as any[]).flatMap((x) => x.lines as string[]).filter((l) => l.includes('"kind"'))), {});
  const { s } = await st.open("site");
  mkdirSync(memoryDir(s.rec.cwd), { recursive: true });
  const say = async (text: string) => {
    expect(await st!.request("message", { to: CS, text })).toMatchObject({ ok: true });
    await st!.settle(CS);
    appendFileSync(join(memoryDir(s.rec.cwd), `${s.rec.sessionId}.jsonl`), JSON.stringify({ type: "user", uuid: text, message: { content: text } }) + "\n");
  };
  return { s, got, say };
}
const sleep = (o: object = {}, from = HIRE) => st!.request("machine.sleep", { to: "@laptop", ...o }, from);

describe("сон компьютера", () => {
  // чьё: договор, раздел 4 — «свободен — нового не берёт, досылает историю и снимок, отвечает {saved: true} и уходит со связи»
  it("свободный: разговор — в истории, последний снимок — в архиве, связь закрыта; новая просьба получает offline — ей ждать", async () => {
    const { got, say } = await box();
    await say("последнее слово");
    await st!.turn(CS);
    const last = st!.talk().at(-1)!.seq;
    expect(await sleep()).toMatchObject({ ok: true, result: { saved: true } });
    expect(got.puts.at(-1)).toMatchObject({ callsign: CS, seq: last });
    expect(got.talk.some((l) => l.includes("последнее слово"))).toBe(true);
    await until(() => st!.link.state === "closed", "связь закрыта");
    expect(await st!.request("message", { to: CS, text: "ау" })).toMatchObject({ ok: false, error: "offline" });
  });

  // чьё: договор, раздел 4 — «занят — хоть одна сессия не free, ввод в очереди, wait в строке или ключ persist»
  it("занятый: ход, непрерывный режим — слово, чем занят, и Host работает дальше; остановленная сессия спать не мешает", async () => {
    const { s, say } = await box();
    await say("работай");
    st!.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    expect(await sleep()).toMatchObject({ ok: true, result: { busy: `${CS}: идёт ход или фоновая работа` } });
    await st!.turn(CS);
    amend(s, (rec) => (rec.spec.persist = st!.clock.now() + 3_600_000));
    expect(await sleep()).toMatchObject({ ok: true, result: { busy: expect.stringContaining("непрерывного режима") } });
    expect(await st!.request("message", { to: CS, text: "ты тут?" })).toMatchObject({ ok: true });
    await st!.settle(CS);
    await st!.turn(CS);
    expect(await st!.request("session.stop", { to: CS })).toMatchObject({ ok: true });
    expect(await sleep()).toMatchObject({ ok: true, result: { saved: true } });
  });

  // чьё: договор, раздел 4 — «досылает снимок, отвечает {saved: true}»: после ответа компьютер удаляют
  it.each(["session.stop", "session.remove"])("последняя точка ещё пишется (%s): «сохранено» — только когда архив её принял", async (how) => {
    const { got, say } = await box();
    await say("последнее слово");
    await st!.turn(CS);
    await until(() => got.puts.length > 0, "первая точка записана");
    const n = got.puts.length, order: string[] = [];
    let release!: () => void;
    got.hold = new Promise<void>((r) => (release = r)).then(() => void order.push("точка записана"));
    await say("и ещё одно");
    await st!.turn(CS);
    const asked = st!.services.of("points.put").length;
    expect(await st!.request(how, { to: CS })).toMatchObject({ ok: true });
    const slept = sleep().then((r) => (order.push("сохранено"), r));
    await until(() => st!.services.of("points.put").slice(asked).some((f: any) => f.commit), "последняя точка пишется");
    // преждевременное «сохранено» успело бы прийти за эти обмены
    for (let i = 0; i < 30; i++) await st!.request("message", { to: CS, text: "ау" });
    release();
    expect(await slept).toMatchObject({ ok: true, result: { saved: true } });
    expect(order).toEqual(["точка записана", "сохранено"]);
    expect(got.puts.length).toBeGreaterThan(n);
  });

  // чьё: договор, раздел 4 — «force прерывает ход: только предел денег»; ход продолжится со снимка на новом компьютере
  it("force — и под ходом: снимок несёт открытый ход", async () => {
    const { s, got, say } = await box();
    await say("долгое дело");
    st!.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    const n = got.puts.length;
    expect(await sleep({ force: true })).toMatchObject({ ok: true, result: { saved: true } });
    expect(got.puts.length).toBeGreaterThan(n);
  });

  // чьё: договор, раздел 4 — «нет saved — не уничтожать»; просит только служба заказа
  it("не сохранился — отказ, и Host на связи и работает; просьба не от службы заказа — отказ", async () => {
    const { got, say } = await box();
    await say("раз");
    await st!.turn(CS);
    got.refuse = true;
    expect(await sleep()).toMatchObject({ ok: false, error: "store_failed" });
    expect(await st!.request("message", { to: CS, text: "два" })).toMatchObject({ ok: true });
    expect(st!.link.state).toBe("open");
    expect(await sleep({}, "@other")).toMatchObject({ ok: false, error: "forbidden" });
  });
});
