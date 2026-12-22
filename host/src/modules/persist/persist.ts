// Непрерывный режим: сессия с ключом persist работает до своего срока. Ход сменяется отдыхом, и машина будит её в названный час;
// час не назван — через REST_MS. Ход кончился или кончается — решает модель: слов, которые вернули бы ход, модуль не говорит.
// Текст режима и сводка — одним вложением во ввод: режим включён, срок изменён, контекст модели начат заново. Точкой fresh они не идут:
// у Codex и Antigravity её после сжатия нет. Сводку — файл рядом с данными Host — ведёт сама сессия; модуль её только читает.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { errFields, fill, Refusal, REST_MAX, sessionUpdate, termMs, type TalkRecord, type Usage } from "@sb/protocol";
import { anew, type Ctx, type HostApi, type Module, type SessionApi } from "../../core/contract.ts";
import { envelope } from "../chat/contract.ts";
import { MODE } from "./mode.ts";

/** Отдых, который сессия не назвала. */
export const REST_MS = 3_600_000;
/** Дольше этого таймер среды не держит: будильник встаёт заново. */
const TIMER_MAX = 2 ** 31 - 1;
const ATTACH = "persist";

/** Отдых: до какого часа и что проверить, проснувшись; без text — его поставила машина. */
type Rest = { until: number; text?: string };
/** Раздел сессии, пока режим включён. rest — отдых, в который она уйдёт или ушла (нет — ход прервали: стоит до ввода); next — отдых, названный
 *  в идущем ходе; gave — разговор харнеса, которому отдан текст режима; told — номер вложения с ним: ход мог его ещё не взять; spent — токены
 *  режима по запись разговора seen. */
type Part = { rest?: Rest; next?: Rest; gave: string[]; told?: string; spent: number; seen: number };

/** Всё, что вызов провёл через модель: вход с кэшем и выход. */
const tokens = (u: Usage): number => u.in + (u.cached ?? 0) + (u.written ?? 0) + u.out;
const live = (s: SessionApi) => s.state === "idle" || s.state === "busy" || s.state === "waiting";
const span = (ms: number): string => {
  const min = Math.max(1, Math.round(ms / 60_000)), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return [d && `${d} дн`, h % 24 && `${h % 24} ч`, !d && min % 60 && `${min % 60} мин`].filter(Boolean).join(" ");
};
const hour = (at: number): string => new Date(at).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

