// Мок флота — запросы экранов (кроме разговора): пропуска и люди, аккаунты, профили, архив, инциденты, правила прокси, связь с людьми, наблюдение.
// Формы — те же, что в договоре после первой волны итерации. Подключается одной строкой в fleet.ts: обработчики ложатся поверх прежних.
import {
  type Account, type ArchPoint, type ArchSession, type DeviceRow, type Frame, type KeyRow, type LedgerEvent, type LogRow, type MachineRow, type ObsRow, type PassRow,
  type PersonRow, type Piece, type Project, type ProxyRule, type RepoClone, type SessionRow, type TalkRecord, CLAUDE, machineOf, newId, Refusal, CHANNELS, MODE_WORD, visible } from "@sb/protocol";
import type { Ev } from "./convo.ts";

/** Вход инструмента Claude Code из общих полей рода действия — в файле разговора он лежит как у харнеса. */
const native = (kind: string, i: Record<string, unknown>): Record<string, unknown> =>
  kind === "command" ? { command: i.command, description: i.description } : kind === "read" ? { file_path: i.path } : kind === "edit" ? { file_path: i.path, old_string: i.old, new_string: i.new }
  : kind === "search" ? { pattern: i.query, path: i.path, glob: i.glob } : i;
/** Разговор мока файлом разговора Claude Code: в таком виде его хранит точка архива — сообщения человека и модели, вызовы и их результаты; концов хода в файле нет. */
export function claudeFile(records: TalkRecord[]): Array<Record<string, any>> {
  return visible(records).flatMap((r): Array<Record<string, any>> => {
    const base = { uuid: `r${r.seq}`, timestamp: new Date(r.at).toISOString(), ...(r.under ? { parent_tool_use_id: r.under } : {}) };
    if (r.kind === "in") return [{ ...base, type: "user", uuid: r.id ?? base.uuid, message: { role: "user", content: r.tag ? `<fleet from="${r.from}" kind="${r.tag.kind}">\n${r.text}\n</fleet>` : r.text } }];
    if (r.kind === "tool") return [{ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: r.id, content: r.text, ...(r.error ? { is_error: true } : {}) }] } }];
    if (r.kind !== "out") return [];
    const content = r.parts.map((p) => (p.t === "text" ? { type: "text", text: p.text } : p.t === "think" ? { type: "thinking", thinking: p.text } : { type: "tool_use", id: p.id, name: p.tool, input: native(p.kind, p.input) }));
    const usage = r.usage && { input_tokens: r.usage.in, output_tokens: r.usage.out, cache_read_input_tokens: r.usage.cached ?? 0, cache_creation_input_tokens: r.usage.written ?? 0 };
    return [{ ...base, type: "assistant", message: { id: `msg_${r.seq}`, role: "assistant", model: r.model, content, ...(usage ? { usage } : {}) } }];
  });
}
export type MockCtx = {
  /** ручной порядок траты аккаунтов Claude */ spend: { order: string[] | null };
  now: () => number; T: number; ME: string; MY_ADDR: string;
  machines: Record<string, MachineRow>; sessions: Record<string, SessionRow>; people: PersonRow[]; projects: Project[]; passes: PassRow[]; devices: DeviceRow[];
  keys: KeyRow[]; accounts: Record<string, Account[]>; catalogs: Record<string, { models: Array<{ id: string; name?: string; family?: string; window?: number }> }>; moves: LogRow[]; pieces: Piece[]; archive: ArchSession[];
  prefs: Record<"me" | "fleet", Record<string, unknown>>; ledger: LedgerEvent[]; obs: ObsRow[];
  archPoints: (s: ArchSession) => ArchPoint[]; journal: (machine: string) => Array<{ t: number; part: string; level: "info" | "warn" | "error"; msg: string; machine: string; trace: string }>;
  /** разговор сессии записями и запись в него: место записи ставит мок флота */
  talk: (c: string) => TalkRecord[]; emit: (c: string, items: readonly Ev[]) => unknown;
  need: <T>(v: T | undefined, why: string) => T; mach: (f: Frame) => string; sess: (f: Frame) => { c: string; s: SessionRow };
  delta: (d: object) => void; setRow: (c: string, patch: Partial<SessionRow> | null) => void;
  row: (callsign: string, state: SessionRow["state"], project: string | undefined, r?: Record<string, unknown>) => SessionRow;
};

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** Проверка правил на тексте — упрощённый движок мока: буквальный текст и регулярка, замена или удаление совпадения, строки, абзаца, блока. */
export function applyRules(text: string, rules: Array<Partial<ProxyRule> & { name: string }>, scope = "user", model = ""): { after: string; hits: Record<string, number>; flaws: Record<string, string> } {
  const hits: Record<string, number> = {}, flaws: Record<string, string> = {};
  let after = text;
  for (const r of rules) {
    if (r.on === false) continue;
    if (!r.pattern) { flaws[r.name] = "нечего искать"; continue; }
    if (r.scopes?.length && !r.scopes.includes(scope as never)) continue;
    if (r.models?.length && !r.models.some((m) => new RegExp("^" + m.split("*").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$").test(model))) continue;
    let re: RegExp;
    try {
      re = new RegExp(r.kind === "regex" ? r.pattern : r.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g" + (r.icase ? "i" : ""));
    } catch (e) {
      flaws[r.name] = "выражение не разобрано: " + (e as Error).message;
      continue;
    }
    const to = r.action === "delete" ? "" : r.replacement ?? "";
    const unit = r.unit ?? "match";
    let n = 0;
    if (unit === "match") after = after.replace(re, (...a) => (n++, r.kind === "regex" ? to.replace(/\$(\d)/g, (_, i) => a[Number(i)] ?? "") : to));
    else if (unit === "block") { if (re.test(after)) (n = 1, after = to); }
    else {
      const sep = unit === "line" ? "\n" : "\n\n";
      after = after.split(sep).flatMap((part) => (new RegExp(re.source, re.flags.replace("g", "")).test(part) ? (n++, r.action === "delete" ? [] : [to]) : [part])).join(sep);
    }
    hits[r.name] = n;
  }
  return { after, hits, flaws };
}

export function screenHandlers(c: MockCtx): Record<string, (f: any) => unknown> {
  /** к каким аккаунтам подключены проекты: «Исследования» — к аккаунту work, остальные берут любой */
  const routes: Array<{ project: string; accounts: string[]; strategy?: boolean }> = [{ project: "research", accounts: ["work@example.com"] }];
  const { now, T, ME, MY_ADDR, machines, sessions, people, projects, passes, devices, keys, accounts, catalogs, moves, pieces, archive, prefs, ledger, obs } = c;
  const online = (m: string) => machines[m]?.online === true;

  /* ===== Данные в формах договора ===== */
  for (const p of passes) {
    p.by = p.addr === "pult" + ME ? undefined : p.person === ME ? MY_ADDR : MY_ADDR;
    p.online = !p.wait && (p.addr.startsWith("@") ? online(p.addr.slice(1)) : p.addr === MY_ADDR || (p.seen ?? 0) > T - 30 * MIN);
  }
  const devicesOf = (person: string) => passes.filter((p) => p.person === person).map((p) => ({ kid: p.kid, addr: p.addr, wait: p.wait, online: !!p.online, at: p.at, ...(p.seen ? { seen: p.seen } : {}) }));
  for (const k of keys) k.sessions = Object.values(sessions).filter((s) => (k.protocol === CLAUDE ? s.account === k.name : s.spec.key === k.name)).length;
  for (const a of archive) Object.assign(a, { live: !!sessions[a.callsign] && sessions[a.callsign].state !== "stopped", owner: machines[a.machine]?.owner ?? ME });
  const repos: Record<string, RepoClone[]> = {
    laptop: [
      { repo: "example/sb-base", state: "ok", dir: "~/.switchboard2/home/host/data/profiles/example--sb-base", at: T - 40_000 },
      { repo: "example/sb-web", state: "ok", at: T - 40_000 },
      { repo: "example/sb-ops", state: "conflict", op: "merge", files: ["skills/deploy/SKILL.md"], at: T - 2 * HOUR },
      { repo: "example/sb-research", state: "error", op: "clone", error: "нет доступа у приложения GitHub", at: T - 3 * HOUR },
    ],
  };
  Object.assign(prefs.fleet, {
    "proxy.rules": [
      { name: "Внутренние адреса", on: true, scopes: ["user", "tool_result"], kind: "literal", unit: "match", action: "replace", pattern: "internal.example.com", replacement: "example.com" },
      { name: "Имена клиентов", on: true, scopes: ["user", "assistant", "tool_result"], kind: "regex", unit: "match", action: "replace", pattern: "ООО «[^»]+»", replacement: "ООО «Клиент»" },
      { name: "Номера карт", on: false, scopes: ["user", "tool_result"], kind: "regex", unit: "line", action: "delete", pattern: "\\b\\d{4} \\d{4} \\d{4} \\d{4}\\b", models: ["glm-*"] },
    ] satisfies ProxyRule[],
    "profiles.repos": ["example/sb-base", "example/sb-web", "example/sb-ops", "example/sb-research"],
    prices: { "claude-fable": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }, "claude-sonnet": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }, glm: { input: 0.6, output: 2.2 } },
    "obs.alerts": { min: 50 },
  });
  let bot: { bot: string; on: boolean } = { bot: "switchboard_fleet_bot", on: true };
  const reports: Array<{ at: number; part: string; level: string; msg: string; who: string }> = [{ at: T - 26 * MIN, part: "host", level: "error", msg: "host-profiles: сведение example/sb-research не прошло: нет доступа", who: "@laptop" }];

  const folderCheck = (cwd: string, machine: string) => {
    const dir = cwd || "~/projects/site";
    const shared = Object.values(sessions).filter((s) => machineOf(s.callsign) === machine && s.spec.cwd === dir && s.state !== "stopped").map((s) => s.callsign);
    const folder = /nope|other/.test(dir) ? "other" : /new|empty/.test(dir) ? "empty" : shared.length ? "shared" : /dirty/.test(dir) ? "dirty" : "same";
    return { folder, dir, files: folder === "dirty" ? 3 : 0, branch: "sb/point" as string | null, sessions: folder === "shared" ? shared : [] };
  };

  return {
    /* пропуска и люди */
    invite: (f) => {
      const person = f.owner ?? (String(f.addr).includes("~") ? "~" + String(f.addr).split("~")[1] : ME);
      if (f.fresh && people.some((p) => p.person === person)) throw new Refusal("exists", `${person.slice(1)} уже во флоте`);
      if (!people.some((p) => p.person === person)) people.push({ person, admin: false, projects: [], at: now() });
      const kid = "k" + newId().slice(0, 6);
      passes.unshift({ kid, addr: f.addr, person, wait: true, at: now(), by: MY_ADDR, online: false });
      return { kid, invite: `home:${kid}:${newId()}${newId()}` };
    },
    passes: (f) => ({ passes: passes.filter((p) => (!f.kind || (f.kind === "machine") === p.addr.startsWith("@")) && (!f.kids || f.kids.includes(p.kid))) }),
    "people.list": () => ({ people: people.map((p) => ({ ...p, online: p.person === ME || devicesOf(p.person).some((d) => d.online && !d.addr.startsWith("@")), devices: devicesOf(p.person) })), projects }),
    "people.remove": (f) => {
      people.splice(people.findIndex((p) => p.person === f.person), 1);
      for (let i = passes.length - 1; i >= 0; i--) if (passes[i]!.person === f.person) passes.splice(i, 1);
      return {};
    },
    consent: (f) => {
      let host = "";
      try {
        host = new URL(f.client).host;
        if (new URL(f.back).protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(new URL(f.back).hostname)) throw new Error("back");
      } catch {
        throw new Refusal("bad_client", "адреса возврата нет в описании клиента");
      }
      const kid = "k" + newId().slice(0, 6), addr = `${f.label ?? "claude"}${ME}`;
      passes.unshift({ kid, addr, person: ME, wait: true, at: now(), by: MY_ADDR, online: false });
      return { code: `home:${kid}:${newId()}${newId()}`, kid, addr, client: { name: host, uri: f.client } };
    },
    // у сессии короткая строка — как у объекта флота; полная — по full
    "fleet.list": (f) => ({
      machines: Object.values(machines).filter((m) => !f.machine || m.name === f.machine),
      sessions: Object.values(sessions).filter((s) => (!f.machine || machineOf(s.callsign) === f.machine) && (!f.project || s.spec.project === f.project) && (!f.state || s.state === f.state)).map((s) => (f.full ? s : {
        callsign: s.callsign, state: s.state, ...(s.title ?? s.spec.title ? { title: s.title ?? s.spec.title } : {}), cwd: s.spec.cwd, ...(s.spec.key ? { key: s.spec.key } : {}), ...(s.spec.model ? { model: s.spec.model } : {}),
        ...(s.spec.parent ? { parent: s.spec.parent } : {}), ...(s.spec.project ? { project: s.spec.project } : {}), ...(s.doing ? { doing: s.doing } : {}), ...(s.ask ? { ask: { id: s.ask.id, kind: s.ask.kind, text: s.ask.text } } : {}),
      })),
      people: people.filter((p) => devicesOf(p.person).some((d) => d.online && !d.addr.startsWith("@"))).map((p) => ({ person: p.person, ...(p.name ? { name: p.name } : {}), devices: devicesOf(p.person).filter((d) => d.online && !d.addr.startsWith("@")).map((d) => d.addr) })),
    }),

    /* аккаунты и ключи */
    "keys.list": () => ({ keys, ...(c.spend.order ? { order: c.spend.order } : {}), ...(routes.length ? { routes } : {}) }),
    "keys.route": (f) => { const i = routes.findIndex((r) => r.project === f.project); if (i >= 0) routes.splice(i, 1); if (f.strategy) routes.push({ project: f.project, accounts: [], strategy: true }); else if (f.accounts.length) routes.push(f); return {}; },
    "keys.order": (f) => ((c.spend.order = f.names), {}),
    // каталог служба не хранит: спрашивает провайдера на каждый запрос
    "keys.models": (f) => {
      if (f.name === CLAUDE && !keys.some((k) => k.protocol === CLAUDE)) throw new Refusal("no_account", "аккаунтов Claude у флота нет");
      // каталог Meta не отвечает: отказ чтения без своего блока на экране виден строкой в полосе наверху
      if (f.name === "meta-down") throw new Refusal("provider_error", "каталог моделей Meta не ответил: 502");
      return c.need(catalogs[f.name], `ключа ${f.name} нет`);
    },
    "keys.set": (f) => {
      const k = keys.find((x) => x.name === f.name);
      if (!k && !f.value) throw new Refusal("not_found", `ключа ${f.name} нет: первому сохранению нужно значение`);
      if (f.protocol === CLAUDE) {
        // аккаунт Claude: годовой токен виден каждой машине; новый токен — аккаунт снова годен
        const short = String(f.name).split("@")[0];
        const was = k?.channels ?? {};
        // «все сюда»: час нажатия ставит служба
        const merged = (ch: "fable" | "other") => ({ mode: f.channels?.[ch]?.mode ?? was[ch]?.mode ?? ("auto" as const), ...(f.channels?.[ch]?.pull ? { pull: now() } : was[ch]?.pull ? { pull: was[ch]!.pull } : {}) });
        const channels = { fable: merged("fable"), other: merged("other") };
        const next = { name: f.name, protocol: CLAUDE, at: k?.at ?? now(), tail: f.value ? "…" + String(f.value).slice(-4) : k!.tail, channels, ...(k?.strategy ? { strategy: k.strategy } : {}), expires: f.value ? now() + 365 * DAY : k!.expires };
        if (k) Object.assign(k, next);
        else keys.push(next);
        const live = Object.values(sessions).filter((s) => s.spec.key === CLAUDE && s.account && s.state !== "stopped" && s.state !== "failed");
        const chOf = (s: (typeof live)[number]) => (/fable/i.test(s.spec.model ?? "") ? "fable" : "other");
        const open = (name: string, s: (typeof live)[number]) => { const x = keys.find((y) => y.name === name), r = routes.find((y) => y.project === s.spec.project); return !!x && (x.channels?.[chOf(s)]?.mode ?? "auto") !== "off" && (!r || (r.strategy ? !!x.strategy : r.accounts.includes(name))); };
        const word = { fable: "Fable", other: "обычные" };
        for (const ch of CHANNELS) {
          const set = f.channels?.[ch];
          if (!set) continue;
          // «все сюда»: сессии канала по всему флоту переходят на этот аккаунт сразу
          if (set.pull) {
            const come = live.filter((s) => chOf(s) === ch && s.account !== f.name && open(f.name, s));
            for (const s of come) c.setRow(s.callsign, { account: f.name });
            moves.push({ at: now(), machine: "", part: "services", level: "info", msg: "account.use", account: f.name, kind: "pull", text: `${short} · ${word[ch]}: все сюда — ${come.length} · ${c.ME}` } as LogRow);
          } else if (set.mode && set.mode !== (was[ch]?.mode ?? "auto")) {
            moves.push({ at: now(), machine: "", part: "services", level: "info", msg: "account.use", account: f.name, kind: set.mode, text: `${short} · ${word[ch]}: ${MODE_WORD[set.mode as keyof typeof MODE_WORD]} · ${c.ME}` } as LogRow);
          }
        }
        // канал выключили: вызов оборван, сессия уже на другом аккаунте своей машины
        for (const s of live) {
          if (s.account !== f.name || open(f.name, s)) continue;
          const m = machineOf(s.callsign) ?? "";
          const to = accounts[m]?.find((a) => a.ok && a.name !== f.name && open(a.name, s))?.name;
          c.setRow(s.callsign, { account: to });
          if (to) moves.push({ at: now() + 1, machine: m, part: "host", level: "info", msg: "account.moved", session: s.callsign, account: to, kind: "moved", text: `${s.callsign.split("@")[0]}: ${short} → ${to.split("@")[0]} · аккаунт закрыт` } as LogRow);
        }
        for (const [m, list] of Object.entries(accounts)) {
          if (!machines[m]?.online) continue;
          const a = list.find((x) => x.name === f.name);
          if (a && f.value) Object.assign(a, { ok: true, why: undefined });
          else if (!a) list.push({ name: f.name, ok: true, limits: [] });
        }
        return {};
      }
      const next = { name: f.name, protocol: f.protocol, base: f.base, settings: f.settings, env: f.env, at: now(), tail: f.value ? "…" + String(f.value).slice(-4) : k!.tail, sessions: k?.sessions ?? 0 };
      if (k) Object.assign(k, next);
      else (keys.push(next), (catalogs[f.name] ??= { models: [{ id: f.name + "-large", window: 200_000 }, { id: f.name + "-small", window: 128_000 }] }));
      return {};
    },
    // история флота из ClickHouse: строки журналов машин, новые первыми
    "log.query": (f) => {
      const fit = moves.filter((l) => (!f.msg || l.msg.startsWith(f.msg)) && (!f.machine || l.machine === f.machine) && (!f.account || l.account === f.account) && (!f.session || l.session === f.session)).sort((x, y) => y.at - x.at);
      return { lines: fit.slice(0, f.limit ?? 50), more: fit.length > (f.limit ?? 50) };
    },
        "keys.remove": (f) => {
      const on = Object.values(sessions).filter((s) => (s.spec.key === f.name || s.account === f.name) && s.state !== "stopped" && s.state !== "failed").map((s) => s.callsign);
      if (f.probe) return { sessions: on };
      keys.splice(keys.findIndex((k) => k.name === f.name), 1);
      // аккаунт удалён: его сессии переходят на другой аккаунт машины
      for (const s of Object.values(sessions)) if (s.account === f.name) c.setRow(s.callsign, { account: accounts[machineOf(s.callsign) ?? ""]?.find((a) => a.ok && a.name !== f.name)?.name });
      return {};
    },

    /* профили */
    "profile.list": (f) => {
      const m = c.mach(f);
      return { pieces, repos: repos[m] ?? repos.laptop!.map((r) => ({ ...r, state: "ok" as const, op: undefined, error: undefined, files: undefined })) };
    },
    "profile.sync": (f) => {
      const m = c.mach(f);
      const list = (repos[m] ?? (repos[m] = repos.laptop!.map((r) => ({ ...r, state: "ok" as const })))).map((r) => (r.state === "conflict" ? r : r.state === "error" ? r : { ...r, state: "ok" as const, at: now() }));
      repos[m] = list;
      return { repos: list };
    },
    "profile.view": (f) => {
      c.mach(f);
      const picked = (f.pieces as string[]).filter((p) => pieces.find((x) => x.id === p)?.ok);
      const of = (p: string) => [
        { kind: "skill", name: p === "web" ? "shots" : p === "ops" ? "deploy" : "design", piece: p, path: `skills/${p === "web" ? "shots" : p === "ops" ? "deploy" : "design"}/SKILL.md`, about: p === "web" ? "Снимки экранов настоящего кода" : p === "ops" ? "Выкладка по шагам" : "Дизайн в персоне архитектора" },
        { kind: "skill", name: p === "web" ? "a11y" : p === "ops" ? "logs" : "deliver", piece: p, path: `skills/${p === "web" ? "a11y" : p === "ops" ? "logs" : "deliver"}/SKILL.md`, about: p === "web" ? "Проверка доступности" : p === "ops" ? "Разбор журналов" : "Довести принятое до конца" },
        ...(p === "base" ? [
          { kind: "instructions", name: "CLAUDE.md", piece: p, path: "CLAUDE.md", about: "Устав: как работаем, проверка, устройство" },
          { kind: "rule", name: "russian", piece: p, path: "rules/russian.md", about: "Общение по-русски, идентификаторы по-английски" },
          { kind: "hook", name: "PreToolUse", piece: p, about: "Bash → node hooks/gate.mjs" },
          { kind: "agent", name: "architect", piece: p, path: "agents/architect.md", about: "Слепой архитектор" },
          { kind: "memory", name: "memory", piece: p, path: "memory/MEMORY.md", about: "файлов 12" },
        ] : []),
        ...(p === "web" ? [{ kind: "mcp", name: "playwright", piece: p, about: "npx @playwright/mcp" }, { kind: "agent", name: "critic", piece: p, path: "agents/critic.md", about: "Критик прототипа" }, { kind: "command", name: "shots", piece: p, path: "commands/shots.md", about: "Снять экраны" }] : []),
        ...(p === "ops" ? [{ kind: "command", name: "deploy", piece: p, path: "commands/deploy.md", about: "Выложить сборку" }] : []),
      ];
      const settings: Record<string, { value: unknown; from: string; lost: Array<{ value: unknown; from: string }> }> = picked.length ? {
        "permissions.defaultMode": { value: "bypassPermissions", from: picked[0]!, lost: [] },
        ...(picked.includes("web") ? { "env.BROWSER": { value: "chrome", from: "web", lost: picked.includes("ops") ? [{ value: "none", from: "ops" }] : [] } } : {}),
        ...(picked.includes("ops") ? { "includeCoAuthoredBy": { value: false, from: "ops", lost: picked.includes("base") ? [{ value: true, from: "base" }] : [] } } : {}),
      } : {};
      return {
        items: [...picked.flatMap(of), ...Object.entries(settings).map(([name, w]) => ({ kind: "setting", name, piece: w.from, about: JSON.stringify(w.value) }))],
        prompt: picked.includes("base") ? { agent: { name: "architect", from: "base", path: "agents/architect.md" }, style: { name: "plain", from: "base", found: !picked.includes("web"), path: "output-styles/plain.md" }, append: "Память этой сессии: ~/.switchboard2/home/host/data/profiles/example--sb-base/memory — читай MEMORY.md в начале работы." } : {},
        tree: picked.map((id) => ({ id, set: id === "web", ...(id === "web" ? { children: [{ id: "web-shots", set: false }, { id: "web-a11y", set: false }] } : {}) })),
        settings,
        files: Object.fromEntries(picked.map((p) => [p, [{ path: "CLAUDE.md", size: 4812 }, { path: "skills/design/SKILL.md", size: 3120 }, { path: "notes/todo.txt", size: 240 }, { path: "settings.json", size: 512 }]])),
        other: picked.map((p) => ({ from: p, path: "notes/todo.txt" })),
        // мера индекса памяти — готовой от машины: пределы Claude страница не знает
        memory: picked.includes("base") ? [{ piece: "base", path: "memory/MEMORY.md", lines: 66, bytes: 12_100, maxLines: 200, maxBytes: 25_000, over: false }] : [],
      };
    },

    /* точки и архив */
    "points.save": (f) => {
      const { c: cs } = c.sess(f);
      if (f.move && Object.values(sessions).some((s) => s.spec.wing && s.callsign === cs)) throw new Refusal("has_wing", `${cs} ведёт ведомого: сначала снимите пару`);
      const a = archive.find((x) => x.callsign === cs);
      if (a) (a.points++, (a.last = now()));
      if (f.stop || f.move) c.setRow(cs, { state: "stopped", doing: undefined });
      return { point: "p" + (a?.points ?? 1) };
    },
    "points.raise": (f) => {
      const m = c.mach(f);
      const src = c.need(archive.find((a) => a.sid === f.sid), "такой сессии в архиве нет");
      const check = folderCheck(f.cwd ?? src.cwd ?? "", m);
      if (f.dryRun) return { check };
      if (check.folder === "other") throw new Refusal("bad_dir", `${check.dir}: другой репозиторий`);
      const here = sessions[src.callsign] && machineOf(src.callsign) === m && !f.name ? sessions[src.callsign] : undefined;
      if (here && !f.move) {
        // откат на месте: та же сессия запускается с точки
        if (here.state !== "stopped" && here.state !== "failed") throw new Refusal("running", `${here.callsign} ещё идёт: остановите её перед откатом`);
        c.setRow(here.callsign, { state: "idle", last: now(), error: undefined, result: `Откат к точке ${f.point ?? "последней"}` });
        return { callsign: here.callsign };
      }
      const name = f.name ?? src.callsign.split("@")[0];
      const cs = `${name}@${m}`;
      if (sessions[cs]) throw new Refusal("name_taken", `сессия ${cs} уже есть`);
      // как Host: провайдер и модель — названные в запросе, иначе из документа точки; нет ни там, ни там — отказ
      const key = f.key ?? src.key, model = f.model ?? (src.key ? src.model : undefined);
      if (!key) throw new Refusal("key_required", "назовите провайдера: claude или имя ключа флота");
      if (!model) throw new Refusal("model_required", "назовите модель: точное имя из каталога провайдера");
      // поднятая сессия продолжает разговор точки: записи встают в её разговор на свои места
      c.emit(cs, visible(c.talk(src.callsign)).map(({ talk: _talk, seq: _seq, session: _session, ...r }) => r as Ev));
      sessions[cs] = c.row(cs, "idle", src.project, { title: src.title, cwd: f.cwd ?? src.cwd, last: now(), since: now(), model });
      sessions[cs].spec = { ...sessions[cs].spec, key };
      c.delta({ sessions: [{ callsign: cs, row: sessions[cs] }] });
      // перенос: прежняя машина отпускает сессию
      if (f.move && sessions[src.callsign] && src.callsign !== cs) c.setRow(src.callsign, null);
      if (f.move) Object.assign(src, { machine: m, callsign: cs, live: true });
      return { callsign: cs };
    },
    "points.list": (f) => {
      if (f.sid) {
        const s = c.need(archive.find((a) => a.sid === f.sid), "такой сессии в архиве нет");
        const pts = c.archPoints(s);
        return { sessions: [s], points: pts.map((p, i) => ({ ...p, ...(i < pts.length - 1 ? { until: p.at + 30 * DAY } : {}) })), more: false };
      }
      const q = String(f.q ?? "").trim().toLowerCase();
      const found = archive.filter((a) => (!f.machine || a.machine === f.machine) && (!f.since || a.last >= f.since)).flatMap((a) => {
        const row = { ...a, live: !!sessions[a.callsign] && sessions[a.callsign].state !== "stopped" };
        if (!q) return [row];
        const line = claudeFile(c.talk(a.callsign)).flatMap((e) => (e.type === "assistant" ? (e.message.content as any[]).filter((b) => b.type === "text").map((b) => String(b.text)) : typeof e.message?.content === "string" ? [e.message.content] : [])).flatMap((t) => t.split("\n")).find((l) => l.toLowerCase().includes(q));
        const hit = line ?? (a.title?.toLowerCase().includes(q) ? a.title : undefined);
        return hit ? [{ ...row, hit: hit.slice(0, 160), hitPoint: `p${Math.max(1, a.points - 1)}` }] : [];
      });
      return { sessions: found.sort((a, b) => (f.order === "tokens" ? (b.tokens ?? 0) - (a.tokens ?? 0) : b.last - a.last)), more: false };
    },
    "points.history": (f) => {
      const s = c.need(archive.find((a) => a.sid === f.sid), "такой сессии в архиве нет");
      const file = claudeFile(c.talk(s.callsign));
      const all = file.length ? file : [{ type: "user", uuid: "h1", message: { role: "user", content: "Продолжи с прошлого раза." } }, { type: "assistant", uuid: "h2", message: { id: "mh2", content: [{ type: "text", text: `Работа по «${s.title}» доведена до точки. Тесты зелёные.` }] } }];
      const end = f.before ? Math.max(0, all.findIndex((e) => e.uuid === f.before)) : all.length;
      const start = Math.max(0, end - (f.limit ?? 80));
      return { events: all.slice(start, end), more: start > 0, point: f.point ?? `p${s.points}` };
    },
    "points.calls": (f) => {
      const s = c.need(archive.find((a) => a.sid === f.sid), "такой сессии в архиве нет");
      const n = 6 + (s.points % 5);
      return { point: f.point ?? `p${s.points}`, calls: Array.from({ length: n }, (_, i) => ({ call: `c${i}`, at: s.last - (n - i) * 4 * MIN, model: s.model ?? "claude-fable-5-2", input: 1200 + i * 310, output: 400 + i * 95, cacheRead: 38_000 + i * 2100, cacheWrite: i ? 900 : 41_000, cost: Math.round((0.04 + i * 0.011) * 1000) / 1000 })) };
    },
    "points.delete": (f) => {
      const i = archive.findIndex((a) => a.sid === f.sid);
      if (i < 0) throw new Refusal("not_found", "такой сессии в архиве нет");
      if (f.expect && f.expect !== `p${archive[i]!.points}`) throw new Refusal("changed", "в архиве уже есть более новая точка");
      archive.splice(i, 1);
      return {};
    },

    /* журналы */
    "machine.journal": (f) => {
      const kindOf = (l: { level: string; msg: string }) => (/сбой|вышел|failed/.test(l.msg) ? "stop" : /отказ|устарел/.test(l.msg) ? "refuse" : "note");
      const name = f.session ? String(f.session).split("@")[0] : "";
      const all = c.journal(c.mach(f)).filter((l) => (!f.level || l.level === f.level) && (!f.part || l.part === f.part) && (!f.of || l.trace === f.of) && (!f.kind || kindOf(l) === f.kind) && (!f.since || l.t >= f.since) && (!name || l.msg.includes("сессия " + name)));
      const rest = f.before ? all.filter((l) => l.t < f.before) : all;
      return { lines: rest.slice(0, f.limit ?? 40), more: rest.length > (f.limit ?? 40) };
    },
    "ledger.read": (f) => {
      const all = ledger.filter((e) => (!f.what || e.what.startsWith(f.what)) && (!f.machine || e.machine === f.machine));
      if (f.after) return { events: all.filter((e) => e.at > f.after).reverse(), more: false };
      const rest = f.before ? all.filter((e) => e.at < f.before) : all;
      return { events: rest.slice(0, f.limit ?? 50), more: rest.length > (f.limit ?? 50) };
    },

    /* правила прокси */
    "rules.test": (f) => {
      c.mach(f);
      return applyRules(String(f.text), (f.rules as ProxyRule[] | undefined) ?? (prefs.fleet["proxy.rules"] as ProxyRule[]), f.scope ?? "user", f.model ?? "");
    },

    /* связь с людьми */
    "reach.key": () => ({ key: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" }),
    "reach.subscribe": (f) => {
      if (!/^https:\/\//.test(f.endpoint) || String(f.p256dh).length < 20 || String(f.auth).length < 8) throw new Refusal("bad_input", "подписка браузера не разобрана");
      devices.push({ id: "d" + newId().slice(0, 4), kind: "webpush", person: ME, label: f.label ?? "Этот браузер", at: now(), kid: "k1a2b3" });
      return { id: devices.at(-1)!.id };
    },
    "reach.bot": (f) => {
      if (f.token === null) bot = { bot: "", on: false };
      else if (typeof f.token === "string") bot = { bot: "switchboard_fleet_bot", on: true };
      return bot.on ? bot : { on: false };
    },
    "reach.telegram": () => {
      if (!bot.on) throw new Refusal("no_telegram", "бот Telegram у флота не подключён");
      return { code: "SB-" + newId().slice(0, 6).toUpperCase(), bot: bot.bot };
    },

    /* GitHub */
    "github.setup": (f) => (f.code ? { installed: true } : { installed: false, form: { action: "https://github.com/settings/apps/new?state=mock", manifest: { name: "switchboard-fleet", redirect_url: f.redirect } } }),

    /* наблюдение */
    "obs.health": () => {
      const all = Object.values(machines);
      return {
        machines: { total: all.length, online: all.filter((m) => m.online).length, offline: all.filter((m) => !m.online).map((m) => ({ name: m.name, since: m.since })) },
        sessions: { total: Object.keys(sessions).length, failed: Object.values(sessions).filter((s) => s.state === "failed").map((s) => s.callsign), waiting: Object.values(sessions).filter((s) => s.state === "waiting").length },
        refused: obs.filter((r) => r.at >= now() - HOUR && r.type !== "report").length,
        failures: ledger.filter((e) => /^(host|keeper)\.(failed|restarted)$/.test(e.what)).slice(0, 5),
        reports: reports.slice(0, 10),
      };
    },
    "obs.report": (f) => {
      reports.unshift({ at: now(), part: f.part, level: f.level, msg: f.msg, who: MY_ADDR });
      obs.unshift({ trace: "t" + newId(), at: now(), type: "report", from: MY_ADDR, word: f.level, why: f.msg, ms: 0 });
      return {};
    },
  };
}
