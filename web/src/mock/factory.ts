// Мок флота — «Фабрика»: определения двух проектов, их тикеты и раздача в памяти. Отвечает формами настоящего договора и держит состояние,
// как службы: работа идёт постам и сессиям по позывному; свободная сессия поста берёт срочный, потом старший; тикет, который сессия уже вела
// (возврат, проснувшийся), ждёт её. Спящий тикет будят итог каждого названного тикета, срок и resume — заметка не будит. Итог тикета ложится
// заметкой от .factory в тикет-родитель и в ждущие. Пауза не выдаёт тикетов. Посты — сессии, которые уже есть в моке флота.
// «Инфра» — плотная фабрика: тикеты во всех состояниях. «Исследования» — редкая: посты с длинными названиями, два тикета и пауза.
import { FACTORY, postSessions, Refusal, termMs, under, type FactoryDef, type FactoryState, type Ticket, type TicketAct, type TicketNote, type Verdict } from "@sb/protocol";
import { BOT_KINDS, BOT_PLACES, BOT_TAG_DEFS, SB_KINDS, SB_PLACES, SB_TAG_DEFS } from "./registry.ts";
import type { MockCtx } from "./screens.ts";

type H = Record<string, (f: any) => unknown>;
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const REPO = "example/sb-ops", LAB = "example/sb-lab";
/** Проект по умолчанию — как у сессии, которая проект не называет. */
const HOME = "infra";
/** Позывной сессии: имя@машина. */
const CALLSIGN = /^[^@\s~.]+@[^@\s]+$/;
/** Тикет мока: заметки — всегда при нём; target — кого ждёт в очереди: пост (любая его сессия) или позывной; term — срок работы, мс;
 *  ran — сессия, которая вела его последней: возврат ждёт её. */
type Row = Omit<Ticket, "notes" | "acts" | "check"> & { notes: TicketNote[]; target?: string; term: number; ran?: string };
type Add = (n: number, title: string, to: string | undefined, state: Row["state"], r?: Partial<Row>) => void;
type Seed = { project: string; repo: string; commit: string; paused: boolean; def: FactoryDef; next: Record<string, number>; seq: number; fill: (add: Add) => void };
const num = (id: string) => Number(id.slice(id.lastIndexOf("-") + 1));

