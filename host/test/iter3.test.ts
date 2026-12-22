// Эталоны третьей итерации Host: срок входа у аккаунта, повтор неудавшейся точки и точка остановленной сессии,
// порт сервера инцидентов в журнале, ответ «из уведомления», числа Host для наблюдения.
import { appendFileSync, mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HostMetrics } from "@sb/protocol";
import { make as chat, WINDOW_MS } from "../src/modules/chat/chat.ts";
import { make as machine } from "../src/modules/machine/machine.ts";
import { make as points, SAVE_MS } from "../src/modules/points/points.ts";
import { memoryDir, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
const servers: Server[] = [];
afterEach(async () => {
  await st?.stop();
  st = undefined;
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});
const lastRow = (cs: string) => st!.link.rows(cs).at(-1)!.row as any;

/** Хранилище блоков: принимает загрузку по ссылке. */
async function store(): Promise<string> {
  const s = createServer((req, res) => {
    req.on("data", () => {});
    req.on("end", () => res.writeHead(200).end("{}"));
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
}
/** Сессия с архивом и файлом разговора; puts — принятые запросы точки; fail — архив отказывает. */
async function withConversation() {
  const url = await store();
  st = await stand({ modules: [points()] });
  const state = { fail: false, puts: [] as any[], tries: 0 };
  st.services.handlers["points.put"] = (f: any) => {
    state.tries++;
    if (state.fail) throw { word: "store_failed", message: "архив не отвечает" };
    state.puts.push(f);
    return f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${url}/b/${h}`])), done: false };
  };
  const { s } = await st.open("site");
  // снимок при открытии — не тот, о котором спрашивают проверки
  await until(() => state.puts.some((p) => p.commit), "точка при открытии");
  Object.assign(state, { puts: [], tries: 0 });
  const dir = memoryDir(s.rec.cwd);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${s.rec.sessionId}.jsonl`);
  let n = 0;
  const more = () => appendFileSync(file, JSON.stringify({ type: "user", uuid: `u${++n}`, message: { content: `шаг ${n}` } }) + "\n");
  more();
  return { s, more, state };
}

describe("точки: повтор, остановленная сессия", () => {
  /** Повтор точки по часам ядра: таймер повтора взведён — его срок настаёт. */
  const retry = () => st!.clock.due(SAVE_MS);

  // чьё: договор «Машины и места», раздел 1 — «сбой — следующий через те же 2 минуты, причина в строке; снимок повторяется, пока сессия есть»
  it("сбой точки повторяется, пока сессия есть: и через сутки сбоев причина в строке, а повтор взведён; сессию убрали — повторов нет", async () => {
    const { state } = await withConversation();
    state.fail = true;
    expect(await st!.request("points.save", { to: "site@laptop" })).toMatchObject({ ok: false, error: "store_failed" });
    expect(lastRow("site@laptop").archiveError).toContain("архив не отвечает");
    const failed = () => st!.journal().filter((l) => l.msg === "point" && l.level === "warn").length;
    for (let n = 0; n < 5; n++) {
      const was = failed();
      await retry();
      await until(() => failed() > was, "повтор кончился");
    }
    st!.clock.advance(24 * 3600_000);
    const was = failed();
    await until(() => failed() > was - 1 && st!.clock.pending().includes(SAVE_MS), "повтор взведён снова");
    expect(lastRow("site@laptop").archiveError).toContain("архив не отвечает");
    expect((await st!.request("session.remove", { to: "site@laptop" })).ok).toBe(true);
    await until(() => !st!.clock.pending().includes(SAVE_MS), "повтор снят");
  });

  it("остановленная сессия с несохранённой точкой повторяет сохранение; удача снимает причину", async () => {
    const { more, state } = await withConversation();
    more();
    state.fail = true;
    expect((await st!.request("session.stop", { to: "site@laptop" })).ok).toBe(true);
    await retry();
    await until(() => state.tries >= 2, "повтор у остановленной");
    expect(lastRow("site@laptop")).toMatchObject({ state: "stopped", archiveError: expect.stringContaining("архив не отвечает") });
    state.fail = false;
    await retry();
    await until(() => state.puts.some((p) => p.commit), "точка записана");
    // точка несёт постоянный номер сессии — тот же, что в строке картины: по нему архив ставит «идёт сейчас»
    expect(lastRow("site@laptop").serial).toMatch(/^s-/);
    expect(state.puts.at(-1).serial).toBe(lastRow("site@laptop").serial);
    await until(() => !lastRow("site@laptop").archiveError, "причина снята");
  });

  // чьё: договор «Машины и места», раздел 1 — точки остаются в архиве и у убранной сессии; её строк в базе уже нет
  it("сессию убрали сразу после хода: последняя точка снята со строками сессии", async () => {
    const { more, state } = await withConversation();
    more();
    await st!.turn("site@laptop");
    expect((await st!.request("session.remove", { to: "site@laptop" })).ok).toBe(true);
    await until(() => st!.journal().filter((l) => l.msg === "point" && l.level === "info").length === 2, "точка убранной");
    expect(state.puts.at(-1).files.map((f: { path: string }) => f.path.replace(/^.*(\..*)$/, "$1"))).toEqual([".jsonl", ".json"]);
  });
});

describe("вопрос человеку", () => {
  it("ответ кнопкой уведомления помечен в итоге вопроса; ответ со страницы — без пометки", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    const PULT = "pult~yuri@example.com";
    await st.request("message", { to: "site@laptop", text: "выкладывай" }, PULT);
    await st.request("session.watch", { to: "site@laptop" }, PULT);
    const events = () => st!.link.of("session.events").flatMap((f) => f.events as any[]);
    const ask = (id: string) => proc.ask("AskUserQuestion", { questions: [{ question: "Какую ветку?", options: [{ label: "main" }, { label: "release" }] }] }, id);
    const a1 = ask("q-1");
    await until(() => lastRow("site@laptop").ask?.id === "q-1", "вопрос");
    expect((await st.request("answer", { to: "site@laptop", ask: "q-1", answer: "main", via: "push" }, PULT)).ok).toBe(true);
    await a1;
    await st.clock.due(WINDOW_MS);
    const answered = (id: string) => events().find((e) => e.kind === "mark" && e.what === "answer" && e.id === id);
    expect(answered("q-1")).toMatchObject({ by: PULT, asked: { answer: "main", via: "push" } });
    const a2 = ask("q-2");
    await until(() => lastRow("site@laptop").ask?.id === "q-2", "второй вопрос");
    await st.request("answer", { to: "site@laptop", ask: "q-2", answer: "release" }, PULT);
    await a2;
    await st.clock.due(WINDOW_MS);
    const second = answered("q-2");
    expect(second).toMatchObject({ by: PULT, asked: { answer: "release" } });
    expect(second.asked.via).toBeUndefined();
  });
});

describe("числа Host для наблюдения", () => {
  it("раз в такт Host отдаёт службе окно: сессии по состояниям, очередь, время провайдера, сбои и возобновления; новое окно — с нуля", async () => {
    st = await stand({ modules: [chat(), machine({ metricsMs: 40 })] });
    const sent: HostMetrics[] = [];
    st.services.handlers["obs.metrics"] = (f: any) => {
      sent.push(f);
      return {};
    };
    const { s, proc } = await st.open("site");
    await st.open("docs");
    for (const ms of [100, 200, 300, 400, 2000]) st.kernel.meter.time("provider", ms);
    // замеров записи хранилища заведомо больше настоящих записей базы стенда за окно: p50 и p95 окна — их значение
    for (let i = 0; i < 1000; i++) st.kernel.meter.time("store.write", 1e6);
    st.kernel.meter.count("provider.failed");
    proc.exit(1, "упал");
    await until(() => st!.holders.spawns.length === 3 && s.state === "idle", "resume");
    // такт — по часам машины: окно закрывается, когда его срок двигает тест
    st.clock.advance(40);
    const m = await until(() => sent.find((x) => x.crashes === 1), "окно со сбоем");
    expect(m).toMatchObject({ build: 1, crashes: 1, resumes: 1, queue: 0 });
    expect(Object.values(m.sessions).reduce((a, b) => a + b, 0)).toBe(2);
    const timed = await until(() => sent.find((x) => x.provider.n > 0), "окно с замерами");
    expect(timed.provider).toEqual({ n: 5, p50: 300, p95: 2000, failed: 1, retries: 0 });
    expect(timed.store).toMatchObject({ p50: 1e6, p95: 1e6 });
    expect(timed.store!.n).toBeGreaterThanOrEqual(1000);
    // следующее окно — без прежних сбоев и замеров
    const n = sent.length;
    st.clock.advance(80);
    const next = await until(() => sent[n + 1], "следующее окно");
    expect(next).toMatchObject({ crashes: 0, resumes: 0, provider: { n: 0, p50: 0, p95: 0, failed: 0 }, sessions: { idle: 2 } });
    expect(next.store!.p95).toBeLessThan(1e6);
  });

  it("служба не ответила — строка журнала, Host работает дальше", async () => {
    st = await stand({ modules: [machine({ metricsMs: 30 })] });
    st.services.handlers["obs.metrics"] = () => {
      throw { word: "offline", message: "службы молчат" };
    };
    st.clock.advance(30);
    await until(() => st!.journal().some((l) => l.msg === "metrics" && l.word === "offline"), "строка журнала");
    expect((await st.request("machine.dirs", { to: "@laptop", path: st.dir })).ok).toBe(true);
  });
});
