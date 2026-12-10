// Порядок списка модулей Host (карточка hostb-index-4) — договор одной строки host/src/modules/index.ts: по нему складываются добавки
// к промпту и останавливаются модули. Здесь он закреплён поведением настоящего набора modules(), а не копией списка имён:
// тест читает промпт, который ядро отдало движку, и ленту, которая ушла в соединение при остановке. Источник свойств — нынешнее поведение кода, «чьё: код».
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DOCS_BRIEF } from "@sb/protocol";
import { modules } from "../src/modules/index.ts";
import { memoryDir, seed, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
const KEY = "claude", MODEL = "claude-fable-5-2";
/** Кусочки с памятью: память последнего — папка памяти сессии, память первого идёт добавкой к промпту. */
const PIECES = ["team/kit/base", "team/kit/own"];

/** Машина с настоящим набором модулей: флот знает проект site, ключ Claude и документы проекта; кусочки лежат клоном на диске. */
async function fleet(): Promise<Stand> {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
  for (const id of PIECES) mkdirSync(join(home, "profiles", "team__kit", id.split("/")[2]!, "memory"), { recursive: true });
  seed(home, "host-accounts", { machine: { accounts: { [KEY]: { ok: true, keep: false, limits: {} } } } });
  st = await stand({ home, modules: modules(), start: false });
  const h = st.services.handlers;
  h["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "factory" }] });
  h["doc.session"] = () => ({ prompt: [], skills: [], index: [], unknown: [] });
  h["keys.list"] = () => ({ keys: [{ name: KEY, protocol: "claude", at: 1, tail: "tail" }] });
  h["keys.value"] = () => ({ value: "tok", protocol: "claude", base: "https://provider.test" });
  h["keys.models"] = () => ({ models: [{ id: MODEL, window: 1_000_000, protocol: "claude" }] });
  await st.kernel.start();
  return st;
}
const word = (text: string) => ({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
/** Слова ленты, ушедшие зрителям в соединение. */
const feed = () => st!.link.of("session.events").flatMap((f) => f.events as Array<{ text?: string }>).map((e) => e.text).filter(Boolean);

describe("порядок модулей Host — поведение настоящего набора", () => {
  it("промпт сессии: добавка кусочков (profiles) стоит раньше добавки документов (docs)", async () => {
    const s = await fleet();
    const { q } = await s.open("site", { project: "site", key: KEY, model: MODEL, pieces: PIECES });
    const append = (q.options as unknown as { systemPrompt: { append?: string } }).systemPrompt.append ?? "";
    const pieces = append.indexOf("Память кусочка team/kit/base лежит в ");
    const docs = append.indexOf(DOCS_BRIEF);
    expect(pieces).toBeGreaterThanOrEqual(0);
    expect(docs).toBeGreaterThanOrEqual(0);
    expect(pieces).toBeLessThan(docs);
  });

  it("остановка Host: лента (chat) сбрасывается последней — слово сессии, пришедшее, пока останавливаются другие модули, доходит зрителю", async () => {
    const s = await fleet();
    // точка сессии ждёт ответа архива: остановка модуля точек не кончится, пока тест не отпустит ответ
    let release = () => {};
    const archive = new Promise<void>((r) => (release = r));
    s.services.handlers["points.put"] = async () => (await archive, { upload: {}, done: true });
    const { s: session, proc } = await s.open("site", { project: "site", key: KEY, model: MODEL, backup: true });
    const dir = memoryDir(session.rec.cwd);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${session.rec.sessionId}.jsonl`), JSON.stringify({ type: "user", uuid: "u1", message: { content: "привет" } }) + "\n");
    expect(await s.request("session.watch", { to: CS }, PULT)).toMatchObject({ ok: true });
    // конец хода — точка по правилу машины: её запись уходит архиву и ждёт
    await s.turn(CS);
    await until(() => s.services.of("points.put").length === 1, "точка ушла архиву");
    const proxy = (s.sdk.last(CS)!.options as unknown as { env: Record<string, string> }).env.ANTHROPIC_BASE_URL!;

    const down = s.kernel.shutdown("тест");
    // остановка дошла до модуля точек: модули до него остановлены — вызов в прокси машины делает круг по сети и возвращается после них
    await fetch(proxy).catch(() => {});
    proc.send(word("после начала остановки"));
    await proc.settle();
    release();
    await down;
    expect(feed()).toContain("после начала остановки");
  });
});
