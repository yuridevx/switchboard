// Непрерывный режим: сессия с ключом persist работает до своего срока. Ход кончился — через REST_MS машина будит её;
// ждёт сессия не сама, а тикетом. Ход кончился или кончается — решает модель: слов, которые вернули бы ход, модуль не говорит.
// Текст режима и сводка — одним вложением во ввод: режим включён, срок изменён, контекст модели начат заново. Точкой fresh они не идут:
// у Codex и Antigravity её после сжатия нет. Сводку — файл рядом с данными Host — ведёт сама сессия; модуль её только читает.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { errFields, fill, isReady, Refusal, sessionUpdate, type TalkRecord, type Usage } from "@sb/protocol";
import { anew, type HostApi, type Module, type SessionApi, wiped } from "../../core/contract.ts";
import { envelope } from "../chat/contract.ts";
import { dictionaryOf } from "../work/contract.ts";
import { MODE } from "./mode.ts";

/** Отдых после хода: короче часа — срока кеша Claude, иначе побудка приходит на остывший разговор. */
export const REST_MS = 55 * 60_000;
/** Дольше этого таймер среды не держит: будильник встаёт заново. */
const TIMER_MAX = 2 ** 31 - 1;
const ATTACH = "persist";

/** Раздел сессии, пока режим включён. rest — отдых, в который она уйдёт или ушла (нет — ход прервали: стоит до ввода);
 *  gave — разговор харнеса, которому отдан текст режима; told — номер вложения с ним: ход мог его ещё не взять; spent — токены режима по запись
 *  разговора seen. */
type Part = { rest?: { until: number }; gave: string[]; told?: string; spent: number; seen: number };

/** Всё, что вызов провёл через модель: вход с кэшем и выход. */
const tokens = (u: Usage): number => u.in + (u.cached ?? 0) + (u.written ?? 0) + u.out;
const span = (ms: number): string => {
  const min = Math.max(1, Math.round(ms / 60_000)), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return [d && `${d} дн`, h % 24 && `${h % 24} ч`, !d && min % 60 && `${min % 60} мин`].filter(Boolean).join(" ");
};
const hour = (at: number): string => new Date(at).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