export function factoryHandlers(c: MockCtx): H {
  const { now, T, ME } = c;
  const note = (minAgo: number, by: string, text: string, verdict?: Verdict): TicketNote => ({ at: T - minAgo * MIN, by, text, ...(verdict ? { verdict } : {}) });

  /* ===== Одна фабрика: применённое определение, тикеты и раздача ===== */
  function floor(seed: Seed) {
    const { project, def, next } = seed;
    const fac = { repo: seed.repo, commit: seed.commit, at: T - 2 * HOUR, paused: seed.paused };
    let seq = seed.seq;
    const tickets: Row[] = [];
    const termOf = (to: string | undefined) => (to && def.posts[to] ? termMs(def.posts[to]!.for) : HOUR);
    seed.fill((n, title, to, state, r = {}) => {
      const since = r.since ?? T - HOUR;
      const target = state === "ready" || state === "wait" ? to : undefined;
      tickets.push({ id: `${project}-${n}`, project, title, text: "", ...(to ? { to } : {}), ...(target ? { target } : {}), state, by: ME, returns: 0, since, moved: since, notes: [], term: termOf(to), ...(r.session ? { ran: r.session } : {}), ...r });
    });
    const byId = (id: string) => tickets.find((t) => t.id === id);

    /** Куда встаёт тикет: в очередь к посту (тикет, который сессия поста уже вела, — к ней) или к сессии; без исполнителя — бэклог. */
    function plan(to: string | undefined, ran: string | undefined, term: number | undefined): { target?: string; term: number } {
      if (!to) return { term: term ?? HOUR };
      const post = def.posts[to];
      if (post) return { target: ran ?? to, term: termMs(post.for) };
      if (!CALLSIGN.test(to)) throw new Refusal("no_dest", `исполнителя ${to} нет: ни поста, ни сессии`);
      if (!term) throw new Refusal("no_term", "тикету сессии нужен срок работы: for");
      return { target: to, term };
    }
    const queue = (t: Row, p: { target?: string; term: number }) => ((t.state = "ready"), (t.term = p.term), p.target ? (t.target = p.target) : delete t.target, delete t.session, delete t.until, delete t.why);
    const busy = (call: string) => tickets.some((x) => x.state === "work" && x.session === call);
    const rank = (a: Row, b: Row) => (a.first ? -1 : 0) - (b.first ? -1 : 0) || num(a.id) - num(b.id);
    const give = (t: Row, session: string) => ((t.state = "work"), (t.session = session), (t.ran = session), (t.moved = now()), (t.until = now() + t.term));
    /** Спящий просыпается к своей цели. */
    function wake(t: Row): boolean {
      if (t.state !== "wait") return false;
      (t.state = "ready"), (t.moved = now()), delete t.start, delete t.after;
      return true;
    }
    /** Раздать готовое: сначала сессия получает своё, потом свободные сессии поста — срочный, потом старший. Срок спящего вышел — он просыпается. */
    function drain(): void {
      for (const t of tickets) if (t.state === "wait" && t.start && t.start <= now()) wake(t);
      if (fac.paused) return;
      for (const t of tickets.filter((x) => x.state === "ready" && x.target && CALLSIGN.test(x.target)).sort(rank)) if (!busy(t.target!)) give(t, t.target!);
      for (const [name, post] of Object.entries(def.posts))
        for (const session of postSessions(name, post)) {
          if (busy(session)) continue;
          const t = tickets.filter((x) => x.state === "ready" && x.target === name).sort(rank)[0];
          if (t) give(t, session);
        }
    }
    /** Итог тикета — тикету-родителю и ждущим, одной заметкой каждому; ждущий, у которого итог есть у всех названных, просыпается. */
    function report(t: Row, text: string): void {
      const waiting = tickets.filter((x) => x.after?.includes(t.id));
      const to = new Set([...(t.parent ? [t.parent] : []), ...waiting.map((x) => x.id)]);
      for (const id of to) byId(id)?.notes.push({ at: now(), by: FACTORY, text });
      for (const x of waiting) {
        x.after = x.after!.filter((id) => id !== t.id);
        if (!x.after.length) (delete x.after, wake(x));
      }
    }
    /** После движения тикета: спящий больше не спит — ожидания сняты; встал или закрыт — итог тем, кому он нужен; затем раздача. */
    function settle(was: Row["state"] | null, t: Row, said: string): void {
      if (was === "wait" && t.state !== "wait") delete t.after, delete t.start;
      if (t.state === "stop" && was !== "stop") report(t, `${t.id} встал: ${t.why ?? ""}`);
      if (t.state === "done" && was !== "done") report(t, `${t.id} ${t.dropped ? "снят" : "сдан"}${said ? `: ${said}` : ""}`);
      drain();
    }
    /** Тикеты, которых собираются ждать: каждый есть в проекте и не он сам. Ответ — те, у кого итога ещё нет. */
    function blockers(self: string | null, after: string[]): string[] {
      for (const id of after) {
        if (!id.startsWith(`${project}-`)) throw new Refusal("bad_input", `тикет ${id} — другого проекта: ждут тикеты своего`);
        if (!byId(id)) throw new Refusal("no_ticket", `тикета ${id} нет`);
        if (id === self) throw new Refusal("bad_input", "тикет не ждёт сам себя");
      }
      return [...new Set(after)].filter((id) => ["ready", "work", "wait"].includes(byId(id)!.state));
    }
    /** Усыпить: кого ждёт и до какого срока; ждать нечего и срока нет — тикет сразу в очереди. */
    function sleep(t: Row, after: string[], term: string | undefined): void {
      (t.state = "wait"), (t.moved = now());
      if (after.length) t.after = after;
      else delete t.after;
      if (term) t.start = now() + termMs(term);
      if (!after.length && !term) wake(t);
    }
    /** Что человек может сделать с тикетом — как ответили бы службы: вердикт — тикету в работе; в работе исполнителя меняет только его сессия. */
    const actsOf = (t: Row): TicketAct[] => [
      ...(t.state === "work" ? (["verdict"] as const) : []), ...(t.state === "stop" || t.state === "wait" ? (["resume"] as const) : []),
      ...(t.state !== "done" ? (["drop"] as const) : []), ...(t.state !== "work" && t.state !== "done" ? (["assign"] as const) : []),
    ];
    /** Тикет глазами спросившего: строка списка — без текста, заметок и файлов; у тикета в работе поста — проверка поста. */
    function view(t: Row, full: boolean): Ticket {
      const { notes, target: _target, term: _term, ran: _ran, text, files, ...rest } = t;
      const check = t.state === "work" && t.to ? def.posts[t.to]?.check : undefined;
      // вставший ждёт человека, если им не занят надзиратель: открытый тикет правила stop называет его ключом
      const human = t.state === "stop" && !tickets.some((o) => o.on === "stop" && o.key === t.id && o.state !== "done");
      return { ...rest, ...(human ? { human } : {}), ...(check ? { check: { ...check, run: check.run.replaceAll("{id}", t.id) } } : {}), ...(full ? { text: text ?? "", notes, ...(files ? { files } : {}) } : {}) };
    }
    /** Очереди постов: в работе, в очереди (спящие не в счёт), срочных и сколько ждёт старший. */
    const load = (): FactoryState["load"] =>
      Object.fromEntries(Object.keys(def.posts).map((name) => {
        const mine = tickets.filter((t) => t.to === name);
        const ready = mine.filter((t) => t.state === "ready");
        const oldest = ready.length ? now() - Math.min(...ready.map((t) => t.moved)) : undefined;
        const root = def.posts[name]!.lineRoot;
        return [name, { work: mine.filter((t) => t.state === "work").length, ready: ready.length, first: ready.filter((t) => t.first).length, ...(oldest !== undefined ? { oldest } : {}), ...(root ? { lines: lines(root, mine) } : {}) }];
      }));
    /** Счёт по линиям поста с корнем линий — из живых тикетов: линия — место прямо под корнем; triage — открыт тикет правила входа с ключом ровно этой линии. */
    const lines = (root: string, mine: Row[]) =>
      Object.fromEntries(def.places.map((p) => p.path).filter((path) => path.startsWith(`${root}/`) && !path.slice(root.length + 1).includes("/")).map((line) => {
        const here = mine.filter((t) => t.key !== undefined && under(line, t.key));
        const count = (state: Row["state"]) => here.filter((t) => t.state === state).length;
        return [line, { work: [...new Set(here.filter((t) => t.state === "work" && t.session).map((t) => t.session!))], ready: count("ready"), wait: count("wait"), triage: tickets.some((t) => t.on && t.key === line && t.state !== "done") }];
      }));
    /** Счёт работ тем по этапам: цикл → этап → число открытых работ; цикл называет правило работы. */
    function stages(): FactoryState["stages"] {
      const out: FactoryState["stages"] = {};
      for (const t of tickets) {
        const cycle = t.stage && t.state !== "done" ? def.on.find((r) => r.name === t.on)?.cycle : undefined;
        if (cycle !== undefined) (out[cycle] ??= {})[t.stage!] = (out[cycle]![t.stage!] ?? 0) + 1;
      }
      return out;
    }
    /** Главный блокер: тикет, итога которого ждёт больше всего спящих. */
    function blocker(): FactoryState["blocker"] {
      const n = new Map<string, number>();
      for (const t of tickets) if (t.state === "wait") for (const id of t.after ?? []) n.set(id, (n.get(id) ?? 0) + 1);
      const top = [...n].sort((a, b) => b[1] - a[1] || num(a[0]) - num(b[0]))[0];
      return top && { id: top[0], title: byId(top[0])!.title, waiting: top[1] };
    }
    const state = (): FactoryState => { const top = blocker(); return { project, ...fac, def, load: load(), stages: stages(), unread: {}, ...(top ? { blocker: top } : {}), next }; };

    return {
      project, fac, tickets, state, actsOf, view,
      pause(on: boolean) {
        fac.paused = on;
        if (!on) drain();
        return { paused: fac.paused };
      },
      list(f: any) {
        const rows = tickets.filter((t) => (!f.state || t.state === f.state) && (!f.to || t.to === f.to) && (!f.session || t.session === f.session) && (!f.key || (t.key !== undefined && under(f.key, t.key))));
        return { tickets: rows.sort((a, b) => num(b.id) - num(a.id)).map((t) => view(t, false)) };
      },
      create(f: any) {
        if (f.on !== undefined) {
          // событие правила входа: исполнитель и название — у правила; открытый тикет с тем же правилом и ключом получает его заметкой
          if (f.to !== undefined || f.title !== undefined || f.for || f.in || f.after || f.first !== undefined) throw new Refusal("bad_input", "событие правила входа несёт только on, key, text и files: исполнитель и название — у правила");
          const rule = def.on.find((r) => r.name === f.on);
          if (!rule) throw new Refusal("no_rule", `правила входа ${f.on} у проекта ${project} нет`);
          const key = f.key ?? rule.key ?? rule.name;
          const open = tickets.filter((t) => t.on === rule.name && t.key === key && t.state !== "done").sort((a, b) => num(b.id) - num(a.id))[0];
          if (open) {
            open.notes.push({ at: now(), by: c.MY_ADDR, text: f.text || `событие правила «${rule.name}»` });
            return { id: open.id };
          }
          f = { title: rule.title ?? rule.name, text: [rule.text, f.text].filter(Boolean).join("\n\n"), to: rule.to, key, on: rule.name };
        }
        if (!String(f.title ?? "").trim()) throw new Refusal("bad_input", "тикету нужно название: title");
        if (f.to !== undefined && !def.posts[f.to]) {
          if (!CALLSIGN.test(f.to)) throw new Refusal("no_dest", `исполнителя ${f.to} нет: поста с таким именем у проекта ${project} нет; сессии — позывной вида site@laptop`);
          if (!f.for) throw new Refusal("no_term", "тикету сессии нужен срок работы: for — 20m, 2h, 1d");
          if (!c.sessions[f.to]) throw new Refusal("no_session", `сессии ${f.to} нет во флоте`);
        }
        if ((f.in || f.after) && f.to === undefined) throw new Refusal("bad_input", "спать может тикет с исполнителем: назовите to");
        const after = f.after ? blockers(null, f.after) : [];
        const p = plan(f.to, undefined, f.for ? termMs(f.for) : undefined);
        const t: Row = {
          id: `${project}-${++seq}`, project, title: String(f.title).trim(), text: String(f.text ?? ""), ...(f.to ? { to: f.to } : {}), state: "ready", by: c.MY_ADDR, returns: 0, since: now(), moved: now(), notes: [], term: p.term,
          ...(p.target ? { target: p.target } : {}), ...(f.first ? { first: true } : {}), ...(f.key ? { key: f.key } : {}), ...(f.on ? { on: f.on } : {}),
        };
        tickets.push(t);
        if (f.in || f.after) sleep(t, after, f.in);
        settle(null, t, "");
        return { id: t.id };
      },
      set(t: Row, f: any) {
        if ([f.verdict, f.resume, f.drop, f.in || f.after, f.to].filter(Boolean).length > 1) throw new Refusal("bad_input", "одно из пяти: verdict, resume, drop, сон (in, after) или to");
        const was = t.state;
        const no = (act: TicketAct, why: string) => {
          if (!actsOf(t).includes(act)) throw new Refusal("bad_state", `тикет ${t.id} — ${t.state}: ${why}`);
        };
        const said = String(f.note ?? "");
        const say = (text: string, verdict?: Verdict) => (verdict || text) && t.notes.push({ at: now(), by: c.MY_ADDR, text, ...(verdict ? { verdict } : {}) });
        const halt = (why: string) => ((t.state = "stop"), (t.why = why), delete t.until);
        if (f.verdict) {
          no("verdict", "вердикт дают тикету в работе");
          say(said, f.verdict);
          if (f.verdict === "done") (t.state = "done"), delete t.until, delete t.why, delete t.target;
          else if (f.verdict === "stop") halt(said || "нужен человек");
          else if (++t.returns >= 2) halt("второй возврат");
          // возврат ждёт ту же сессию поста
          else queue(t, plan(t.to, t.ran, t.term));
        } else if (f.in || f.after) {
          // тикет усыпляет сессия, которая его ведёт; в моке спрашивает только страница — она и стоит за эту сессию
          if (t.state !== "work") throw new Refusal("bad_state", `тикет ${t.id} — ${t.state}: усыпляют тикет в работе`);
          const after = f.after ? blockers(t.id, f.after) : [];
          say(said);
          (t.target = t.session), delete t.session, delete t.until;
          sleep(t, after, f.in);
        } else if (f.resume) {
          no("resume", "в очередь возвращают вставший или спящий");
          if (t.state === "wait") (say(said || "разбужен"), wake(t));
          else (say(said || "возвращён в очередь"), (t.returns = 0), queue(t, plan(t.to, t.ran, t.term)));
        } else if (f.drop) {
          no("drop", "тикет уже закрыт");
          say(said || "снят");
          (t.state = "done"), (t.dropped = true), delete t.until, delete t.target;
        } else if (f.to !== undefined) {
          no("assign", "исполнителя меняют у тикета в очереди, спящего или вставшего");
          const p = plan(f.to, undefined, f.for ? termMs(f.for) : t.term);
          say(said);
          (t.to = f.to), delete t.ran, delete t.start;
          if (f.first !== undefined) t.first = !!f.first;
          // вставший тикет исполнителя меняет, но в очередь не идёт: его возвращает resume
          if (t.state === "stop") t.term = p.term;
          else queue(t, p);
        } else {
          if (f.for) t.term = termMs(f.for);
          if (f.first !== undefined) {
            if (t.state === "done") throw new Refusal("bad_state", `тикет ${t.id} уже закрыт`);
            if (f.first) t.first = true;
            else delete t.first;
          }
          if (!f.for && f.first === undefined && !said) throw new Refusal("bad_input", "нечего менять: назовите verdict, resume, drop, in, after, to, for, first или note");
          // заметка спящий тикет не будит: её увидят при выдаче
          say(said);
        }
        if (!t.first) delete t.first;
        t.moved = now();
        settle(was, t, said);
        return { id: t.id, state: t.state };
      },
    };
  }

  /* ===== «Инфра»: плотная фабрика ===== */
  const infra = floor({
    project: "infra", repo: REPO, commit: "a41c9e7d2f0b6c8e1a3d5f7092b4c6e8d0f1a2b3", paused: false, seq: 59,
    def: {
      project: "infra", call: [ME],
      posts: {
        nightcheck: { title: "Оператор", at: "@server", cwd: "~/ops", key: "claude", model: "claude-sonnet-5-5", pieces: [`${REPO}/roles/operator`], for: "2h" },
        backup: { title: "Хранитель копий", at: "@base2", cwd: "~/ops", key: "claude", model: "claude-opus-5-5", pieces: [`${REPO}/roles/keeper`], for: "1d" },
        coders: { title: "Кодеры служб", at: "@server", cwd: "~/ops", key: "claude", model: "claude-opus-5-5", pieces: [`${REPO}/roles/coder`], for: "8h", size: 2, check: { run: "sh checks/gate.sh {id}", for: "20m" } },
        postmortem: { title: "Разбор сбоев", at: "@server", cwd: "~/ops", key: "claude", model: "claude-opus-5-5", pieces: [`${REPO}/roles/analyst`], for: "4h" },
        "council-neon": { title: "Совет · Neon", at: "@server", cwd: "~/ops", key: "gemini", model: "gemini-4-neon-high", for: "1h" },
        "council-astra": { title: "Совет · Astra", at: "@server", cwd: "~/ops", key: "chatgpt", model: "gpt-6.2-astra", for: "1h" },
        "council-fable": { title: "Совет · Fable", at: "@server", cwd: "~/ops", key: "claude", model: "claude-fable-5-2", for: "1h" },
      },
      // циклы работ — по примеру дизайна «работа — тема одним циклом»: большая работа с советом, малая, с оценкой и сводящий
      cycles: {
        code: { title: "Цикл кода", rounds: 3, stages: [
          { name: "find", title: "Поиск проблем", post: "postmortem", text: "Сведи симптомы к причинам." },
          { name: "design", title: "Дизайн решения", post: "postmortem", text: "Одно решение на причину; сессии дизайна — куском." },
          { name: "agree", title: "Совет", council: { posts: ["council-neon", "council-astra", "council-fable"], pass: 2 }, back: "design", text: "Решает ли дизайн причину самым простым способом?" },
          { name: "build", title: "Код кусками", post: "postmortem", text: "Куски кодерам — только на этот круг." },
          { name: "check", title: "Проверка числом", check: true, in: "1h", wait: "3d", back: "find" },
        ] },
        fix: { title: "Малая работа", rounds: 3, stages: [
          { name: "do", title: "Причина и правка", post: "postmortem" },
          { name: "check", title: "Проверка числом", check: true, in: "1h", wait: "3d" },
        ] },
        judge: { title: "Работа с оценкой", rounds: 3, stages: [
          { name: "do", title: "Причина и правка", post: "postmortem" },
          { name: "check", title: "Оценка по рубрике", post: "backup", back: "do" },
        ] },
        reconcile: { title: "Сводящий цикл", rounds: 2, stages: [
          { name: "fix", title: "Свести", post: "postmortem", text: "По каждому расхождению: код отстал — куски; дизайн устарел — правка дизайна; мёртв — снять." },
          { name: "check", title: "Сверка", post: "backup", back: "fix" },
        ] },
      },
      on: [
        { name: "disk", title: "Место на дисках", every: "10m", to: "nightcheck", key: "disk", check: { at: "@server", run: "node checks/disk.mjs", for: "60s" } },
        { name: "retro", title: "Недельная ретроспектива", cron: "0 9 * * 1", tz: "Europe/Kyiv", to: "backup" },
        { name: "alerts", title: "Тревоги мониторинга", hook: true, to: "postmortem" },
        { name: "model", title: "Ответила не та модель", to: "nightcheck" },
        { name: "stop", title: "Тикет встал", to: "nightcheck" },
        { name: "tests", title: "Работа: тесты и живые проверки", cycle: "code", every: "6h", check: { at: "@server", run: "node checks/measure.mjs red-main --since {since} --min 20 --or-after 24h", for: "60s" } },
        { name: "dups", title: "Работа: мажорные дубликаты", cycle: "judge", cron: "0 6 * * 1", text: "Мажорный дубликат — одно независимо реализованное правило в двух и более местах. Назови число групп, ревизию и места каждой группы. Цель: 0." },
        { name: "fixed", title: "Работа: дизайны сведены", cycle: "reconcile", cron: "0 8 * * *", tz: "Europe/Kyiv", text: "Принятые дизайны и закреплённые секции против кода: воплощён, совпадает, жив." },
      ],
      kinds: [], places: [], tags: [], asks: [],
    },
    next: { disk: T + 4 * MIN, retro: T + 4 * DAY, tests: T + 2 * HOUR, dups: T + 3 * DAY, fixed: T + 9 * HOUR },
    fill(add) {
      // работы тем: стоят на этапах своих циклов; исполнитель — пост этапа
      add(45, "Работа: тесты и живые проверки", "postmortem", "wait", { target: "postmortem@server", ran: "postmortem@server", by: FACTORY, on: "tests", key: "tests", stage: "build", round: 2, entered: T - 3 * HOUR, after: ["infra-58"], since: T - 26 * HOUR, moved: T - 3 * HOUR, text: "Мера: красные от мигающих шагов на запуски главной ветки — 33 из 144, цель 0." });
      add(46, "Работа: дизайны сведены", "backup", "ready", { by: FACTORY, on: "fixed", key: "fixed", stage: "check", round: 0, entered: T - 40 * MIN, since: T - 40 * MIN });
      add(47, "Работа: мажорные дубликаты", "postmortem", "wait", { target: "postmortem@server", ran: "postmortem@server", start: T + 30 * MIN, by: FACTORY, on: "dups", key: "dups", stage: "do", round: 1, entered: T - 2 * HOUR, since: T - 5 * HOUR, moved: T - 2 * HOUR });
      // пост «Оператор»: его сессия занята тикетом, отданным ей по позывному; в очереди — находка правила и вставший тикет
      add(43, "Предел запросов на входе", "nightcheck@server", "work", { session: "nightcheck@server", since: T - 35 * MIN, until: T + 85 * MIN, term: 2 * HOUR, text: "Вход отдаёт 502 под нагрузкой. Готово: план с числами нагрузки и порогом, подтверждённым журналом." });
      add(49, "Место на дисках", "nightcheck", "ready", { by: FACTORY, on: "disk", key: "disk", since: T - 6 * MIN, text: "проверка «node checks/disk.mjs» не прошла: код 1\n/var занят на 91 %", notes: [note(1, FACTORY, "проверка «node checks/disk.mjs» не прошла: код 1\n/var занят на 92 %")] });
      add(41, "Перенос журналов в архив", "nightcheck", "stop", {
        by: "audit@server", since: T - 25 * MIN, ran: "nightcheck@server", why: "нужно согласие: переносить журналы старше 90 дней?",
        text: "Журналы служб занимают 61 ГБ на /var. Нужен план переноса в архив: что переносить, как не потерять поиск, как откатить.\n\nГотово: план с проверкой на копии за неделю.",
        notes: [note(190, "audit@server", "Заявка команды: «журналы не должны занимать больше трети диска»."), note(25, "nightcheck@server", "нужно согласие: переносить журналы старше 90 дней?", "stop")],
      });
      // пост «Кодеры служб»: одна очередь на две сессии; срочный стоит впереди старших; возврат ждёт ту же сессию; спящий ждёт ответа сессии по позывному
      add(53, "Вход: отказ 429 сверх 200 запросов в секунду", "coders", "work", { session: "coders@server", by: "nightcheck@server", since: T - 48 * MIN, until: T + 7 * HOUR, text: "По плану тикета infra-43. Готово: три сценария предела зелёные." });
      add(54, "Архив: поиск по перенесённым журналам", "coders", "work", { session: "coders-2@server", by: "nightcheck@server", since: T - 20 * MIN, until: T + 7 * HOUR + 40 * MIN });
      add(38, "Права доступа служб выгрузки", "coders", "ready", { target: "coders@server", ran: "coders@server", by: "audit@server", since: T - 2 * HOUR, moved: T - 15 * MIN, returns: 1, notes: [note(95, "coders@server", "Права сведены к группе службы.", "done"), note(15, ME, "Право на запись выдано дважды: службе и её группе. Свести к группе.", "back")] });
      add(39, "Обновление сертификатов стенда", "coders", "stop", { session: "coders-2@server", by: "audit@server", why: "срок вышел", since: T - 70 * MIN, notes: [note(300, ME, "План принят."), note(70, FACTORY, "срок вышел", "stop")] });
      add(58, "Журнал входа: строка на каждый отказ", "coders", "ready", { by: "nightcheck@server", since: T - 5 * MIN });
      add(59, "Вход падает на пустом заголовке", "coders", "ready", { first: true, by: ME, since: T - 2 * MIN, text: "Пустой заголовок Host роняет вход. Готово: отказ 400 и эталон на пустой заголовок." });
      add(55, "Сверка выгрузки: повтор шага при сбое", "coders", "wait", {
        target: "coders-2@server", ran: "coders-2@server", after: ["infra-57"], by: "postmortem@server", since: T - 70 * MIN, moved: T - 12 * MIN,
        text: "По разбору infra-44: сверка падает на первом сбое сети. Готово: повтор шага сверки, ночная выгрузка проходит 10 запусков из 10.",
        notes: [note(12, "coders-2@server", "Жду оператора: сколько повторов допустимо за ночь — infra-57.")],
      });
      add(57, "Сколько повторов сверки допустимо за ночь", "ingest@server", "work", { session: "ingest@server", by: "coders-2@server", parent: "infra-55", since: T - 12 * MIN, until: T + 48 * MIN, term: HOUR, text: "Сверка идёт 4 минуты. Сколько повторов за ночь не сдвинет окно выгрузки?" });
      // сессия по позывному: тикет спит до своего срока
      add(52, "Проверить выкладку статики", "deploy@server", "wait", { by: "deploy@server", since: T - 10 * MIN, start: T + 20 * MIN, term: 30 * MIN, text: "Через 20 минут после выкладки сверить ответы стенда." });
      add(44, "Ночная выгрузка упала 3 раза из 10", "postmortem", "work", { session: "postmortem@server", by: ".hooks", on: "alerts", key: "ingest", since: T - 95 * MIN, until: T + 145 * MIN, text: "Тревога мониторинга: ночная выгрузка, 10 запусков, сбоев 3, все на шаге сверки.\n\nНайти общий признак по журналу и предложить правило запуска." });
      add(48, "Недельная ретроспектива", "backup", "work", { session: "backup@base2", by: FACTORY, on: "retro", key: "retro", since: T - 3 * HOUR, until: T + 21 * HOUR });
      add(36, "Сжатие резервных копий", "backup", "ready", { by: "audit@server", since: T - 3 * HOUR });
      // тикет встал от платформы: им занят надзиратель — пост правила stop; человека он не ждёт
      add(31, "Сверка копии за неделю", "backup", "stop", { ran: "backup@base2", by: "audit@server", why: "ход кончился без вердикта: жду, пока освободится диск", since: T - 40 * MIN, notes: [note(9, "@base2", "ход кончился без вердикта: жду, пока освободится диск", "stop")] });
      add(32, "Тикет встал", "nightcheck", "ready", { by: FACTORY, on: "stop", key: "infra-31", since: T - 9 * MIN, text: "infra-31 встал: ход кончился без вердикта: жду, пока освободится диск\nСверка копии за неделю" });
      // бэклог: без исполнителя
      add(50, "Таблица владельцев служб", undefined, "ready", { by: "audit@server", since: T - 26 * HOUR });
      add(51, "Ускорить сборку проверок: 9 минут на правку", undefined, "ready", { since: T - 5 * HOUR, text: "Сессии ждут проверок по 9 минут на правку. Нужен замер шагов сборки и предложение." });
      // закрытые за несколько дней
      add(35, "Смена ключа доступа к архиву", "coders", "done", { by: "audit@server", session: "coders@server", since: T - 2 * DAY, moved: T - DAY, notes: [note(24 * 60, "coders@server", "Ключ сменён; проверка gate 41 из 41.", "done")] });
      add(34, "Ключи выгрузки — в хранилище секретов", "coders", "done", { by: "audit@server", session: "coders-2@server", since: T - 3 * DAY, moved: T - 2 * DAY - 3 * HOUR, notes: [note(51 * 60, "coders-2@server", "Ключи перенесены, старые отозваны.", "done")] });
      add(33, "Обход журналов по расписанию ОС", "nightcheck", "done", { dropped: true, since: T - 3 * DAY - 2 * HOUR, moved: T - 3 * DAY - HOUR, notes: [note(3 * 24 * 60 + 60, ME, "Заменён правилом входа «Место на дисках».")] });
    },
  });

  /* ===== «Исследования»: редкая фабрика на паузе ===== */
  const post = (title: string, at: `@${string}`, term = "4h") => ({ title, at, cwd: "~/projects/research", key: "claude", model: "claude-opus-5-5", pieces: [`${LAB}/roles`], for: term });
  const tick = (run: string) => ({ at: "@server" as const, run: `node tools/factory-check.mjs ${run}`, for: "30s" });
  const research = floor({
    project: "research", repo: `${LAB}/main`, commit: "d0cf9c28040c8cf4f15592c18fce468f177ca301", paused: true, seq: 2,
    def: {
      project: "research", call: [ME],
      posts: {
        lead: post("Руководитель: разговор с владельцем и раздача работы", "@laptop", "1d"),
        wing: post("Поиск: вызовы старого клиента оплаты по всем службам", "@laptop"),
        crawler: post("Сборщик: цены конкурентов, обход каталогов, выгрузка в таблицу", "@base2", "1h"),
        prices: post("Аналитик цен: сводка по сегментам и недельная динамика", "@server"),
        sources: post("Источники: поиск и проверка первичных документов", "@server"),
        stats: post("Статистик: проверка выборок и доверительные интервалы", "@server"),
        editor: post("Редактор отчётов: сведение разделов и единый словарь", "@laptop", "2h"),
        charts: post("Графики: рисунки к отчётам из таблиц результатов", "@laptop", "2h"),
      },
      on: [
        { name: "cycle", title: "Цикл руководителя", every: "3h", to: "lead" },
        { name: "crawl", title: "Тик сборщика", every: "10m", to: "crawler", check: tick("crawl") },
        { name: "questions", title: "Вопросы ждут руководителя", every: "15m", to: "lead", check: tick("questions") },
        { name: "stale", title: "Отчёт не сведён", every: "30m", to: "editor", check: tick("stale") },
        { name: "jump", title: "Цена сегмента выросла", hook: true, to: "prices" },
        { name: "halt", title: "Сборщик остановлен", hook: true, to: "crawler" },
      ],
      kinds: [], places: [], tags: [], asks: [],
    },
    next: { crawl: T + 3 * MIN, questions: T + 11 * MIN, stale: T + 11 * MIN, cycle: T + 95 * MIN },
    fill(add) {
      add(2, "Сводка цен за октябрь — в общий отчёт", "prices", "ready", { by: "lead@laptop", since: T - 10 * HOUR, text: "Свести цены по сегментам за октябрь в раздел «Рынок». Готово: таблица и абзац вывода в отчёте." });
      add(1, "Ревью раздела «Методика»", undefined, "ready", { by: "lead@laptop", since: T - 10 * HOUR, text: "Раздел в ветке report/method. Готово: вердикт и замечания по восьми вопросам." });
    },
  });


  /* ===== «Бот»: фабрика с именами тикетов и местами в дереве проекта ===== */
  const role = (title: string, term = "4h", more: object = {}) => ({ title, at: "@server" as const, cwd: "~/projects/bot", key: "claude", model: "claude-opus-5-5", pieces: ["example/bot-roles"], for: term, ...more });
  const botFloor = floor({
    project: "bot", repo: "example/bot-roles", commit: "5b1e0c7a9d2f4b6c8e0a1c3d5f7092b4c6e8d0f1", paused: false, seq: 130,
    def: {
      project: "bot", call: [ME],
      posts: {
        cto: role("СТО: процесс и устав", "1d"), show: role("Срезы и страницы", "2h", { context: "fresh" }), groom: role("Груминг", "1h", { context: "fresh" }), collect: role("Сбор данных"), raster: role("Растр"), triage: role("Триаж", "2h"),
        design: role("Дизайн", "1d", { context: "thread" }), coders: role("Кодеры", "1d", { size: 3, context: "thread" }), review: role("Проверка", "2h", { context: "fresh" }), expert: role("Знаток"),
      },
      on: [
        { name: "groom", title: "Груминг инбокса", every: "6h", to: "groom" },
        { name: "scan", title: "Скан следующей зоны", every: "1h", to: "collect" },
        { name: "registry", title: "Обнови реестр и страницы сущностей", every: "1h", to: "review" },
        { name: "stop", title: "Тикет встал", to: "cto" },
        // закреплённое, к которому жизнь ещё надо свести, — посту СТО: правило зовёт служба документов
        { name: "fixed", title: "Свести к закреплённому", to: "cto" },
      ],
      kinds: BOT_KINDS, places: BOT_PLACES, tags: BOT_TAG_DEFS, asks: ["Кто от этого зависит", "Как сюда приходит работа"],
    },
    next: { groom: T + 2 * HOUR, scan: T + 20 * MIN },
    fill(add) {
      // предмет тикета (key) — место проекта: по нему тикет стоит на странице места в «Документах»
      const t = (n: number, _name: string, title: string, to: string | undefined, state: Row["state"], _kind?: string, { place, ...r }: Partial<Row> & { place?: string } = {}) => add(n, title, to, state, { since: T - (140 - n) * 7 * MIN, ...r, ...(place !== undefined ? { key: place } : {}) });
      // инбокс: копится до груминга, типа ещё нет
      t(125, "шум-в-логах", "Журнал сборщика забит повторами", undefined, "ready");
      t(126, "медленный-растр", "Растр зоны 6 шёл 40 минут", undefined, "ready");
      t(127, "огонь-дважды", "Класс «огонь на полу» заведён второй раз", undefined, "ready");
      t(128, "карта-без-краёв", "Скан теряет края карты", undefined, "ready");
      t(129, "отчёт-недели", "Сводка классов за неделю", undefined, "ready");
      t(130, "цвет-меток", "Метки классов не различить на растре", undefined, "ready");
      t(118, "скан-зоны-7", "Скан зоны 7", "collect", "work", "data", { session: "collect@server", until: T + 2 * HOUR, on: "scan", by: FACTORY });
      t(124, "скан-зоны-8", "Скан зоны 8", "collect", "ready", "data", { on: "scan", by: FACTORY });
      t(114, "растр-зоны-6", "Растр среза зоны 6", "raster", "work", "data", { session: "raster@server", until: T + HOUR });
      t(119, "растр-зоны-7а", "Растр первой половины зоны 7", "raster", "ready", "data");
      t(109, "классы-зоны-5", "Классы случаев зоны 5", "triage", "work", "data", { session: "triage@server", until: T + 40 * MIN });
      t(111, "ловушки-зоны-4", "Ловушки зоны 4: новый класс?", "triage", "ready", "data", { first: true });
      t(112, "двери-зоны-4", "Двери зоны 4", "triage", "ready", "data");
      t(113, "лут-зоны-5", "Лут за стеной в зоне 5", "triage", "ready", "data");
      t(104, "спорный-класс", "«Лёд» и «скользкий пол» — один класс?", "triage", "stop", "data", { ran: "triage@server", why: "два знатока разошлись: один класс или два?", notes: [note(50, "triage@server", "два знатока разошлись: один класс или два?", "stop")] });
      t(107, "обход-ловушек", "Обход ловушек: схема решения", "design", "work", "design", { place: "move/stuck", session: "design@server", until: T + 20 * HOUR, key: "ловушки" });
      t(121, "класс-или-два", "«Огонь на полу» и «лужа огня» — один класс?", "design", "stop", "design", { place: "fight/dodge", ran: "design@server", by: "design@server", why: "один класс или два: от этого зависит, сколько эталонов писать", notes: [note(30, "design@server", "Один класс или два: от этого зависит, сколько эталонов писать.", "stop")] });
      t(101, "застрял-у-двери", "Бот застревает у двери с рычагом", "coders", "work", "bug", { place: "move/doors", session: "coders@server", until: T + 20 * HOUR, key: "двери" });
      t(103, "падение-на-пустой-карте", "Падение на пустой карте", "coders", "work", "bug", { place: "move/path", session: "coders-2@server", until: T + 21 * HOUR, key: "карта" });
      t(106, "обход-огня-срез-2", "Обход огня: срез 2 из 3", "coders", "work", "slice", { place: "fight/dodge", session: "coders-3@server", until: T + 19 * HOUR, key: "огонь" });
      t(108, "обход-огня-срез-3", "Обход огня: срез 3 из 3", "coders", "ready", "slice", { place: "fight/dodge", key: "огонь" });
      t(115, "лут-не-подбирается", "Лут у стены не подбирается", "coders", "ready", "bug", { place: "loot/pickup", key: "лут" });
      t(117, "двойной-клик", "Двойной клик по сундуку", "coders", "ready", "bug", { place: "loot/pickup", key: "лут", first: true });
      t(120, "таймер-боя", "Таймер боя сбрасывается при паузе", "coders", "ready", "bug", { place: "fight/skills", key: "бой" });
      t(110, "обход-огня-срез-1", "Обход огня: срез 1 из 3", "review", "work", "slice", { place: "fight/dodge", session: "review@server", until: T + 50 * MIN });
      t(116, "дверь-без-рычага", "Дверь без рычага", "review", "ready", "bug");
      t(102, "приёмка-сборки-41", "Приёмка сборки 41", "expert", "ready", "bug");
      t(122, "разбор-инбокса", "Груминг: инбокс за 6 часов", "groom", "wait", undefined, { target: "groom@server", start: T + 2 * HOUR, on: "groom", by: FACTORY });
      // срезы по системам: очередь кодеров и сведённое за неделю
      const SL: Array<[string, string, string]> = [["fight/dodge", "уклонение", "Уклонение"], ["fight/flasks", "фляги", "Фляги"], ["move/stuck", "застревание", "Застревание"], ["move/scout", "разведка", "Разведка зоны"], ["campaign/portals", "порталы", "Порталы"], ["loot/pickup", "подбор", "Подбор с пола"], ["base/commands", "канал", "Канал команд"], ["bosses", "арены", "Арены"]];
      SL.forEach(([place, slug, title], i) => {
        t(60 + i * 3, `${slug}-срез-1`, `${title}: срез 1`, "coders", "done", "slice", { place, session: "coders@server", moved: T - (i + 1) * 9 * HOUR });
        t(61 + i * 3, `${slug}-срез-2`, `${title}: срез 2`, "coders", i % 3 === 0 ? "done" : "ready", "slice", { place, key: slug, ...(i % 3 === 0 ? { session: "coders-2@server", moved: T - (i + 1) * 5 * HOUR } : {}) });
        t(62 + i * 3, `${slug}-срез-3`, `${title}: срез 3`, "coders", "ready", "slice", { place, key: slug });
      });
      t(96, "скан-зоны-6", "Скан зоны 6", "collect", "done", "data", { session: "collect@server", moved: T - 5 * HOUR });
      t(95, "огонь-на-полу", "Класс «огонь на полу»", "triage", "done", "data", { session: "triage@server", moved: T - DAY });
    },
  });

  /* ===== Switchboard: пост кодеров и пост разбора с одним корнем линий — местами под «Host»; две линии в работе, две ждут разбора, на одном тикете спят двенадцать ===== */
  const sbFloor = floor({
    project: "sb", repo: "example/switchboard", commit: "32a02bc3", paused: false, seq: 22,
    def: {
      project: "sb", call: [ME],
      posts: { code: { title: "Кодеры", at: "@laptop", cwd: "~/projects/switchboard", key: "claude", model: "claude-fable-5-2", for: "1d", size: 2, context: "thread", lineRoot: "host" }, triage: { title: "Разбор", at: "@laptop", cwd: "~/projects/switchboard", key: "claude", model: "claude-opus-5-5", for: "2h", context: "fresh", lineRoot: "host" } },
      on: [{ name: "fixed", title: "Свести к закреплённому", to: "show@laptop" }, { name: "findings", title: "Разбор находок линии", to: "triage" }],
      kinds: SB_KINDS, places: SB_PLACES, tags: SB_TAG_DEFS, asks: ["Как идёт запрос"],
    },
    next: {},
    fill(add) {
      add(1, "Эталоны отложены: решение владельца", undefined, "ready", { since: T - 2 * DAY });
      add(2, "Запуск без доустановки", "code", "work", { key: "host/core", session: "code@laptop", since: T - 50 * MIN, until: T + 23 * HOUR });
      add(3, "Откат хода принимает пустой ввод", "code", "work", { key: "host/chat/rewind", session: "code-2@laptop", since: T - 30 * MIN, until: T + 23 * HOUR });
      const queued: Array<[string, string]> = [["host/core", "Держатель: выход по сигналу"], ["host/core/store", "Хранилище: запись после перезапуска"], ["host/chat", "Сжатие при простое"], ["host/proxy", "Прокси: отказ словом на негодный токен"], ["host/proxy", "Смена модели посреди хода"], ["host/proxy/keys", "Порядок ключей из записи флота"]];
      queued.forEach(([key, title], i) => add(4 + i, title, "code", "ready", { key, since: T - (20 - i) * HOUR }));
      // двенадцать спящих ждут одного решения: счёт по линиям — «ждёт», главный блокер — одной строкой
      const asleep = ["host/core", "host/core", "host/core", "host/core", "host/core", "host/chat", "host/chat", "host/chat", "host/chat", "host/proxy", "host/proxy", "host/proxy"];
      asleep.forEach((key, i) => add(10 + i, `Эталон ${key.slice(5)} · ${i + 1}`, "code", "wait", { key, after: ["sb-1"], since: T - (40 - i) * HOUR, moved: T - 2 * DAY }));
      // находки линий accounts и «ядро» ждут разбора: открытый тикет правила входа с ключом ровно этой линии — у поста разбора с тем же корнем
      add(22, "Разбор находок линии", "triage", "ready", { by: FACTORY, on: "findings", key: "host/accounts", since: T - 3 * HOUR });
      add(23, "Разбор находок линии", "triage", "work", { by: FACTORY, on: "findings", key: "host/core", session: "triage@laptop", since: T - 20 * MIN, until: T + 100 * MIN });
    },
  });

  /* ===== «Ферма POE2»: вставшие тикеты ждут человека — у дежурной, у разговора и у поста без сессии ===== */
  const farmFloor = floor({
    project: "farm", repo: "example/poe2-roles", commit: "7c1e0c7a", paused: false, seq: 400, next: {},
    def: { project: "farm", call: [ME], posts: { duty: role("Дежурная", "2h"), op: role("Оператор окон", "2h"), watch: role("Надзор", "2h") }, on: [], kinds: [], places: [], tags: [], asks: [] },
    fill: (add) => {
      ["Выбор цели: какой порог урона считать победой?", "Маршрут акта 2: идти через пещеру?", "Флаконы: тратить ли на толпу?", "Сведение веток: чью правку брать?", "Журнал боя: хранить ли неделю?", "Окно игры зависло: перезапускать?", "Порог смертей на акт", "Замах Геонора: размечать вручную?", "Крафт: бюджет на оружие", "Самоцветы: менять связку?", "Двери: обход или ожидание?", "Счёт побед: с какого дня?", "Отход от толпы: радиус"].forEach((t, i) =>
        add(301 + i, t, "duty", "stop", { session: "duty-2@hub", ran: "duty-2@hub", since: T - (3 + i) * HOUR, why: "нужен выбор человека" }));
      add(320, "Отчёт по актам: какой формат?", undefined, "stop", { session: "chat@hub", since: T - 2 * HOUR, why: "нужен выбор человека" });
      add(321, "Надзор: спор двух правок", "watch", "stop", { session: "watch-neon@hub", ran: "watch-neon@hub", since: T - 5 * HOUR, why: "решить спор может только человек" });
      add(322, "Окна: лицензия второго окна", "op", "stop", { since: T - 9 * HOUR, why: "нужна оплата" });
    },
  });

  const floors = [infra, research, botFloor, sbFloor, farmFloor];
  const own = (project: unknown) => {
    const f = floors.find((x) => x.project === (project ?? HOME));
    if (!f) throw new Refusal("no_factory", `у проекта ${String(project)} определения нет: его применяет factory_apply`);
    return f;
  };
  const find = (id: string) => {
    for (const f of floors) {
      const t = f.tickets.find((x) => x.id === id);
      if (t) return { f, t };
    }
    throw new Refusal("no_ticket", `тикета ${id} нет`);
  };

  return {
    "factory.get": (f) => (f.project === undefined ? { projects: floors.map((x) => ({ project: x.project, ...x.fac })) } : { factory: own(f.project).state() }),
    "factory.pause": (f) => own(f.project).pause(!!f.on),
    "ticket.list": (f) => {
      if (!f.ticket) return own(f.project).list(f);
      const { f: at, t } = find(f.ticket);
      return { tickets: [{ ...at.view(t, true), acts: at.actsOf(t) }] };
    },
    "ticket.new": (f) => own(f.project).create(f),
    "ticket.set": (f) => {
      const { f: at, t } = find(f.ticket);
      return at.set(t, f);
    },
  };
}
