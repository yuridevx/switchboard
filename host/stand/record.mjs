// Запись настоящего движка для стенда: настоящий SDK и настоящий claude закреплённой версии против двойника модели коробки.
//   node host/stand/record.mjs [сценарий…]   → host/stand/recorded/<версия SDK>/<сценарий>.jsonl
// Запускает сессия при смене версии движка: эталон стенда красный, пока папка записи названа другой версией.
// Одна запись — две стороны одного хода общим счётом строк файла:
//   in, out — строки на границе процесса (ввод SDK → процесс, вывод процесса), как их видит держатель;
//   msg     — сообщение, которое SDK отдал ядру: номером строки вывода, из которой оно получено (сверено: равно ей целиком);
//   ask     — вопрос разрешения, как его получил canUseTool; answer — ответ на него;
//   attach  — второй query() подключён к тому же живому процессу.
// Номера сообщений, запросов, сессии, времена и пути заменены постоянными: разница двух записей — смена поведения, а не случайные номера.
// Команда сама проверяет записанное (check): запись, не прошедшая проверку, на диск не ложится.
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import * as sdk from "@anthropic-ai/claude-agent-sdk";
import { serve } from "../../tools/box/model.mjs";
import { say, tool, turn } from "../../tools/fleet/turn.mjs";

const here = dirname(fileURLToPath(import.meta.url));
// версия закреплена точно в зависимостях Host
const version = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).dependencies["@anthropic-ai/claude-agent-sdk"];
const LIMIT_MS = 120_000; // предел одного сценария
const PORT = 18_999;

/** Процесс claude глазами SDK — как у держателя Host: kill SDK не слышит, detach — хозяин ушёл, процесс живёт. */
class Tap extends EventEmitter {
  stdout = new PassThrough();
  killed = false;
  exitCode = null;
  on_ = true;
  constructor(rec) {
    super();
    this.stdin = new Writable({
      write: (chunk, _enc, done) => {
        if (this.on_) rec.toProc(chunk);
        done();
      },
      final: (done) => done(),
    });
  }
  kill() {
    return false;
  }
  detach() {
    this.on_ = false;
  }
}