export function make(): Module {
  let host: HostApi;
  const timers = new Map<string, unknown>();
  /** файлы сводок по позывным: у убранной сессии номера уже не спросить */
  const sheets = new Map<string, string>();
  /** режим кончил срок, а не правка: слов «режим снят» не нужно */
  const ending = new Set<string>();

  const dir = () => join(host.dataDir, "persist");
  const sheetOf = (s: SessionApi) => join(dir(), `${s.serial}.md`);
  const read = (s: SessionApi): string => {
    try {
      return readFileSync(sheetOf(s), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw e;
    }
  };
  const part = (s: SessionApi) => s.store<Part>().get();
  const merge = (s: SessionApi, p: Partial<Part>) => s.store<Part>().update((cur) => cur && { ...cur, ...p });
  const fresh = (s: SessionApi): Part => ({ rest: { until: host.clock.now() + REST_MS }, gave: [], spent: 0, seen: s.info.seq });

  /** Вложение режима: хода оно не начинает. Прежнее, которое ход не взял, снимает drop. */
  function drop(s: SessionApi): void {
    const told = part(s)?.told;
    if (told) void s.cancel(told).catch(() => {});
  }
  function tell(s: SessionApi, text: string): string {
    const uuid = randomUUID();
    s.input(`<fleet kind="persist">\n${text}\n</fleet>`, { attach: ATTACH, uuid });
    return uuid;
  }
  function give(s: SessionApi): void {
    const sheet = read(s), till = s.spec.persist!;
    const text = fill(MODE, { till: `${hour(till)}, осталось ${span(till - host.clock.now())}`, sheet: sheetOf(s) });
    drop(s);
    merge(s, { told: tell(s, sheet ? `${text}\n## Сводка сейчас\n\n${sheet}` : text), gave: [s.info.sessionId] });
  }

  /** Ввод от машины: он будит свободную сессию, а посреди хода встаёт на границе шага. */
  function say(s: SessionApi, text: string): void {
    const from = `@${host.machine}`;
    s.input(envelope(from, "wake", text), { uuid: randomUUID(), from, words: text, tag: { kind: "wake" } });
  }

  /** Будильник сессии один: срок режима, а у свободной — и конец отдыха. Прошедший час будит сразу. */
  function arm(s: SessionApi): void {
    const cs = s.callsign;
    host.clock.clearTimeout(timers.get(cs));
    timers.delete(cs);
    const till = s.spec.persist, rest = s.state === "idle" ? part(s)?.rest : undefined;
    if (till === undefined || !live(s) || ending.has(cs)) return;
    const at = Math.min(till, rest?.until ?? till);
    timers.set(cs, host.clock.setTimeout(() => ring(cs), Math.min(TIMER_MAX, Math.max(0, at - host.clock.now()))));
  }

  function ring(cs: string): void {
    timers.delete(cs);
    const s = host.session(cs), p = s && part(s), now = host.clock.now();
    if (!p || s.spec.persist === undefined || host.signal.aborted) return;
    if (now >= s.spec.persist) return void over(s, p);
    if (s.state !== "idle" || !p.rest || now < p.rest.until) return arm(s);
    // этот отдых кончен: пока ход не назовёт другой, следующий — час
    merge(s, { rest: { until: now + REST_MS } });
    host.log.info("persist", { callsign: cs, kind: "woke", by: "hour" });
    say(s, `${hour(now)} — отдых кончился: настал час. ${p.rest.text ? `Проверить: ${p.rest.text}` : "Отдых назван не был — его поставила машина"}. До срока режима — ${span(s.spec.persist - now)}.`);
  }

  /** Срок режима вышел: ключ снят, и ход, который это услышит, кончается как обычный — зовёт человека. Прерванная сессия узнает со следующим вводом. */
  async function over(s: SessionApi, p: Part): Promise<void> {
    const cs = s.callsign, still = s.state === "idle" && !p.rest;
    ending.add(cs);
    try {
      await host.call(sessionUpdate, { to: cs, patch: { persist: null } });
      const text = "Срок непрерывного режима вышел, режим снят. Подведи итог: что сделано, что осталось; полезное другим запиши в память проекта.";
      if (still) tell(s, text);
      else say(s, text);
    } catch (e) {
      host.log.warn("persist", { callsign: cs, kind: "over", why: `срок режима вышел, а ключ не снят — ${errFields(e).why}` });
    } finally {
      ending.delete(cs);
    }
  }

  /** Ход кончился: расход — в счёт, отдых — названный или час. Прерванный ход оставляет сессию стоять до ввода; ход без слов модели
   *  (сжатие, очистка, команда) отдыха не меняет, если она его не назвала. */
  function ended(s: SessionApi, r: Extract<TalkRecord, { kind: "end" }>): void {
    const p = part(s);
    if (!p) return;
    const spent = (s.tail(p.seen) ?? []).reduce((n, x) => (x.kind === "out" && x.usage ? n + tokens(x.usage) : n), p.spent);
    const count = { spent, seen: r.seq };
    if (r.stop === "done" && !s.info.answered && !p.next) return void merge(s, count);
    const rest = r.stop === "interrupted" ? undefined : (p.next ?? { until: host.clock.now() + REST_MS });
    merge(s, { ...count, rest, next: undefined });
    if (rest) host.log.info("persist", { callsign: s.callsign, kind: "rest", named: !!p.next, until: rest.until });
  }

  return {
    name: "host-persist",
    start(h) {
      host = h;
      mkdirSync(dir(), { recursive: true });
      for (const s of host.sessions()) sheets.set(s.callsign, sheetOf(s));
    },
    stop() {
      for (const t of timers.values()) host.clock.clearTimeout(t);
    },
    spec: {
      // открытие прошедшего часа не проверяет: остановленную сессию, чей срок вышел, переносят вместе с ключом — она узнает об этом, поднявшись
      persist(v, s) {
        if (s && (v as number) <= host.clock.now()) throw new Refusal("bad_spec", "persist — час, до которого идёт режим, мс: названный уже прошёл");
      },
    },
    applied(s, keys) {
      if (!keys.includes("persist")) return;
      if (s.spec.persist === undefined) {
        drop(s);
        if (!ending.has(s.callsign)) tell(s, "Непрерывный режим снят: работай как обычно, конец хода — конец работы.");
        s.store<Part>().set(undefined);
      } else {
        if (!part(s)) s.store<Part>().set(fresh(s));
        give(s);
      }
      arm(s);
    },
    row(s) {
      const p = s.spec.persist === undefined ? undefined : part(s);
      if (!p) return {};
      return { spent: p.spent, ...(s.state === "idle" && p.rest ? { rest: { until: p.rest.until, text: p.rest.text ?? "" } } : {}) };
    },
    requests: {
      "session.rest"({ to, in: term, text }: { to: string; in: string; text: string }, ctx: Ctx) {
        if (ctx.from !== to) throw new Refusal("not_owner", `${to}: отдых называет сама сессия — to: свой позывной`);
        const s = host.session(to)!, till = s.spec.persist, ms = termMs(term);
        if (till === undefined || !part(s)) throw new Refusal("not_persist", `${to}: сессия не в непрерывном режиме — отдыхать не от чего: закончи ход`);
        if (ms > REST_MAX) throw new Refusal("bad_input", `in: ${term} — отдых не длиннее ${REST_MAX / 3_600_000} ч`);
        const until = Math.min(host.clock.now() + ms, till);
        merge(s, { next: { until, text } });
        return { until };
      },
      "session.sheet": ({ to }: { to: string }) => ({ text: read(host.session(to)!) }),
    },
    on: {
      state(s, state, was) {
        sheets.set(s.callsign, sheetOf(s));
        if (s.spec.persist === undefined) return;
        if (was === "starting" && live(s)) {
          if (!part(s)) s.store<Part>().set(fresh(s));
          if (anew(s, part(s)!.gave)) give(s);
        }
        arm(s);
      },
      record(s, r) {
        if (s.spec.persist === undefined || !part(s)) return;
        if (r.kind === "mark" && (r.what === "compact" || r.what === "clear")) give(s);
        if (r.kind === "end" && !r.under) ended(s, r);
      },
      removed(cs) {
        host.clock.clearTimeout(timers.get(cs));
        timers.delete(cs);
        const sheet = sheets.get(cs);
        sheets.delete(cs);
        if (sheet) rmSync(sheet, { force: true });
      },
    },
  };
}
