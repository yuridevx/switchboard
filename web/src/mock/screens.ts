// Мок флота — запросы экранов (кроме разговора): пропуска и люди, аккаунты, профили, архив, инциденты, правила прокси, связь с людьми, наблюдение.
// Формы — те же, что в договоре после первой волны итерации. Подключается одной строкой в fleet.ts: обработчики ложатся поверх прежних.
import {
  type Account, type ArchPoint, type ArchSession, type DeviceRow, type Frame, type KeyRow, type LedgerEvent, lineKind, type LogLine, type LogRow, type MachineRow, type ObsRow, type PassRow,
  type AlertPrefs, type PersonRow, type Piece, type Prices, type Project, type ProxyRule, type RepoClone, type SessionRow, type TalkRecord, CLAUDE, machineOf, newId, Refusal, CHANNEL_WORD, KIND_CHANNELS, MODE_WORD, channelOf, isAccount, isResourceName, resourceLabel, type AccountKind, type Channel, type Pool, type ProjectRoute, type Model } from "@sb/protocol";
import type { Ev } from "./convo.ts";

export type MockCtx = {
  now: () => number; T: number; ME: string; MY_ADDR: string;
  machines: Record<string, MachineRow>; sessions: Record<string, SessionRow>; people: PersonRow[]; projects: Project[]; passes: PassRow[]; devices: DeviceRow[];
  keys: KeyRow[]; accounts: Record<string, Account[]>; catalogs: Record<string, { models: Model[] }>; moves: LogRow[]; pieces: Piece[]; archive: ArchSession[]; /** сессия архива идёт: по её постоянному номеру, как у архива */ liveOf(a: ArchSession): boolean;
  /** место точек сессии архива в разговоре флота, по точке */ places: Map<string, Array<{ talk: string; seq: number }>>;
  prefs: Record<string, unknown>; ledger: LedgerEvent[]; obs: ObsRow[];
  archPoints: (s: ArchSession) => ArchPoint[]; journal: (machine: string) => LogLine[];
  /** разговор сессии записями и запись в него: место записи ставит мок флота */
  talk: (c: string) => TalkRecord[]; /** разговор флота, который ведёт сессия */ talkOf: (c: string) => string; emit: (c: string, items: readonly Ev[]) => unknown;
  need: <T>(v: T | undefined, why: string) => T; mach: (f: Frame) => string; sess: (f: Frame) => { c: string; s: SessionRow };
  delta: (d: object) => void; /** хозяин записей говорит страницам «изменилось» */ changed: (module: string) => void; setRow: (c: string, patch: Partial<SessionRow> | null) => void;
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
  /** пулы ресурсов: ресурс может стоять в нескольких (night, work и ChatGPT team — в двух); lab и crm — вне пулов */
  const E = (...n: string[]) => n.map((x) => (x.includes("/") ? x : x + "@example.com"));
  const pools: Pool[] = [
    { name: "основной", accounts: E("yuri", "anya", "night", "work", "ops", "core", "data", "chatgpt/yuri@example.com", "yuri.g") },
    { name: "ночной", accounts: E("night", "bot", "ml", "sales", "qa", "chatgpt/team@example.com", "lab.g") },
    { name: "опыты", accounts: E("dev", "edge", "docs", "pay", "ext", "sup", "work", "chatgpt/team@example.com") },
  ];
  /** что дано проекту: все ресурсы или пулы поимённо; у «Бота» записи нет — его сессии ресурса не получают */
  const routes: ProjectRoute[] = [{ project: "site", pools: ["основной"] }, { project: "infra", pools: ["основной", "ночной"] }, { project: "research", pools: ["опыты"] }, { project: "sb", all: true }];
  const { now, T, ME, MY_ADDR, machines, sessions, people, projects, passes, devices, keys, accounts, catalogs, moves, pieces, archive, ledger, obs } = c;
  const online = (m: string) => machines[m]?.online === true;

  /* ===== Данные в формах договора ===== */
  for (const p of passes) {
    p.by = p.addr === "pult" + ME ? undefined : p.person === ME ? MY_ADDR : MY_ADDR;
    p.online = !p.wait && (p.addr.startsWith("@") ? online(p.addr.slice(1)) : p.addr === MY_ADDR || (p.seen ?? 0) > T - 30 * MIN);
  }
  const devicesOf = (person: string) => passes.filter((p) => p.person === person).map((p) => ({ kid: p.kid, addr: p.addr, wait: p.wait, online: !!p.online, at: p.at, ...(p.seen ? { seen: p.seen } : {}) }));
  // метка «беречь Fable» — у четырёх аккаунтов; тариф — из счёта: у Claude 10x, у четырёх 5x; у bot счёта не было — тариф не записан
  for (const k of keys) if (k.protocol === CLAUDE && ["yuri", "anya", "work", "core"].includes(resourceLabel(k.name))) k.keep = true;
  for (const k of keys) if (k.protocol === CLAUDE && resourceLabel(k.name) !== "bot") k.tier = ["night", "sales", "dev", "docs"].includes(resourceLabel(k.name)) ? "5x" : "10x";
  for (const k of keys) k.sessions = Object.values(sessions).filter((s) => (isAccount(k.protocol) ? s.account === k.name : s.spec.key === k.name)).length;
  for (const a of archive) a.owner = machines[a.machine]?.owner ?? ME;
  const repos: Record<string, RepoClone[]> = {
    laptop: [
      { repo: "example/sb-base", state: "ok", dir: "~/.switchboard2/home/host/data/profiles/example--sb-base", at: T - 40_000 },
      { repo: "example/sb-web", state: "ok", at: T - 40_000 },
      { repo: "example/sb-ops", state: "conflict", op: "merge", files: ["skills/deploy/SKILL.md"], at: T - 2 * HOUR },
      { repo: "example/sb-research", state: "error", op: "clone", error: "нет доступа у приложения GitHub", at: T - 3 * HOUR },
    ],
  };
  /** правила замены — запись службы rewrite, список целиком */
  let rules: ProxyRule[] = [
      { name: "Внутренние адреса", on: true, scopes: ["user", "tool_result"], kind: "literal", unit: "match", action: "replace", pattern: "internal.example.com", replacement: "example.com" },
      { name: "Имена клиентов", on: true, scopes: ["user", "assistant", "tool_result"], kind: "regex", unit: "match", action: "replace", pattern: "ООО «[^»]+»", replacement: "ООО «Клиент»" },
      { name: "Номера карт", on: false, scopes: ["user", "tool_result"], kind: "regex", unit: "line", action: "delete", pattern: "\\b\\d{4} \\d{4} \\d{4} \\d{4}\\b", models: ["glm-*"] },
  ];
  /** записи служб-хозяев: репозитории кусочков — у GitHub, цены — у расхода, оповещения — у наблюдения */
  let fleetRepos = ["example/sb-base", "example/sb-web", "example/sb-ops", "example/sb-research"];
  let prices: Prices = { "claude-fable": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }, "claude-sonnet": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }, glm: { input: 0.6, output: 2.2 } };
  let alerts: AlertPrefs = { min: 50 };
  let bot: { bot: string; on: boolean } = { bot: "switchboard_fleet_bot", on: true };
  const reports: Array<{ at: number; part: string; level: string; msg: string; who: string }> = [{ at: T - 26 * MIN, part: "host", level: "error", msg: "host-profiles: сведение example/sb-research не прошло: нет доступа", who: "@laptop" }];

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
        ...(s.spec.parent ? { parent: s.spec.parent } : {}), ...(s.spec.project ? { project: s.spec.project } : {}), ...(s.doing ? { doing: s.doing } : {}), ...(s.later ? { later: s.later } : {}), ...(s.ask ? { ask: { id: s.ask.id, kind: s.ask.kind, text: s.ask.text } } : {}),
      })),
      people: people.filter((p) => devicesOf(p.person).some((d) => d.online && !d.addr.startsWith("@"))).map((p) => ({ person: p.person, ...(p.name ? { name: p.name } : {}), devices: devicesOf(p.person).filter((d) => d.online && !d.addr.startsWith("@")).map((d) => d.addr) })),
    }),

    /* аккаунты и ключи */
    "keys.list": () => ({ keys, ...(routes.length ? { routes } : {}), pools }),
    // что дано проекту: все ресурсы либо пулы поимённо; ни того ни другого — запись снята
    "keys.route": (f) => { const i = routes.findIndex((r) => r.project === f.project); if (i >= 0) routes.splice(i, 1); if (f.all) routes.push({ project: f.project, all: true }); else if (f.pools?.length) routes.push({ project: f.project, pools: f.pools }); return {}; },
    // пул одной записью; удалённый пул снимается у проектов: проект, у которого пулов не осталось, остаётся без записи
    "keys.pool": (f) => {
      const i = pools.findIndex((x) => x.name === f.name);
      if (f.drop) {
        if (i >= 0) pools.splice(i, 1);
        for (const r of [...routes]) if (r.pools) { r.pools = r.pools.filter((n) => n !== f.name); if (!r.pools.length) routes.splice(routes.indexOf(r), 1); }
      } else if (i >= 0) pools[i]!.accounts = f.accounts ?? [];
      else pools.push({ name: f.name, accounts: f.accounts ?? [] });
      return {};
    },
    // каталог служба не хранит: спрашивает провайдера на каждый запрос
    "keys.models": (f) => {
      // каталог вида — по входу любого его аккаунта
      if (isAccount(f.name) && !keys.some((k) => k.protocol === f.name)) throw new Refusal("no_account", `аккаунтов ${f.name === CLAUDE ? "Claude" : "Antigravity"} у флота нет`);
      // каталог Meta не отвечает: отказ чтения без своего блока на экране виден строкой в полосе наверху
      if (f.name === "meta-down") throw new Refusal("provider_error", "каталог моделей Meta не ответил: 502");
      return c.need(catalogs[f.name], `ключа ${f.name} нет`);
    },
    "keys.set": (f) => {
      const k = keys.find((x) => x.name === f.name);
      if (!k && !f.value) throw new Refusal("not_found", `ключа ${f.name} нет: первому сохранению нужно значение`);
      // имя новой записи аккаунта — «вид/почта»: почта бывает общей у двух провайдеров
      if (!k && isAccount(f.protocol) && !isResourceName(f.name, f.protocol)) throw new Refusal("bad_input", `${f.name}: имя аккаунта вида ${f.protocol} — «${f.protocol}/почта»`);
      if (isAccount(f.protocol)) {
        // аккаунт любого вида: вход виден каждой машине; новое значение — аккаунт снова годен. Каналы — по виду аккаунта
        const kind: AccountKind = f.protocol, chans = KIND_CHANNELS[kind];
        const short = resourceLabel(String(f.name));
        const was = k?.channels ?? {};
        // «все сюда»: час нажатия ставит служба
        const merged = (ch: Channel) => ({ mode: f.channels?.[ch]?.mode ?? was[ch]?.mode ?? ("auto" as const), ...(f.channels?.[ch]?.pull ? { pull: now() } : was[ch]?.pull ? { pull: was[ch]!.pull } : {}) });
        const channels = Object.fromEntries(chans.map((ch) => [ch, merged(ch)]));
        // срок токена — у аккаунта Claude: год от записи значения
        const next = { name: f.name, protocol: kind, at: k?.at ?? now(), tail: f.value ? "…" + String(f.value).slice(-4) : k!.tail, channels, ...(kind === CLAUDE ? { expires: f.value ? now() + 365 * DAY : k!.expires } : {}) };
        if (k) Object.assign(k, next);
        else keys.push(next);
        // метка «беречь Fable» и тариф — свойства записи аккаунта
        const rec = keys.find((x) => x.name === f.name)!;
        if (f.keep !== undefined) { if (f.keep) rec.keep = true; else delete rec.keep; }
        if (f.tier !== undefined) { if (f.tier) rec.tier = f.tier; else delete rec.tier; }
        const live = Object.values(sessions).filter((s) => s.spec.key === kind && s.account && s.state !== "stopped" && s.state !== "failed");
        const chOf = (s: (typeof live)[number]) => channelOf(s.spec.model, kind);
        const open = (name: string, s: (typeof live)[number]) => { const x = keys.find((y) => y.name === name), r = routes.find((y) => y.project === s.spec.project); return x?.protocol === kind && (x.channels?.[chOf(s)]?.mode ?? "auto") !== "off" && !!r && (!!r.all || pools.some((p) => r.pools?.includes(p.name) && p.accounts.includes(name))); };
        const word = CHANNEL_WORD;
        for (const ch of chans) {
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
          if (to) moves.push({ at: now() + 1, machine: m, part: "host", level: "info", msg: "account.moved", session: s.callsign, account: to, kind: "moved", text: `${s.callsign.split("@")[0]}: ${short} → ${resourceLabel(to)} · аккаунт закрыт` } as LogRow);
        }
        for (const [m, list] of Object.entries(accounts)) {
          if (!machines[m]?.online) continue;
          const a = list.find((x) => x.name === f.name);
          if (a && f.value) Object.assign(a, { ok: true, why: undefined });
          else if (!a) list.push({ name: f.name, kind, ok: true, limits: [] });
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
      return { lines: fit.slice(0, f.limit ?? 50), cut: fit.length > (f.limit ?? 50) };
    },
        "keys.remove": (f) => {
      const on = Object.values(sessions).filter((s) => (s.spec.key === f.name || s.account === f.name) && s.state !== "stopped" && s.state !== "failed").map((s) => s.callsign);
      if (f.probe) return { sessions: on };
      keys.splice(keys.findIndex((k) => k.name === f.name), 1);
      // удалённый ресурс уходит из пулов
      for (const p of pools) p.accounts = p.accounts.filter((n) => n !== f.name);
      // аккаунт удалён: его сессии переходят на другой аккаунт машины того же вида
      for (const s of Object.values(sessions)) if (s.account === f.name) c.setRow(s.callsign, { account: accounts[machineOf(s.callsign) ?? ""]?.find((a) => a.ok && a.name !== f.name && (a.kind ?? CLAUDE) === s.spec.key)?.name });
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
      // точку кладёт сессия со своим номером: запись архива — её
      const a = archive.find((x) => x.serial === sessions[cs]?.serial);
      // место точки в разговоре флота — его последняя запись на момент точки
      const place = { talk: c.talkOf(cs), seq: c.talk(cs).length };
      if (a) (a.points++, (a.last = now()), c.places.get(a.sid)?.push(place));
      if (f.stop || f.move) c.setRow(cs, { state: "stopped", doing: undefined });
      return { point: "p" + (a?.points ?? 1), ...place };
    },
    /** Реестр точек. С sid или talk — точки одной сессии архива и её строка, с serial — все записи сессии с этим номером; точки — новые первыми. Без них — сессии архива, новые первыми. Разговор сессии — тот, что она вела на последней точке. */
    "points.list": (f) => {
      const seen = (a: ArchSession) => ({ ...a, live: c.liveOf(a), ...(c.places.get(a.sid)?.at(-1) ? { talk: c.places.get(a.sid)!.at(-1)!.talk } : {}) });
      const fresh = [...archive].sort((a, b) => b.last - a.last);
      /** точки записи, новые первыми: последняя — без срока */
      const line = (a: ArchSession) => c.archPoints(a).map((p, i, all) => ({ ...p, ...(i < all.length - 1 ? { until: p.at + 30 * DAY } : {}) })).reverse();
      if (f.serial) {
        const own = fresh.filter((a) => a.serial === f.serial);
        return { sessions: own.map(seen), points: own.flatMap(line).sort((a, b) => b.at - a.at), cut: false };
      }
      if (f.sid || f.talk) {
        const s = f.sid ? c.need(archive.find((a) => a.sid === f.sid), `сессии ${f.sid} в архиве нет`) : fresh.find((a) => c.places.get(a.sid)?.some((p) => p.talk === f.talk));
        // у разговора сессии без архива точек нет: по talk это пустой ответ
        if (!s) return { sessions: [], points: [], cut: false };
        return { sessions: [seen(s)], points: line(s), cut: false };
      }
      const limit = Math.min(f.limit ?? 50, 200);
      const found = fresh.filter((a) => (!f.machine || a.machine === f.machine) && (!f.since || a.last >= f.since) && (!f.before || a.last < f.before));
      return { sessions: found.slice(0, limit).map(seen), cut: found.length > limit };
    },
    "points.delete": (f) => {
      if (f.serial) {
        for (let i = archive.length; i--; ) if (archive[i]!.serial === f.serial) archive.splice(i, 1);
        return {};
      }
      const i = archive.findIndex((a) => a.sid === f.sid);
      if (i < 0) throw new Refusal("not_found", "такой сессии в архиве нет");
      if (f.expect && f.expect !== `p${archive[i]!.points}`) throw new Refusal("changed", "в архиве уже есть более новая точка");
      archive.splice(i, 1);
      return {};
    },

    /* журналы */
    "machine.journal": (f) => {
      const name = f.session ? String(f.session).split("@")[0] : "";
      const all = c.journal(c.mach(f)).filter((l) => (!f.level || l.level === f.level) && (!f.part || l.part === f.part) && (!f.of || l.trace === f.of) && (!f.kind || lineKind(l) === f.kind) && (!f.since || l.t >= f.since) && (!name || l.msg.includes("сессия " + name)));
      const rest = f.before ? all.filter((l) => l.t < f.before) : all;
      return { lines: rest.slice(0, f.limit ?? 40), cut: rest.length > (f.limit ?? 40) };
    },
    "ledger.read": (f) => {
      const all = ledger.filter((e) => (!f.what || e.what.startsWith(f.what)) && (!f.machine || e.machine === f.machine));
      if (f.after) return { events: all.filter((e) => e.at > f.after).reverse(), cut: false };
      const rest = f.before ? all.filter((e) => e.at < f.before) : all;
      return { events: rest.slice(0, f.limit ?? 50), cut: rest.length > (f.limit ?? 50) };
    },

    /* правила прокси */
    "repos.get": () => ({ repos: fleetRepos }),
    "repos.set": (f) => ((fleetRepos = f.repos as string[]), {}),
    "prices.get": () => ({ prices }),
    "prices.set": (f) => ((prices = f.prices as Prices), {}),
    "alerts.get": () => ({ set: alerts, defaults: { min: 50, offline: 10 } }),
    "alerts.set": ({ type: _t, id: _i, ...set }) => ((alerts = set as AlertPrefs), {}),
    "rewrite.get": () => ({ rules }),
    "rewrite.set": (f) => ((rules = f.rules as ProxyRule[]), {}),
    "rules.test": (f) => applyRules(String(f.text), (f.rules as ProxyRule[] | undefined) ?? rules, f.scope ?? "user", f.model ?? ""),

    /* связь с людьми */
    "reach.key": () => ({ key: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" }),
    "reach.subscribe": (f) => {
      if (!/^https:\/\//.test(f.endpoint) || String(f.p256dh).length < 20 || String(f.auth).length < 8) throw new Refusal("bad_input", "подписка браузера не разобрана");
      // как у службы: новая подписка заменяет запись своего пропуска
      for (let i = devices.length - 1; i >= 0; i--) if (devices[i]!.kind === "webpush" && devices[i]!.kid === "k1a2b3") devices.splice(i, 1);
      devices.push({ id: "d" + newId().slice(0, 4), kind: "webpush", person: ME, label: f.label ?? "Этот браузер", at: now(), kid: "k1a2b3", endpoint: f.endpoint });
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