/** Один сценарий: процесс, его хозяева по очереди и общий счёт событий. */
class Recording {
  events = [];
  child = null;
  tap = null;
  /** события, которых ждёт сценарий */
  waits = [];
  cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "sb-rec-work-")));
  config = realpathSync.native(mkdtempSync(join(tmpdir(), "sb-rec-config-")));
  inBuf = "";
  outBuf = "";

  push(e) {
    this.events.push(e);
    for (const w of [...this.waits]) if (w.cond(e)) (this.waits.splice(this.waits.indexOf(w), 1), w.done(e));
  }
  /** Дождаться события записи. */
  until(what, cond) {
    const was = this.events.find(cond);
    if (was) return Promise.resolve(was);
    return new Promise((done, fail) => {
      const t = setTimeout(() => fail(new Error(`не дождался: ${what}`)), LIMIT_MS);
      this.waits.push({ cond, done: (e) => (clearTimeout(t), done(e)) });
    });
  }
  lines(buf, chunk, at) {
    buf += chunk.toString("utf8");
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) if (buf.slice(0, i).trim()) this.push({ at, line: JSON.parse(buf.slice(0, i)) });
    return buf;
  }
  toProc(chunk) {
    this.inBuf = this.lines(this.inBuf, chunk, "in");
    this.child.stdin.write(chunk);
  }
  /** spawnClaudeCodeProcess: первый раз — запуск, дальше — подключение к живому процессу. */
  hold = (o) => {
    this.tap?.detach();
    const tap = (this.tap = new Tap(this));
    if (!this.child) {
      this.child = spawn(o.command, o.args, { cwd: o.cwd, env: o.env, stdio: ["pipe", "pipe", "inherit"] });
      this.child.stdout.on("data", (b) => {
        // хозяину — те же байты, после записи строк: сообщение SDK встаёт в счёт после своей строки
        this.outBuf = this.lines(this.outBuf, b, "out");
        this.tap.stdout.write(b);
      });
      this.child.on("exit", (code) => ((this.tap.exitCode = code ?? 1), this.tap.stdout.end(), this.tap.emit("exit", code, null)));
    } else this.push({ at: "attach" });
    return tap;
  };
  /** query() настоящего SDK: сообщения — в запись номером своей строки. */
  query(n, prompt, options) {
    const q = sdk.query({
      prompt,
      options: {
        cwd: this.cwd, model: "claude-haiku-5-5", includePartialMessages: true, spawnClaudeCodeProcess: this.hold,
        env: { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT}`, ANTHROPIC_API_KEY: "box", CLAUDE_CONFIG_DIR: this.config, DISABLE_UPDATES: "1", CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1" },
        canUseTool: async (name, input, opts) => {
          this.push({ at: "ask", q: n, tool: name, input, toolUseID: opts.toolUseID });
          const result = await this.answer(n, opts.toolUseID, input);
          if (result) this.push({ at: "answer", q: n, toolUseID: opts.toolUseID, result });
          return result ?? new Promise(() => {});
        },
        ...options,
      },
    });
    void (async () => {
      for await (const m of q) {
        const line = this.events.findLast((e) => e.at === "out" && e.line.uuid && e.line.uuid === m.uuid);
        if (!line || JSON.stringify(line.line) !== JSON.stringify(m)) throw new Error(`сообщение ${m.type} не равно строке вывода процесса`);
        this.push({ at: "msg", q: n, of: this.events.indexOf(line), type: m.type, ...(m.subtype ? { subtype: m.subtype } : {}), ...(m.type === "system" && m.state ? { state: m.state } : {}) });
      }
    })().catch((e) => this.push({ at: "error", q: n, error: String(e.message ?? e) }));
    return q;
  }
  /** как отвечать на вопрос разрешения: сценарий подменяет */
  answer = async (_q, _id, input) => ({ behavior: "allow", updatedInput: input });
  idle = (n) => this.until(`ход кончен у query ${n}`, (e) => e.at === "msg" && e.q === n && e.subtype === "session_state_changed" && e.state === "idle");
  close() {
    this.child?.kill("SIGKILL");
    rmSync(this.cwd, { recursive: true, force: true });
    rmSync(this.config, { recursive: true, force: true });
  }
}

/** Ввод сессии: сообщения по одному, поток открыт до конца сценария. */
function input() {
  const queue = [];
  let wake = null;
  return {
    say: (content) => (queue.push({ type: "user", message: { role: "user", content }, parent_tool_use_id: null }), wake?.()),
    stream: (async function* () {
      for (;;) {
        while (queue.length) yield queue.shift();
        await new Promise((r) => (wake = r));
      }
    })(),
  };
}

const BYPASS = { permissionMode: "bypassPermissions", allowDangerouslySkipPermissions: true };
const count = (r, cond) => r.events.filter(cond).length;

const SCENARIOS = {
  // ход с инструментом: вызов, итог инструмента, ответ текстом
  tool: {
    async run(r) {
      const i = input();
      r.query(1, i.stream, BYPASS);
      i.say(turn(tool("Bash", { command: "echo 1" }), say("готово {итог 1}")));
      await r.idle(1);
    },
    check: (r) => count(r, (e) => e.at === "msg" && e.type === "result" && e.subtype === "success") === 1 || "итог хода не один",
  },
  // вопрос разрешения: инструмент ждёт ответа canUseTool
  ask: {
    async run(r) {
      const i = input();
      r.query(1, i.stream, { permissionMode: "default" });
      i.say(turn(tool("Write", { file_path: join(r.cwd, "a.txt"), content: "1" }), say("записал")));
      await r.idle(1);
    },
    check: (r) => (count(r, (e) => e.at === "ask") === 1 && count(r, (e) => e.at === "answer") === 1) || "вопрос разрешения не один",
  },
  // прерывание посреди инструмента: итог хода называет прерывание
  interrupt: {
    async run(r) {
      const i = input();
      const q = r.query(1, i.stream, BYPASS);
      i.say(turn(tool("Bash", { command: "sleep 60" }), say("дождался")));
      await r.until("вызов инструмента", (e) => e.at === "msg" && e.type === "assistant");
      await q.interrupt();
      await r.idle(1);
    },
    check: (r) => count(r, (e) => e.at === "msg" && e.type === "result" && e.subtype !== "success") === 1 || "прерванный ход не дал итога с отказом",
  },
  // второе подключение к живому процессу посреди хода: инструмент ещё идёт, ход доводит второй query()
  "attach-run": {
    async run(r) {
      const i = input();
      r.query(1, i.stream, BYPASS);
      i.say(turn(tool("Bash", { command: "sleep 3; echo 1" }), say("готово {итог 1}")));
      const init = await r.until("init", (e) => e.at === "msg" && e.subtype === "init");
      await r.until("вызов инструмента", (e) => e.at === "msg" && e.type === "assistant");
      r.query(2, input().stream, { ...BYPASS, resume: r.events[init.of].line.session_id });
      await r.idle(2);
    },
    check: (r) => {
      const at = r.events.findIndex((e) => e.at === "attach");
      if (count(r, (e) => e.at === "msg" && e.q === 2 && e.type === "result" && e.subtype === "success") !== 1) return "второй query() не получил итог хода";
      return r.events.slice(at).every((e) => e.at !== "msg" || e.q === 2) || "после подключения сообщение ушло прежнему query()";
    },
  },
  // второе подключение при ждущем вопросе разрешения: вопрос приходит заново с тем же номером, ответ второго query() доводит ход
  "attach-ask": {
    async run(r) {
      const i = input();
      r.answer = async (q, _id, given) => (q === 1 ? null : { behavior: "allow", updatedInput: given });
      r.query(1, i.stream, { permissionMode: "default" });
      i.say(turn(tool("Write", { file_path: join(r.cwd, "a.txt"), content: "1" }), say("записал")));
      const init = await r.until("init", (e) => e.at === "msg" && e.subtype === "init");
      await r.until("вопрос разрешения", (e) => e.at === "ask" && e.q === 1);
      r.query(2, input().stream, { permissionMode: "default", resume: r.events[init.of].line.session_id });
      await r.idle(2);
    },
    check: (r) => {
      const asks = r.events.filter((e) => e.at === "ask");
      if (asks.length !== 2 || asks[0].toolUseID !== asks[1].toolUseID || asks[1].q !== 2) return "вопрос не пришёл второму query() заново с тем же номером";
      return count(r, (e) => e.at === "msg" && e.q === 2 && e.type === "result" && e.subtype === "success") === 1 || "второй query() не довёл ход";
    },
  },
};

/** Порядок записи — причинный, а не по часам: строки процесса — как шли; сообщение — сразу за своей строкой; вопрос разрешения — сразу за
 *  строкой вывода, которая его принесла (запрос процесса или ответ на приветствие со ждущими вопросами); ответ — сразу за вопросом.
 *  Насколько SDK отстаёт от трубы, зависит от часов машины: в записи этого нет. */
function causal(events) {
  const after = new Map();
  const put = (cause, e) => after.set(cause, [...(after.get(cause) ?? []), e]);
  let ask = null;
  events.forEach((e, i) => {
    if (e.at === "msg") put(events[e.of], e);
    else if (e.at === "ask") put(events.slice(0, i).findLast((x) => x.at === "out" && JSON.stringify(x.line).includes(`"${e.toolUseID}"`)), (ask = e));
    else if (e.at === "answer") put(ask, e);
  });
  const out = [];
  const walk = (e) => (out.push(e), (after.get(e) ?? []).forEach(walk));
  events.filter((e) => e.at === "in" || e.at === "out" || e.at === "attach").forEach(walk);
  if (out.length !== events.length) throw new Error("у события записи нет причины среди строк процесса");
  return out.map((e) => (e.at === "msg" ? { ...e, of: out.indexOf(events[e.of]) } : e));
}

/** Постоянные номера, времена и пути вместо случайных. */
function normalize(events, r) {
  let text = events.map((e) => JSON.stringify(e)).join("\n");
  // папка в трёх видах: как есть, строкой JSON (Windows) и именем папки памяти Claude — всё, кроме букв и цифр, заменено дефисом
  for (const [dir, name] of [[r.cwd, "/rec/work"], [r.config, "/rec/config"], [homedir(), "/rec/home"]]) text = text.replaceAll(dir, name).replaceAll(JSON.stringify(dir).slice(1, -1), name).replaceAll(dir.replace(/[^a-zA-Z0-9]/g, "-"), name.replace(/[^a-zA-Z0-9]/g, "-"));
  const order = (re, to) => {
    const seen = new Map();
    text = text.replace(re, (m) => seen.get(m) ?? (seen.set(m, to(seen.size + 1)), seen.get(m)));
  };
  order(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
  order(/(?<="request_id":")[^"]+/g, (n) => `req-${n}`);
  order(/(?<="task_id":")[^"]+/g, (n) => `task-${n}`);
  order(/(?<="run_id":")[^"]+/g, (n) => `run-${n}`);
  order(/\b(msg|toolu)_box_[a-z0-9]+/g, (n) => `id_box_${n}`);
  const fix = (v, key) => {
    if (Array.isArray(v)) return v.map((x) => fix(x, key));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x, k)]));
    if (typeof v === "number" && /(_ms|Ms|_usd|USD|pid|_at|timestamp)$/i.test(key ?? "")) return 0;
    if (typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(v)) return "2026-01-01T00:00:00.000Z";
    return v;
  };
  return text.split("\n").map((l) => JSON.stringify(fix(JSON.parse(l)))).join("\n") + "\n";
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SCENARIOS);
const model = await serve(PORT);
const dir = join(here, "recorded", version);
mkdirSync(dir, { recursive: true });
let failed = 0;
for (const name of names) {
  const s = SCENARIOS[name];
  if (!s) throw new Error(`нет сценария ${name}; есть: ${Object.keys(SCENARIOS).join(", ")}`);
  const r = new Recording();
  try {
    await Promise.race([s.run(r), r.until("ошибка", (e) => e.at === "error").then((e) => Promise.reject(new Error(e.error)))]);
    const bad = s.check(r);
    if (bad !== true) throw new Error(bad);
    writeFileSync(join(dir, `${name}.jsonl`), normalize(causal(r.events), r));
    console.log(`✓ ${name} · событий ${r.events.length} · строк процесса ${count(r, (e) => e.at === "in" || e.at === "out")} · сообщений ${count(r, (e) => e.at === "msg")}`);
  } catch (e) {
    failed++;
    console.log(`✗ ${name} · ${e.message}`);
  } finally {
    r.close();
  }
}
model.close?.();
process.exit(failed ? 1 : 0);
