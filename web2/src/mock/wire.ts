// Мок флота: провод договора в памяти страницы. Форма — как у живого флота (полторы сотни сессий, занятых десяток), содержание вымышлено.
import { type Ask, type Frame, inTurn, type InRecord, type KeyRow, type Model, newId, type OutPart, type Project, type Reply, type SessionRow, type TalkRecord, type Transport, type WsBoard, type WsTicket } from "@sb/protocol";
import { type Beat, HOUSES, type House, MODELS, STORE, TALKS } from "./data.ts";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, T0 = Date.now();
const ME = "~you@example.com", MY = "pult" + ME;
type Talk = { records: TalkRecord[]; watchers: Set<(f: Frame) => void> };

export function mockWire(): Transport {
  const sessions = new Map<string, SessionRow>(), talks = new Map<string, Talk>(), pages = new Set<(f: Frame) => void>(), tickets = new Map<string, WsTicket>();
  const projects: Project[] = HOUSES.map((h) => ({ id: h.id, name: h.name, members: [ME], ...(h.boards ? { repo: "acme/profiles/" + h.id } : {}) }) as Project);
  let rev = 1, wsNo = 40;
  const machines = [["hz-1", "linux", true], ["hz-2", "linux", true], ["win-1", "win32", true], ["laptop", "darwin", false]].map(([name, os, online]) => ({ name: name as string, os: os as string, online: online as boolean, owner: ME, since: T0 - 5 * HOUR, build: online ? 132 : 127, keeper: true }));

  /** Хранилище: содержимое под хэшем. Страница ходит к нему по ссылке тем же fetch, что и к настоящему. */
  const store = new Map(Object.values(STORE).map((text, i) => [String(i).padStart(64, "0"), new Blob([text])]));
  const fileOf = (name: string) => { const i = Object.keys(STORE).indexOf(name); return { name, hash: String(i).padStart(64, "0"), size: new Blob([STORE[name]!]).size }; };
  const net = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (url, o) => {
    const hash = /^mock-store:(.+)/.exec(String(url))?.[1];
    if (!hash) return net(url, o);
    if (o?.method === "PUT") store.set(hash, o.body as Blob);
    return new Response(store.get(hash));
  };

  const show = (s: SessionRow) => (sessions.set(s.callsign, s), rev++, pages.forEach((f) => f({ type: "roster.delta", rev, sessions: [{ callsign: s.callsign, row: s }] } as unknown as Frame)));
  const gone = (c: string) => (sessions.delete(c), rev++, pages.forEach((p) => p({ type: "roster.delta", rev, sessions: [{ callsign: c, row: null }] } as unknown as Frame)));
  const patch = (c: string, p: Partial<SessionRow>) => show({ ...sessions.get(c)!, ...p });
  const talk = (c: string): Talk => talks.get(c) ?? (talks.set(c, { records: [], watchers: new Set() }), talks.get(c)!);
  type Bare = TalkRecord extends infer R ? (R extends TalkRecord ? Omit<R, "talk" | "seq" | "session" | "at"> & { at?: number } : never) : never;
  const write = (c: string, r: Bare): TalkRecord => {
    const t = talk(c), rec = { at: Date.now(), ...r, talk: "t-" + c, seq: t.records.length + 1, session: c } as TalkRecord;
    t.records.push(rec);
    return rec;
  };
  const tell = (c: string, events: unknown[]) => talk(c).watchers.forEach((f) => f({ type: "session.events", callsign: c, seq: talk(c).records.length, events } as unknown as Frame));
  const say = (c: string, r: Bare) => tell(c, [write(c, r)]);

  /* ===== Картина ===== */
  const seat = (h: House, name: string, title: string, i: number, p: Partial<SessionRow> = {}) => {
    const callsign = `${name}@${h.machine}`, last = T0 - (h.quiet ?? 1) * HOUR - ((i * 37) % 190) * MIN;
    sessions.set(callsign, { callsign, state: "idle", by: MY, since: T0 - (3 + (i % 9)) * DAY, last, title, spec: { name, cwd: h.cwd, title, project: h.id, key: h.key ?? "claude", model: h.model ?? "claude-opus-5-6" }, cache: { size: 40_000 + ((i * 7919) % 420_000) }, ...p });
    return callsign;
  };
  for (const h of HOUSES) {
    h.seats.forEach((x, i) => {
      const c = seat(h, x.name, x.title, i, {
        ...(x.busy ? { state: "busy" as const } : {}), ...(x.off ? { state: "stopped" as const } : {}), ...(x.fail ? { state: "failed" as const, error: x.fail } : {}),
        ...(x.now ? { now: { text: x.now, at: T0 - (4 + i * 6) * MIN } } : {}), ...(x.result ? { result: x.result, last: T0 - (9 + i * 41) * MIN } : {}), ...(x.unread ? { unread: [ME] } : {}), ...(x.later ? { later: x.later } : {}), ...(x.next ? { next: x.next } : {}), ...(x.rest ? { rest: { until: T0 + x.rest[0] * HOUR, text: x.rest[1] } } : {}),
        ...(x.ask ? { state: "waiting" as const, ask: { id: newId("q"), at: T0 - 12 * MIN, to: MY, ...x.ask } as Ask } : {}),
      });
      if (x.model) sessions.get(c)!.spec = { ...sessions.get(c)!.spec, ...x.model };
    });
    for (const [prefix, n] of h.crowd ?? []) for (let i = 0; i < n; i++) seat(h, `${prefix}-${i + 1}`, `${prefix.split("-").at(-1)} ${i + 1}`, i + 3, h.asleep ? { state: "stopped" } : {});
  }
  const boards = (project: string): WsBoard[] => (HOUSES.find((h) => h.id === project)?.boards ?? []).map((b) => ({ name: b.name, title: b.title, about: "", owner: b.owner, closed: b.owner === "human" ? { done: 9 } : { done: 40 + b.tickets.length * 7, dropped: 5, dup: 4, false: 2 }, tickets: [...tickets.values()].filter((t) => t.board === b.name && t.id.startsWith(project) && t.state !== "closed").map(({ gist: _g, ready: _r, lines: _l, machine: _m, links: _k, by: _b, ...row }) => row).sort((a, b2) => Number(!!b2.urgent) - Number(!!a.urgent) || a.since - b2.since) }));
  for (const h of HOUSES) for (const b of h.boards ?? []) for (const t of b.tickets) {
    const id = `${h.id}-w${wsNo++}`, since = T0 - t.age * HOUR, holder = t.holder && `${t.holder}@${h.machine}`;
    tickets.set(id, { id, board: b.name, title: t.title, state: holder ? "taken" : "free", ...(holder ? { holder } : {}), ...(t.urgent ? { urgent: true } : {}), ...(t.waits ? { waits: t.waits } : {}), ...(t.term ? { term: { at: Date.now() + t.term.in * 3_600_000, or: t.term.or } } : {}), ...(t.round ? { round: t.round } : {}), since, moved: since, by: `${h.seats[0]!.name}@${h.machine}`, gist: t.gist ?? t.title, ready: t.ready ?? "число вернулось в цель", machine: "", links: t.waits ?? [],
      lines: [{ at: since, by: `${h.seats[0]!.name}@${h.machine}`, text: t.gist ? "Завела по находке ночного прогона." : "Завела." }, ...(holder ? [{ at: since + HOUR, by: holder, text: "взял", sys: true }] : []), ...(t.round ? [{ at: since + 5 * HOUR, by: ".workshop", text: `круг ${t.round} не держит: 0,95 → 0,90`, sys: true }] : [])] });
  }
  // ссылки на тикеты названы в содержании заголовком: номер им даёт мок
  for (const t of tickets.values()) if (t.waits) t.links = t.waits = t.waits.map((w) => (w.startsWith("=") ? [...tickets.values()].find((x) => x.title === w.slice(1) && x.id.split("-w")[0] === t.id.split("-w")[0])!.id : w));
  // как у служб: корень — конец цепочки ожиданий тикетов, за ним — все, чья цепочка кончается на нём либо идёт через него; стоит корень, к которому
  // не притрагиваются дольше предела: час, если он взят или за ним ждут, иначе сутки
  const chain = (id: string): string[] => { const on = tickets.get(id)!.waits?.find((w) => tickets.has(w)); return on ? [on, ...chain(on)] : []; };
  for (const t of tickets.values()) { const up = chain(t.id); if (up.length) t.root = up.at(-1); for (const id of up) { const x = tickets.get(id)!; x.behind = (x.behind ?? 0) + 1; } }
  for (const t of tickets.values()) {
    const at = sessions.get(t.holder ?? ""), limit = t.holder || t.behind ? HOUR : DAY;
    if (!t.waits && !t.term && at?.state !== "busy" && T0 - t.moved > limit && t.board !== "human") t.stands = t.moved + limit;
  }

  /* ===== Разговоры ===== */
  const history = (c: string) => {
    const t = talk(c), s = sessions.get(c);
    if (t.records.length || !s) return;
    const [script, back]: [Beat[], number] = TALKS[s.spec.name] ? [TALKS[s.spec.name]!, s.state === "busy" ? 0 : 50] : [[{ me: "Как дела с задачей?" }, { calls: [["read", "src/index.ts"], ["command", "Прогон тестов части"]], text: s.result ?? s.now?.text ?? "Свободна, жду задачу." }], 90];
    let at = back ? (s.last ?? T0) - back * MIN : T0 - 7 * MIN;
    for (const x of script) {
      at += 2 * MIN;
      if (x.me) write(c, { kind: "in", id: newId("m"), from: MY, text: x.me, ...(x.files ? { files: x.files.map(fileOf) } : {}), at });
      if (x.from) write(c, { kind: "in", id: newId("m"), from: x.from[0], text: x.from[1], tag: { kind: x.from[2] }, at });
      const from = at;
      for (const [kind, what, result, error] of x.calls ?? []) {
        const id = newId("c"), input = kind === "command" ? { description: what, command: what } : kind === "search" ? { query: what } : kind === "agent" ? { description: what, model: "claude-opus-5-5" } : kind === "other" ? { to: what } : { path: what };
        write(c, { kind: "out", harness: "claude", model: s.spec.model, parts: [{ t: "call", id, tool: kind === "other" ? "mcp__fleet__session_open" : kind, kind, input }], at: (at += 20_000) });
        write(c, { kind: "tool", id, text: result ?? "ok", ...(error ? { error: true } : {}), at: (at += 9000) });
      }
      const used = (tool: string, kind: string, input: object, result: object) => {
        const id = newId("c");
        write(c, { kind: "out", harness: "claude", model: s.spec.model, parts: [{ t: "call", id, tool, kind, input } as OutPart], at: (at += 9000) });
        write(c, { kind: "tool", id, ...result, at: (at += 3000) } as Bare);
      };
      if (x.looked) used("Read", "read", { path: `uploads/${x.looked}` }, { text: "", pics: [fileOf(x.looked)] });
      for (const { title, file, site } of x.sent ?? []) file ? used("mcp__fleet__file_send", "other", { title, path: file }, { text: JSON.stringify(fileOf(file)) }) : used("mcp__fleet__site_publish", "other", { title, dir: "out" }, { text: JSON.stringify({ url: site, files: 3, size: 48_200, notes: [] }) });
      if (x.said) write(c, { kind: "mark", what: "answer", id: newId("q"), by: MY, asked: { q: { text: x.said[0] }, answer: { answers: { q: x.said[1] } } }, at });
      if (x.text) write(c, { kind: "out", harness: "claude", model: s.spec.model, parts: [{ t: "text", text: x.text }], at: (at += 15_000) });
      if (x.text && !x.live) write(c, { kind: "end", stop: "done", ms: at - from, at });
    }
  };

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** Ход по слову человека: три шага, ответ печатается, итог встаёт в строку сессии. */
  const turn = async (c: string, text: string) => {
    patch(c, { state: "busy", doing: "читает задачу", now: { text: text.slice(0, 90), at: Date.now() } });
    const from = Date.now(), model = sessions.get(c)!.spec.model;
    for (const [kind, input, out] of [["search", { query: text.split(" ")[0] }, "3 файла"], ["read", { path: "src/core/queue.ts" }, "export const queue = …"], ["command", { description: "Прогон тестов части", command: "npm test" }, "42 passed"]] as const) {
      const id = newId("c");
      await wait(700);
      say(c, { kind: "out", harness: "claude", model, parts: [{ t: "call", id, tool: kind, kind, input } as OutPart] });
      await wait(900);
      if (sessions.get(c)?.state !== "busy") return;
      say(c, { kind: "tool", id, text: out });
    }
    const reply = `Сделала: «${text.slice(0, 60)}».\n\n- причина была в порядке двух записей\n- правка — одно место, тест закрывает ветку\n\nТесты части: 42 из 42.`;
    for (const bit of reply.match(/[\s\S]{1,14}/g)!) (await wait(45), tell(c, [{ t: "delta", part: "text", text: bit }]));
    say(c, { kind: "out", harness: "claude", model, parts: [{ t: "text", text: reply }] });
    say(c, { kind: "end", stop: "done", ms: Date.now() - from });
    patch(c, { state: "idle", last: Date.now(), result: reply.split("\n")[0], doing: undefined, now: undefined, unread: talk(c).watchers.size ? undefined : [ME] });
  };

  /* ===== Запросы ===== */
  type In = Record<string, any>;
  const refuse = (error: string): never => { throw { error }; };
  const W = 7 * DAY, limit = (name: string, used: number, left: number) => ({ name, used, resets: T0 + left * HOUR, at: T0, ...(name === "seven_day_overage_included" || name === "five_hour" ? {} : { pace: Math.max(0, 1 - (left * HOUR) / W) }) });
  const keys: KeyRow[] = [
    { name: "claude/anya@example.com", protocol: "claude", at: T0, tail: "abcd", sessions: 41, ok: true, limits: [limit("seven_day", 0.63, 28), { ...limit("seven_day_overage_included", 1, 28), full: true }, limit("five_hour", 0.72, 2)] },
    { name: "claude/night@example.com", protocol: "claude", at: T0, tail: "abcd", sessions: 38, ok: true, limits: [{ ...limit("seven_day", 0.31, 96), shut: "запас Fable" }, limit("seven_day_overage_included", 0.38, 96)] },
    { name: "claude/reserve@example.com", protocol: "claude", at: T0, tail: "abcd", sessions: 22, ok: true, limits: [limit("seven_day", 0.12, 51), limit("seven_day_overage_included", 0.05, 51)] },
    { name: "claude/old@example.com", protocol: "claude", at: T0, tail: "abcd", sessions: 0, ok: false, why: "вход умер: токен отозван", limits: [limit("seven_day", 0.94, 12)] },
    { name: "chatgpt/spare@example.com", protocol: "chatgpt", at: T0, tail: "abcd", sessions: 0, ok: true, limits: [{ ...limit("codex-weekly", 1, 20), full: true, shut: "не оплачен" }] },
    { name: "chatgpt/you@example.com", protocol: "chatgpt", at: T0, tail: "abcd", sessions: 12, ok: true, limits: [limit("codex-weekly", 0.58, 50)] },
    { name: "gemini/you@example.com", protocol: "gemini", at: T0, tail: "abcd", sessions: 19, ok: true, limits: [limit("gemini-weekly", 0.41, 140), limit("3p-weekly", 0.08, 140)] },
  ];
  const on: Record<string, (f: In) => unknown> = {
    "people.list": () => ({ people: [{ person: ME, admin: true, machines: [], projects: projects.map((p) => p.id), at: T0 }], projects }),
    "session.history": (f) => {
      // разговор называют позывным или своим номером: по номеру копия читает прошлое у источника
      const c = f.talk ? (f.talk as string).slice(2) : f.to;
      history(c);
      const all = talk(c).records.filter((r) => f.before === undefined || r.seq < f.before), records = all.slice(-(f.limit ?? 80));
      return { talk: "t-" + c, records, cut: records.length < all.length };
    },
    "session.watch": (f) => ({ seq: talk(f.to).records.length, events: talk(f.to).records.filter((r) => r.seq > (f.after ?? 0)) }),
    "session.unwatch": () => ({}), "session.read": (f) => (patch(f.to, { unread: undefined }), {}),
    message: (f) => {
      const uuid = newId("m"), s = sessions.get(f.to) ?? refuse("unknown_session");
      if (s.state === "stopped") refuse("stopped");
      const take = () => (say(f.to, { kind: "in", id: uuid, from: MY, text: f.text, files: f.files }), void turn(f.to, f.text));
      // через очередь идёт каждое сообщение, и у свободной сессии: так у машины
      tell(f.to, [{ t: "queue", id: uuid, status: "queued", from: MY, text: f.text, files: f.files, at: Date.now() }]);
      if (s.state === "idle") return take(), { uuid };
      const later = setInterval(() => sessions.get(f.to)?.state === "idle" && (clearInterval(later), take()), 400);
      if (f.priority === "now") (say(f.to, { kind: "end", stop: "interrupted" }), patch(f.to, { state: "idle" }));
      return { uuid, queued: true };
    },
    answer: (f) => {
      const s = sessions.get(f.to)!, q = s.ask ?? refuse("already_answered"), words = f.answer.answers ? Object.values(f.answer.answers).join("; ") : f.answer.action === "deny" ? "отклонено" : "разрешено";
      history(f.to);
      say(f.to, { kind: "mark", what: "answer", id: q.id, by: MY, asked: { q, answer: f.answer } } as unknown as Bare);
      patch(f.to, { ask: null });
      void turn(f.to, words);
      return {};
    },
    "session.call": (f) => {
      if (f.method === "interrupt") (say(f.to, { kind: "end", stop: "interrupted" }), patch(f.to, { state: "idle", last: Date.now() }));
      if (f.method === "compact") (say(f.to, { kind: "mark", what: "compact" }), patch(f.to, { cache: { size: 21_000 } }));
      return {};
    },
    "session.stop": (f) => (patch(f.to, { state: "stopped" }), {}), "session.start": (f) => (patch(f.to, { state: "idle", error: undefined }), {}),
    "session.remove": (f) => {
      if (!f.after_turn || !inTurn(sessions.get(f.to)!.state)) return gone(f.to), {};
      const later = setInterval(() => !inTurn(sessions.get(f.to)!.state) && (clearInterval(later), gone(f.to)), 400);
      return { after_turn: true };
    },
    "session.update": (f) => (patch(f.to, { ...("title" in f.patch ? { title: f.patch.title ?? undefined } : {}), spec: Object.fromEntries(Object.entries({ ...sessions.get(f.to)!.spec, ...f.patch }).filter(([, v]) => v !== null)) as SessionRow["spec"] }), { now: Object.keys(f.patch), later: [] }),
    "session.rewind": (f) => {
      const t = talk(f.to), i = t.records.findIndex((r) => r.kind === "in" && r.id === f.upto), was = t.records[i] as InRecord;
      const gone = t.records.slice(i).filter((r) => r.kind === "end").length, codex = sessions.get(f.to)!.spec.key === "chatgpt";
      if (f.files && codex) throw { error: "not_supported", why: "снимков файлов Codex не ведёт: его откат разговора файлы не меняет" };
      if (f.dry) return { gone, text: was.text, ...(f.files ? { files: ["src/order/quick.tsx", "src/order/card.tsx"], plus: 41, minus: 6 } : {}) };
      say(f.to, { kind: "mark", what: "open", harness: "claude", way: "own", upto: was.seq - 1 });
      return { gone, text: was.text };
    },
    "session.open": (f) => {
      const from = f.source && sessions.get(f.source.session), base = f.spec.name as string;
      // как у машины: имя занято — к нему первый свободный номер
      let name = base;
      for (let n = 1; sessions.has(name + f.to); n++) name = `${base}-${n}`;
      const callsign = name + f.to;
      // в разговоре копии — только отметка, откуда она: прошлое остаётся у источника
      if (from) (history(from.callsign), write(callsign, { kind: "mark", what: "open", harness: "claude", way: "own", from: "t-" + from.callsign, upto: f.source.upto ?? talk(from.callsign).records.length }));
      show({ callsign, state: "idle", by: MY, since: Date.now(), last: Date.now(), title: f.spec.title ?? from?.title, spec: { cwd: "~", ...(from?.spec ?? {}), ...f.spec, name } as SessionRow["spec"] });
      if (f.prompt) (say(callsign, { kind: "in", id: newId("m"), from: MY, text: f.prompt }), void turn(callsign, f.prompt));
      return { callsign };
    },
    "files.put": (f) => ({ upload: Object.fromEntries(f.files.filter((x: In) => !store.has(x.hash)).map((x: In) => [x.hash, "mock-store:" + x.hash])) }),
    "files.get": (f) => (f.name ? { url: URL.createObjectURL(store.get(f.hash)!) } : { url: store.has(f.hash) ? "mock-store:" + f.hash : refuse("no_file") }),
    "board.get": (f) => (f.ticket ? { ticket: tickets.get(f.ticket) ?? refuse("no_ticket") } : { boards: boards(f.project) }),
    "board.do": (f) => {
      const t = tickets.get(f.ticket) ?? refuse("no_ticket"), line = (text: string, sys = false) => t.lines.push({ at: Date.now(), by: ME, text, ...(sys ? { sys } : {}) });
      if (f.line) line(f.line);
      if (f.do === "urgent") ((t.urgent = f.urgent), line(f.urgent ? "срочно" : "не срочно", true));
      if (f.do === "close") ((t.state = "closed"), (t.outcome = f.outcome), line("закрыл", true));
      tickets.set(t.id, { ...t, lines: [...t.lines], moved: Date.now() });
      return { id: t.id, state: t.state, board: t.board };
    },
    "role.knock": (f) => ({ to: `${f.role}@${HOUSES.find((h) => h.id === f.project)!.machine}` }),
    "workshop.get": (f) => {
      const h = HOUSES.find((x) => x.id === f.project)!;
      if (!h.boards) refuse("no_workshop");
      return { project: h.id, repo: "acme/profiles/" + h.id, commit: "0".repeat(40), at: T0, paused: false, def: { project: h.id, checks: { after: { at: "@" + h.machine, run: "", title: "число после правки" } }, connections: {}, kinds: [], places: [], tags: [], asks: [], writers: [], numbers: Object.fromEntries((h.numbers ?? []).map((n) => [n.name, n])),
        boards: Object.fromEntries((h.boards ?? []).map((b) => [b.name, { title: b.title, about: "", owner: b.owner }])),
        roles: Object.fromEntries(Object.entries(h.roles ?? {}).map(([k, r]) => [k, { boards: [], at: "@" + h.machine, cwd: h.cwd, ...r }])) } };
    },
    "book.get": (f) => ({ now: Date.now(), connections: [], numbers: HOUSES.find((h) => h.id === f.project)?.numbers ?? [] }),
    "keys.list": () => ({ keys, routes: [], pools: [] }),
    "keys.models": (f) => ({ models: (MODELS[f.name] ?? []) as Model[] }),
    "strategy.get": () => ({ accounts: [{ account: "claude/anya@example.com", kind: "claude", lanes: [], steps: [{ at: T0 + 26 * HOUR, tier: "5x" }] }, { account: "claude/night@example.com", kind: "claude", lanes: [], steps: [{ at: T0 + 60 * HOUR, tier: "10x" }] }] }),
  };

  return {
    async call(f): Promise<Reply> {
      await wait(60);
      const run = on[f.type];
      try {
        if (!run) throw { error: "unknown_request", why: f.type };
        return { type: "reply", id: f.id!, ok: true, result: structuredClone(run(f)) } as Reply;
      } catch (e) {
        const r = e as { error?: string; why?: string };
        if (!r.error) console.error(e);
        return { type: "reply", id: f.id!, ok: false, error: r.error ?? "module_failed", why: r.why ?? (r.error ? undefined : String(e)) } as Reply;
      }
    },
    open(role, o) {
      const start = setTimeout(() => {
        if (role === "page") (pages.add(o.onFrame), o.onFrame({ type: "roster", rev, you: { addr: MY, person: ME, admin: true }, machines, sessions: [...sessions.values()] } as unknown as Frame));
        else for (const c of sessions.keys()) if (c.endsWith("@" + o.machine)) talk(c).watchers.add(o.onFrame);
        o.onState?.("open");
      }, 30);
      return { send: () => true, close: () => (clearTimeout(start), pages.delete(o.onFrame), talks.forEach((t) => t.watchers.delete(o.onFrame))) };
    },
  };
}
