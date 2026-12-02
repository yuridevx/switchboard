// Эталоны движка agy: сессию на аккаунте Antigravity ведёт официальный агент Google в режиме сервера ACP. На стенде — настоящее ядро,
// модули аккаунтов, прокси и чата, поддельный процесс agy у поддельного держателя (stand/agy.ts). Источник свойства — над каждым эталоном.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as accounts } from "../src/modules/accounts/accounts.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as proxy } from "../src/modules/proxy/proxy.ts";
import { AGY_BIN, signal, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
const G1 = "g1@example.com";
const NEON = "gemini-4-neon-high";
const GEMINI = { key: "gemini", model: NEON };
/** Варианты вопроса о разрешении, как их шлёт agy: «разрешить раз» и «отказать раз» — не первые, выбор по первому варианту виден. */
const OPTIONS = [{ optionId: "always", kind: "allow_always", name: "Always allow" }, { optionId: "once", kind: "allow_once", name: "Allow" }, { optionId: "reject", kind: "reject_once", name: "Reject" }];

/** Флот на стенде: один аккаунт Antigravity в записи машины и у служб, каталог провайдера gemini, модули аккаунтов, прокси и чата. */
async function fleet(): Promise<Stand> {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
  mkdirSync(join(home, "store"), { recursive: true });
  writeFileSync(join(home, "store", "host-accounts.json"), JSON.stringify({ machine: { accounts: { [G1]: { ok: true, kind: "gemini", limits: {} } } } }));
  st = await stand({ home, modules: [chat(), accounts(), proxy()] });
  st.services.handlers["keys.list"] = () => ({ keys: [{ name: G1, protocol: "gemini", at: 1, tail: "tail" }] });
  st.services.handlers["keys.models"] = () => ({ models: [{ id: NEON, window: 1_000_000 }] });
  st.services.handlers["prefs.get"] = () => ({ values: { "proxy.rules": [] } });
  return st;
}
/** Сообщение человека принято; ход дошёл до нынешнего процесса agy — n-й ход этого процесса. */
const say = async (text: string, n: number, more: Record<string, unknown> = {}) => {
  expect((await st!.request("message", { to: CS, text, ...more }, PULT)).ok).toBe(true);
  await until(() => st!.agy(CS)?.prompts.length === n, `ход ${n} у agy`);
};
const row = () => st!.link.rows(CS).at(-1)?.row as any;

describe("движок agy", () => {
  // чьё: дизайн «Gemini во флоте» — узел «Движок agy»; факты опытов 2 дек.
  it("запуск: acp с папкой данных в папке Host, «разрешено всё» флагом, дверь прокси с позывным; session/new несёт папку, сервер инструментов флота формой ACP и добавку с позывным; модель — session/set_model; номер разговора — от agy", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await agy.settle();
    const proxyAt = (await st!.kernel.parts(s)).launch.proxy;
    expect(proxyAt).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(agy.command).toBe(AGY_BIN);
    expect(agy.args).toEqual(["acp", "--disable-telemetry", "--gemini-dir", join(st!.home, "agy"), "--dangerously-skip-permissions", "--cloud_code_endpoint", `${proxyAt}/agy/site%40laptop`]);
    expect(agy.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("1");
    expect(agy.requests.map((r) => r.method)).toEqual(["initialize", "session/new", "session/set_model"]);
    const opened = agy.of("session/new")[0];
    expect(opened.cwd).toBe(s.rec.cwd);
    expect(opened.mcpServers.find((x: { name: string }) => x.name === "fleet")).toEqual({
      type: "http", name: "fleet", url: "https://fleet.test/mcp", headers: [{ name: "Authorization", value: `Bearer ${st!.kernel.o.key}` }, { name: "x-sb-as", value: CS }],
    });
    expect(opened._meta.antigravity.systemPrompt.append).toContain(CS);
    expect(agy.of("session/set_model")).toEqual([{ sessionId: agy.sid, modelId: NEON }]);
    expect(agy.sid).not.toBe("");
    expect(s.rec.sessionId).toBe(agy.sid);
  });

  // чьё: слово пользователя 2 дек. — «протокол записи истории универсальный»; дизайн «Gemini во флоте», эталон 2 «тот же ход записями от любого харнеса»
  it("ход записями: входящее, ответ с рассуждением, текстом и вызовом команды, итог инструмента, ответ со счётом токенов и конец хода — места подряд; в ходе busy, после — idle", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("запусти echo", 1);
    expect(agy.prompts[0]).toEqual({ sessionId: agy.sid, prompt: [{ type: "text", text: "запусти echo" }] });
    await agy.settle();
    expect(s.state).toBe("busy");
    agy.think("нужна одна команда");
    agy.say("запускаю");
    agy.call("t1", "run_command", "execute", { CommandLine: "echo 1" });
    agy.result("t1", "1");
    agy.say("сделано");
    agy.end("end_turn", { inputTokens: 100, outputTokens: 20, cachedReadTokens: 5 });
    await until(() => s.state === "idle", "ход кончился");
    const got = st!.talk();
    expect(got.map((r) => [r.seq, r.kind])).toEqual([[1, "in"], [2, "out"], [3, "tool"], [4, "out"], [5, "end"]]);
    expect(got[0]).toMatchObject({ kind: "in", from: PULT, text: "запусти echo" });
    expect(got[1]).toMatchObject({
      kind: "out", harness: "agy", model: NEON,
      parts: [{ t: "think", text: "нужна одна команда" }, { t: "text", text: "запускаю" }, { t: "call", id: "t1", tool: "run_command", kind: "command", input: { command: "echo 1" } }],
    });
    expect(got[2]).toMatchObject({ kind: "tool", id: "t1", text: "1" });
    expect(got[3]).toMatchObject({ kind: "out", harness: "agy", parts: [{ t: "text", text: "сделано" }] });
    expect(got[3]!.kind === "out" && got[3]!.usage).toEqual({ in: 100, out: 20, cached: 5 });
    expect(got[4]).toMatchObject({ kind: "end", stop: "done", text: "сделано" });
  });

  // чьё: факт 2 дек. — session/cancel: ход кончается cancelled, сессия жива
  it("прерывание: срочное сообщение посреди хода — agy получил session/cancel, конец хода «прерван»; тот же процесс берёт следующий ход", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("долгая задача", 1);
    agy.say("начинаю");
    await say("стоп", 2, { priority: "now" });
    expect(agy.notes).toEqual([{ method: "session/cancel", params: { sessionId: agy.sid } }]);
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "стоп" }]);
    agy.say("остановился");
    agy.end();
    await until(() => st!.talk().filter((r) => r.kind === "end").length === 2 && s.state === "idle", "второй ход кончился");
    expect(st!.talk().flatMap((r) => (r.kind === "end" ? [r.stop] : []))).toEqual(["interrupted", "done"]);
    expect(st!.holders.spawns).toHaveLength(1);
  });

  // чьё: слово пользователя 4 нояб. — новая сессия в «разрешено всё»; факт — у agy это флаг запуска. Дизайн «Gemini во флоте», эталон 13
  it("эталон 13 «Разрешение и „разрешено всё“»: режим ask — после хода новый процесс без флага продолжает тот же разговор; вопрос agy о разрешении решает человек: «да» — allow_once, «нет» — reject_once", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const first = st!.agy(CS);
    expect(first.args).toContain("--dangerously-skip-permissions");
    await say("работай", 1);
    const r = await st!.request("session.update", { to: CS, patch: { mode: "ask" } }, PULT);
    expect(r.ok).toBe(true);
    expect((r.result as { later: string[] }).later).toContain("mode");
    // процесс меняется только после хода
    await first.settle();
    expect(st!.holders.spawns).toHaveLength(1);
    first.end();
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "новый процесс после хода");
    const second = st!.agy(CS);
    expect(second.args).not.toContain("--dangerously-skip-permissions");
    expect(second.requests.map((x) => x.method)).toEqual(["initialize", "session/resume", "session/set_model"]);
    expect(second.of("session/resume")[0]).toMatchObject({ sessionId: first.sid, cwd: s.rec.cwd });
    expect(s.rec.sessionId).toBe(first.sid);

    // вопрос о разрешении в ходе: ответ человека — выбор варианта agy
    await say("удали x", 1);
    const decided = async (id: string, answer: unknown) => {
      const early: { v?: unknown } = {};
      const asked = second.ask({ toolCallId: id, name: "run_command", rawInput: { CommandLine: "rm -rf x" } }, OPTIONS);
      void asked.then((v) => ((early.v = v), signal()));
      await until(() => row()?.ask?.id === id || early.v, `вопрос ${id} в строке`);
      // ответ пришёл agy раньше, чем человек его увидел, — его решил не человек
      expect(early.v).toBeUndefined();
      expect(row().ask).toMatchObject({ id, kind: "permission", tool: "run_command" });
      expect((await st!.request("answer", { to: CS, ask: id, answer }, PULT)).ok).toBe(true);
      return asked;
    };
    expect(await decided("p-1", "allow")).toEqual({ outcome: { outcome: "selected", optionId: "once" } });
    expect(await decided("p-2", { action: "deny", message: "не надо" })).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
    second.end();
    await until(() => s.state === "idle", "ход кончился");
  });

  // чьё: факт 2 дек. — с refresh-токеном agy обновляет вход мимо прокси и ломается; устав — вход человека не трогаем. Дизайн «Gemini во флоте», эталон 16
  it("эталон 16 «Запись-заглушка»: на Linux и WSL — запись входа без refresh-токена, вход consumer; на Windows файла нет; лежащий файл не переписывается", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const login = join(st!.home, "agy", "antigravity-cli", "antigravity-oauth-token");
    if (process.platform === "win32") expect(existsSync(login)).toBe(false);
    else {
      const text = readFileSync(login, "utf8");
      expect(JSON.parse(text)).toMatchObject({ auth_method: "consumer" });
      expect(text).not.toContain("refresh_token");
    }
    writeFileSync(login, JSON.stringify({ own: true }));
    await st!.open("other", GEMINI);
    expect(st!.agy("other@laptop").requests.map((x) => x.method)).toContain("session/new");
    expect(JSON.parse(readFileSync(login, "utf8"))).toEqual({ own: true });
  });

  // чьё: устав — «процесс claude умер — один resume»
  it("процесс умер: сессия поднята снова, новый процесс продолжает разговор agy — session/resume с его номером, а не session/new", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const first = st!.agy(CS);
    await say("раз", 1);
    first.end();
    await until(() => s.state === "idle", "ход кончился");
    expect(s.rec.sessionId).toBe(first.sid);
    first.exit(1, "упал");
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "resume");
    const second = st!.agy(CS);
    expect(second).not.toBe(first);
    expect(second.requests.map((x) => x.method)).toEqual(["initialize", "session/resume", "session/set_model"]);
    expect(second.of("session/resume")[0]).toMatchObject({ sessionId: first.sid, cwd: s.rec.cwd });
    expect(s.rec.sessionId).toBe(first.sid);
  });
});