export function make(): Module {
  let host: HostApi;
  /** будильник сессии */
  const alarms = new Map<string, unknown>();
  /** тексты режима, прочитанные к запуску процесса */
  const texts = new Map<string, string>();

  const dir = () => join(host.dataDir, "persist");
  const sheetOf = (serial: string) => join(dir(), `${serial}.md`);
  const read = (s: SessionApi): string => {
    try {
      return readFileSync(sheetOf(s.serial), "utf8");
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
  /** Текст режима: свой у проекта — из словаря его определения, иначе из сборки. Службы не ответили — тоже из сборки: режим без текста не идёт. */
  async function modeOf(s: SessionApi): Promise<string> {
    if (!s.spec.project) return MODE;
    try {
      return (await dictionaryOf(host, s.spec.project)).persist ?? MODE;
    } catch (e) {
      host.log.warn("persist", { callsign: s.callsign, kind: "text", why: `текст режима проекта не получен — сессии идёт текст флота: ${errFields(e).why}` });
      return MODE;
    }
  }
  /** mode — текст, который запуск уже прочёл: с ним вложение встаёт раньше первого сообщения. */
  async function give(s: SessionApi, mode?: string): Promise<void> {
    const raw = mode ?? (await modeOf(s)), till = s.spec.persist;
    // пока шёл ответ служб, режим сняли
    if (till === undefined || !part(s)) return;
    const sheet = read(s);
    const text = fill(raw, { till: `${hour(till)}, осталось ${span(till - host.clock.now())}`, sheet: sheetOf(s.serial) });
    drop(s);
    merge(s, { told: tell(s, sheet ? `${text}\n## Сводка сейчас\n\n${sheet}` : text), gave: [s.info.sessionId] });
  }

  /** Ввод от машины: он будит свободную сессию, а посреди хода встаёт на границе шага. */
  function say(s: SessionApi, text: string): void {
    const from = `@${host.machine}`;
    s.input(envelope(from, "wake", text), { uuid: randomUUID(), from, words: text, tag: { kind: "wake" } });
  }

  function disarm(cs: string): void {
    host.clock.clearTimeout(alarms.get(cs));
    alarms.delete(cs);
  }
  /** Будильник сессии один: срок режима, а у свободной — и конец отдыха. Прошедший час будит сразу. */
  function arm(s: SessionApi): void {
    const cs = s.callsign;
    disarm(cs);
    const till = s.spec.persist, rest = s.state === "idle" ? part(s)?.rest : undefined;
    if (till === undefined || !isReady(s.state)) return;
    const at = Math.min(till, rest?.until ?? till);
    alarms.set(cs, host.clock.setTimeout(() => ring(cs), Math.min(TIMER_MAX, Math.max(0, at - host.clock.now()))));
  }

  function ring(cs: string): void {
    const s = host.session(cs), p = s && part(s), now = host.clock.now();
    if (!p || s.spec.persist === undefined || host.signal.aborted) return;
    if (now >= s.spec.persist) return void over(s, p);
    if (s.state !== "idle" || !p.rest || now < p.rest.until) return arm(s);
    // ход без слов модели отдыха не ставит — следующий уже назначен
    merge(s, { rest: { until: now + REST_MS } });
    host.log.info("persist", { callsign: cs, kind: "woke" });
    say(s, `${hour(now)} — прошло ${REST_MS / 60_000} минут с конца хода. До срока режима — ${span(s.spec.persist - now)}.`);
  }

  /** Срок режима вышел: ключ снят, и ход, который это услышит, кончается как обычный — зовёт человека. Прерванная сессия узнает со следующим вводом. */
  async function over(s: SessionApi, p: Part): Promise<void> {
    const cs = s.callsign, still = s.state === "idle" && !p.rest;
    // раздела нет раньше, чем снят ключ: правка узнаёт по нему, что режим кончил срок, и слов «снят» не говорит
    drop(s);
    s.store<Part>().set(undefined);
    try {
      await host.call(sessionUpdate, { to: cs, patch: { persist: null } });
      const text = "Срок непрерывного режима вышел, режим снят. Подведи итог: что сделано, что осталось; полезное другим запиши в память проекта.";
      if (still) tell(s, text);
      else say(s, text);
    } catch (e) {
      s.store<Part>().set(p);
      host.log.warn("persist", { callsign: cs, kind: "over", why: `срок режима вышел, а ключ не снят — ${errFields(e).why}` });
    }
  }

  /** Ход кончился: расход — в счёт, отдых — с этого часа. Ход прервали — сессия стоит до ввода: своё слово человека, срочное сообщение или весть о
   *  смерти процесса начнут другой ход. Ход без слов модели (сжатие, очистка, команда) отдыха не меняет; служебный ход Host — чем бы он ни кончился. */
  function ended(s: SessionApi, r: Extract<TalkRecord, { kind: "end" }>): void {
    const p = part(s);
    if (!p) return;
    const spent = (s.tail(p.seen) ?? []).reduce((n, x) => (x.kind === "out" && x.usage ? n + tokens(x.usage) : n), p.spent);
    const count = { spent, seen: r.seq };
    if (s.info.service || (r.stop === "done" && !s.info.answered)) return void merge(s, count);
    const rest = r.stop === "interrupted" ? undefined : { until: host.clock.now() + REST_MS };
    merge(s, { ...count, rest });
    if (rest) host.log.info("persist", { callsign: s.callsign, kind: "rest", until: rest.until });
  }

  return {
    name: "host-persist",
    start(h) {
      host = h;
      mkdirSync(dir(), { recursive: true });
    },
    stop() {
      for (const cs of [...alarms.keys()]) disarm(cs);
    },
    spec: {
      // открытие прошедшего часа не проверяет: остановленную сессию, чей срок вышел, переносят вместе с ключом — она узнает об этом, поднявшись
      persist(v, s) {
        if (s && (v as number) <= host.clock.now()) throw new Refusal("bad_spec", "persist — час, до которого идёт режим, мс: названный уже прошёл");
      },
    },
    // сводка — память сессии о деле: переезжает вместе с ней
    files: (s) => (existsSync(sheetOf(s.serial)) ? [`persist/${s.serial}.md`] : []),
    // текст режима — к запуску: вложение встанет раньше первого сообщения. Продолженному разговору он уже дан
    async compose(s) {
      if (s.spec.persist !== undefined && anew(s, part(s)?.gave ?? [])) texts.set(s.callsign, await modeOf(s));
      return {};
    },
    async applied(s, keys) {
      if (!keys.includes("persist")) return;
      if (s.spec.persist === undefined) {
        if (part(s)) {
          drop(s);
          tell(s, "Непрерывный режим снят: работай как обычно, конец хода — конец работы.");
          s.store<Part>().set(undefined);
        }
      } else {
        if (!part(s)) s.store<Part>().set(fresh(s));
        await give(s);
      }
      arm(s);
    },
    row(s) {
      const p = s.spec.persist === undefined ? undefined : part(s);
      if (!p) return {};
      return { spent: p.spent, ...(s.state === "idle" && p.rest ? { rest: { until: p.rest.until } } : {}) };
    },
    requests: {
      "session.sheet"({ to }: { to: string }) {
        const s = host.session(to)!, text = read(s);
        if (!text && s.spec.persist === undefined) throw new Refusal("not_persist", `${to}: сводку ведёт только сессия непрерывного режима; что делала эта — session_history`);
        return { text };
      },
    },
    on: {
      state(s, state, was) {
        if (s.spec.persist === undefined) return;
        if (was === "starting" && isReady(s.state)) {
          if (!part(s)) s.store<Part>().set(fresh(s));
          if (anew(s, part(s)!.gave)) void give(s, texts.get(s.callsign));
          texts.delete(s.callsign);
        }
        arm(s);
      },
      record(s, r) {
        if (s.spec.persist === undefined || !part(s)) return;
        if (wiped(r)) void give(s);
        if (r.kind === "end" && !r.under) ended(s, r);
      },
      removed(cs, serial) {
        disarm(cs);
        texts.delete(cs);
        rmSync(sheetOf(serial), { force: true });
      },
    },
  };
}
