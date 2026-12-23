// Эталон таблицы переходов сессии: каждая пара «состояние × событие» рисунка дизайна «Сессия: переходы по одному, по таблице» даёт свой исход.
// Источник свойств — нынешнее поведение кода (чьё: код), снятое до перестройки ведения сессии на очередь событий: перестройка его не меняет.
// Состояния: остановлена, поднимается, свободна, занята, снимается, сбой. События — запросы (запуск, остановка, перезапуск, откат, удаление,
// правка документа) и события процесса (готов, ход, конец хода, вышел, остановка ОС). Пары, которых не бывает (у остановленной нет процесса),
// в таблице стоят как null.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HostApi, Module } from "../src/core/contract.ts";
import type { Session } from "../src/core/session.ts";
import { stand, until, type FakeProc, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const PULT = "pult~yuri@example.com";
const CS = "site@laptop";
const user = (uuid: string, content: unknown) => ({ type: "user", uuid, message: { role: "user", content } });
const bot = (uuid: string, text: string) => ({ type: "assistant", uuid, message: { role: "assistant", content: [{ type: "text", text }] } });
const SAID = [user("h1", "Почини меню"), bot("a1", "починил"), user("h2", "Теперь подвал"), bot("a2", "сделал")];

type State = "stopped" | "starting" | "idle" | "busy" | "stopping" | "failed";
type Event = "start" | "stop" | "restart" | "rewind" | "remove" | "edit" | "ready" | "turn" | "end" | "exit" | "os_stop";
/** Исход пары. state — где сессия оказалась (gone — её больше нет); spawns — сколько процессов поднято сверх стоявшего; word — слово отказа запроса;
 *  later — правка документа ответила «после хода»; stopped — что в записи о желаемом; step — что должно случиться, чтобы исход настал:
 *  turn — кончился идущий ход, limit — вышел предел ступени снятия (процесс на закрытие ввода не вышел). */
type Out = { state: State | "gone"; spawns: number; word?: string; later?: boolean; stopped?: boolean; step?: "turn" | "limit" };

const TABLE: Record<State, Record<Event, Out | null>> = {
  stopped: {
    start: { state: "idle", spawns: 1, stopped: false },
    stop: { state: "stopped", spawns: 0, stopped: true },
    restart: { state: "idle", spawns: 1, stopped: false },
    rewind: { state: "stopped", spawns: 0, word: "stopped" },
    remove: { state: "gone", spawns: 0 },
    edit: { state: "stopped", spawns: 0, later: false },
    ready: null, turn: null, end: null, exit: null, os_stop: null,
  },
  starting: {
    start: { state: "starting", spawns: 0 },
    stop: { state: "stopped", spawns: 0, stopped: true },
    restart: { state: "starting", spawns: 0 },
    rewind: { state: "starting", spawns: 0, word: "stopped" },
    remove: { state: "gone", spawns: 0 },
    // процесс поднимается: что он успел взять из документа, неизвестно — правка вступит в силу после хода (hostcore-sessions-9)
    edit: { state: "starting", spawns: 0, later: true },
    ready: { state: "idle", spawns: 0 },
    // состояние, названное до готовности, сессия берёт при готовности
    turn: { state: "starting", spawns: 0 },
    end: null,
    // первый сбой до готовности — поднять снова, один раз
    exit: { state: "idle", spawns: 1 },
    os_stop: { state: "stopped", spawns: 0, stopped: false },
  },
  idle: {
    start: { state: "idle", spawns: 0 },
    stop: { state: "stopped", spawns: 0, stopped: true },
    restart: { state: "idle", spawns: 1 },
    rewind: { state: "idle", spawns: 1 },
    remove: { state: "gone", spawns: 0 },
    // папка — просьба о новом процессе в ней: свободная сессия переходит сразу, занятая — после хода
    edit: { state: "idle", spawns: 1, later: false },
    ready: null,
    turn: { state: "busy", spawns: 0 },
    end: null,
    exit: { state: "idle", spawns: 1 },
    os_stop: { state: "stopped", spawns: 0, stopped: false },
  },
  busy: {
    start: { state: "busy", spawns: 0 },
    stop: { state: "stopped", spawns: 0, stopped: true },
    restart: { state: "idle", spawns: 1, step: "turn" },
    rewind: { state: "idle", spawns: 1 },
    remove: { state: "gone", spawns: 0 },
    edit: { state: "busy", spawns: 0, later: true },
    ready: null, turn: null,
    end: { state: "idle", spawns: 0 },
    exit: { state: "idle", spawns: 1 },
    os_stop: { state: "stopped", spawns: 0, stopped: false },
  },
  stopping: {
    // желаемое записано: процесс доснимается и поднимается снова (до перестройки запуск у снимаемой сессии молча терялся)
    start: { state: "idle", spawns: 1, stopped: false, step: "limit" },
    stop: { state: "stopped", spawns: 0, stopped: true, step: "limit" },
    restart: { state: "stopped", spawns: 0, stopped: true, step: "limit" },
    rewind: { state: "stopped", spawns: 0, word: "stopped", step: "limit" },
    remove: { state: "gone", spawns: 0, step: "limit" },
    edit: { state: "stopped", spawns: 0, later: true, step: "limit" },
    ready: null, turn: null, end: null,
    exit: { state: "stopped", spawns: 0, stopped: true },
    os_stop: { state: "stopped", spawns: 0, stopped: true },
  },
  failed: {
    start: { state: "idle", spawns: 1, stopped: false },
    stop: { state: "stopped", spawns: 0, stopped: true },
    restart: { state: "idle", spawns: 1, stopped: false },
    rewind: { state: "failed", spawns: 0, word: "stopped" },
    remove: { state: "gone", spawns: 0 },
    edit: { state: "failed", spawns: 0, later: false },
    ready: null, turn: null, end: null, exit: null, os_stop: null,
  },
};

/** Модуль стенда: перезапуск сессии просит модуль — входом сессии глазами модуля. */
function asker(): { mod: Module; host: () => HostApi } {
  let host!: HostApi;
  return { mod: { name: "asker", start: (h) => void (host = h) }, host: () => host };
}

function withTalk(s: Stand): void {
  (s.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionMessages" ? SAID : {}) });
}

const proc = (): FakeProc => st!.holders.procs.get(CS)!;
/** Запрос, чей ответ тест заберёт позже: отказ не теряется и не роняет тест. */
const ask = (type: string, fields: Record<string, unknown> = {}) => st!.request(type, { to: CS, ...fields }, PULT);

/** Привести сессию в состояние. pending — запрос, который ещё идёт: остановка у «снимается», запуск у «поднимается». */
async function bring(state: State, s: Session): Promise<{ pending: Promise<unknown> } | undefined> {
  if (state === "idle") return;
  if (state === "busy") {
    proc().play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => s.state === "busy", "занята");
    return;
  }
  if (state === "stopping") {
    // процесс на закрытие ввода не выходит: сессия стоит в «снимается» до предела ступени
    proc().noClose = true;
    const stopping = ask("session.stop");
    await until(() => s.state === "stopping" && st!.holders.ops.some((o) => o.op === "close_input"), "снимается");
    return { pending: stopping };
  }
  await ask("session.stop");
  if (state === "stopped") return;
  // поднимается: процесс молчит на initialize
  st!.holders.failInitNext = state === "failed" ? 2 : 1;
  const starting = ask("session.start");
  await until(() => proc()?.failInit && proc().initializes === 1 && s.state === "starting", "поднимается");
  if (state === "starting") return { pending: starting };
  const first = proc();
  first.exit(1, "упал до готовности");
  await until(() => proc() && proc() !== first && proc().initializes === 1, "вторая попытка");
  proc().exit(1, "упал снова");
  await until(() => s.state === "failed", "сбой");
  await starting;
}

describe("эталон таблицы переходов сессии (чьё: код)", () => {
  for (const state of Object.keys(TABLE) as State[]) {
    for (const event of Object.keys(TABLE[state]) as Event[]) {
      const out = TABLE[state][event];
      if (!out) continue;
      it(`${state} × ${event} → ${out.state}${out.spawns ? `, процессов +${out.spawns}` : ""}${out.word ? `, отказ ${out.word}` : ""}${out.step ? `, после: ${out.step}` : ""}`, async () => {
        const a = asker();
        st = await stand({ modules: [a.mod] });
        const { s } = await st.open("site");
        withTalk(st);
        const dir = join(st.dir, "other");
        mkdirSync(dir);
        const pending = (await bring(state, s))?.pending;
        const spawns = st.holders.spawns.length;
        const exists = () => st!.kernel.sessions.has(CS);

        let reply: Promise<any> | undefined;
        if (event === "start") reply = ask("session.start");
        else if (event === "stop") reply = ask("session.stop");
        else if (event === "remove") reply = ask("session.remove");
        else if (event === "rewind") reply = ask("session.rewind", { upto: "h2" });
        else if (event === "edit") reply = ask("session.update", { patch: { cwd: dir } });
        else if (event === "restart") void st.kernel.sessions.get(CS)!.restart(PULT).catch(() => {});
        else if (event === "ready") proc().init();
        else if (event === "turn") proc().play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
        else if (event === "end") {
          proc().play("tool", (m) => m.type === "result");
          proc().play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
        } else if (event === "exit") proc().exit(1, "упал");
        else if (event === "os_stop") proc().exit(0, "", null, true);

        if (out.step === "turn") {
          // до конца хода ничего не происходит: тот же процесс, сессия занята
          if (reply) await reply;
          await proc().settle();
          expect([s.state, st.holders.spawns.length - spawns]).toEqual(["busy", 0]);
          proc().play("tool", (m) => m.type === "result");
          proc().play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
        }
        if (out.step === "limit") {
          // запрос, который снятия не ждёт, отвечает до предела; остановка, удаление и запуск — после него
          if (reply && event !== "stop" && event !== "remove" && event !== "start") await reply;
          await st.clock.due(30_000);
        }
        // вторая попытка после сбоя до готовности — обычный процесс: отвечает на initialize сам
        const want = out.state;
        await until(() => (want === "gone" ? !exists() : exists() && s.state === want) && st!.holders.spawns.length - spawns === out.spawns, `${state} × ${event}: ${want}, процессов +${out.spawns}`);
        const r = reply ? await reply : undefined;
        // сессия осталась «поднимается»: запрос запуска ещё идёт — его исход проверен в своей клетке, здесь процесс отвечает после проверок
        if (pending && want !== "starting") await pending;
        // после исхода ничего больше не поднимается и не меняется: всё, что процесс и ядро успели сказать, разобрано
        if (want !== "gone" && proc()?.alive && s.state !== "starting") await proc().settle();
        expect(want === "gone" ? "gone" : s.state).toBe(want);
        expect(st.holders.spawns.length - spawns).toBe(out.spawns);
        if (r) expect(r.ok ? undefined : r.error).toBe(out.word);
        if (out.later !== undefined) expect((r.result.later as string[]).includes("cwd")).toBe(out.later);
        if (out.stopped !== undefined) expect(s.rec.stopped).toBe(out.stopped);
        // процесс снятой, остановленной и сбойной сессии не жив
        if (want === "gone" || want === "stopped" || want === "failed") expect(st.holders.procs.get(CS)?.alive ?? false).toBe(false);
        if (want === "starting") {
          proc().init();
          await pending;
        }
      });
    }
  }
});
