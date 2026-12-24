// Объект флота: люди, проекты, пропуска, правило «достаёт» и картина флота. Один на флот; записи — в своём SQLite.
import { DurableObject } from "cloudflare:workers";
import {
  branchOf, bySerial, changedWhat,
  contract, fail, type fleetList, formatPass, found, type Frame, hello, type InputOf, type invite, kindOf, type MachineKind, machineOf, type MachineRow, ok, type OutputOf, overOf, parseFrame, parsePass, type PassRow, personOf, type PersonRow,
  type Project, PROTO, Refusal, type Reply, type SessionBrief, type SessionRow, sha256hex, treeOf, takesMessages, type Who,
} from "@sb/protocol";
import { type Card, cardOf, closeBack, type Drop, type Env, health, helloLimit, log, randomText, type RowsChange, s256, send, shut } from "./env.ts";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

type PassRec = { kid: string; addr: string; person: string; hash: string; wait: number; at: number; seen: number | null };
type MachineRec = { name: string; owner: string; online: number; since: number; build: number | null; sdk: string | null; os: string | null; keeper: number | null; kind: MachineKind | null; away: number };
/** Строки машин с их видом: вид лежит своей таблицей — строка есть только у машины с видом. Своей же — отметка «свой адрес выхода» (away). */
const MACHINES = "SELECT m.*, k.kind AS kind, a.name IS NOT NULL AS away FROM machines m LEFT JOIN kinds k ON k.name = m.name LEFT JOIN away a ON a.name = m.name";

const machineRow = (m: MachineRec): MachineRow => ({
  name: m.name, owner: m.owner, online: !!m.online, since: m.since,
  ...(m.build != null ? { build: m.build } : {}), ...(m.sdk ? { sdk: m.sdk } : {}), ...(m.os ? { os: m.os } : {}), ...(m.keeper != null ? { keeper: !!m.keeper } : {}),
  ...(m.kind ? { kind: m.kind } : {}), ...(m.away ? { foreign: true as const } : {}),
});

/** Короткая строка сессии для fleet.list: позывной, состояние, заголовок, папка, провайдер и модель, под кем стоит, проект, чем занята, её фраза «сейчас», есть ли сводка, кто из людей с ней, что ждёт нового процесса, ждущий вопрос. */
function brief(s: SessionRow, under?: string): SessionBrief {
  const { cwd, key, model, project, human, persist } = s.spec ?? ({} as SessionRow["spec"]);
  const title = s.title ?? s.spec?.title;
  return {
    callsign: s.callsign, state: s.state, ...(title ? { title } : {}), cwd, ...(key ? { key } : {}), ...(model ? { model } : {}), ...(under ? { under } : {}), ...(project ? { project } : {}),
    ...(s.doing ? { doing: s.doing } : {}), ...(s.now ? { now: s.now } : {}), ...(persist === undefined ? {} : { sheet: true as const }), ...(human ? { human } : {}), ...(s.later ? { later: s.later } : {}), ...(s.next ? { next: s.next } : {}), ...(s.ask ? { ask: { id: s.ask.id, kind: s.ask.kind, text: s.ask.text } } : {}),
  };
}

/** Запросы, которые пишут людей, проекты и пропуска: после записи страницы узнают, что записи флота изменились. */
const WRITES = new Set(["people.set", "people.remove", "project.set", "project.remove", "invite", "redeem", "consent", "revoke"]);

export class FleetObject extends DurableObject<Env> {
  /** кто до каких машин достаёт; сбрасывается при любой смене людей, проектов и машин */
  private reachCache = new Map<string, Set<string>>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS people(person TEXT PRIMARY KEY, name TEXT, admin INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS repos(project TEXT PRIMARY KEY, repo TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS roots(project TEXT PRIMARY KEY, serial TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS members(project TEXT NOT NULL, person TEXT NOT NULL, PRIMARY KEY(project, person));
      CREATE TABLE IF NOT EXISTS passes(kid TEXT PRIMARY KEY, addr TEXT NOT NULL, person TEXT NOT NULL, hash TEXT NOT NULL, wait INTEGER NOT NULL, at INTEGER NOT NULL, seen INTEGER);
      CREATE TABLE IF NOT EXISTS machines(name TEXT PRIMARY KEY, owner TEXT NOT NULL, online INTEGER NOT NULL, since INTEGER NOT NULL, build INTEGER, sdk TEXT, os TEXT, keeper INTEGER);
      CREATE TABLE IF NOT EXISTS kinds(name TEXT PRIMARY KEY, kind TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS away(name TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS gone(name TEXT PRIMARY KEY, owner TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(callsign TEXT PRIMARY KEY, machine TEXT NOT NULL, row TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS sessions_machine ON sessions(machine);
      CREATE TABLE IF NOT EXISTS invites(kid TEXT PRIMARY KEY, by TEXT, challenge TEXT, client TEXT, back TEXT);
    `);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private q<T>(sql: string, ...params: unknown[]): T[] {
    return this.ctx.storage.sql.exec(sql, ...(params as SqlStorageValue[])).toArray() as T[];
  }

  /* ===== Кто пришёл и до чего достаёт ===== */

  private isAdmin(person: string): boolean {
    return !!this.q<{ admin: number }>("SELECT admin FROM people WHERE person = ?", person)[0]?.admin;
  }

  /** Правило «достаёт»: свои машины и машины тех, с кем общий проект; у админа — все. Считается только здесь. Убранная из флота машина (gone)
   *  остаётся в нём со своим владельцем: в списках её нет и кадров ей нет, а переписку, журнал и точки архива её сессий читают те же люди. */
  private reach(person: string): Set<string> {
    let set = this.reachCache.get(person);
    if (set) return set;
    const rows = this.isAdmin(person)
      ? this.q<{ name: string }>("SELECT name FROM machines UNION SELECT name FROM gone")
      : this.q<{ name: string }>(
          `SELECT name FROM (SELECT name, owner FROM machines UNION SELECT name, owner FROM gone) WHERE owner = ?1 OR owner IN
             (SELECT m2.person FROM members m1 JOIN members m2 ON m1.project = m2.project WHERE m1.person = ?1)`,
          person,
        );
    set = new Set(rows.map((r) => r.name));
    this.reachCache.set(person, set);
    return set;
  }

  reaches(person: string, machine: string): boolean {
    return this.reach(person).has(machine);
  }

  private machine(name: string): MachineRec | undefined {
    return this.q<MachineRec>(MACHINES + " WHERE m.name = ?", name)[0];
  }

  /** Право человека на запрос к машине — по правилу «достаёт», договору запроса и записи машины. Считается только здесь: спрашивают вход служб
   *  и путь кадра между машинами. Годится — null; нет — слово отказа и причина:
   *  scripts_only — запрос сессии или Host, а машина — для скриптов: на ней один Keeper;
   *  forbidden — до машины он не достаёт, либо пометка ownerOnly: запрос только владельцу машины или админу флота. */
  gate(person: string, name: string, machine: string): { word: "scripts_only" | "forbidden"; why: string } | null {
    const def = contract.request(name);
    const m = this.machine(machine);
    if (!this.reaches(person, machine)) return { word: "forbidden", why: `до машины ${machine} вы не достаёте` };
    if ((def?.target === "session" || def?.target === "machine") && m?.kind === "scripts") return { word: "scripts_only", why: `машина ${machine} — для скриптов: сессий не держит` };
    if (def?.ownerOnly && m?.owner !== person && !this.isAdmin(person)) return { word: "forbidden", why: `${name} — только владельцу машины ${machine} или админу флота` };
    return null;
  }

  async who(key: string, as?: string): Promise<Who | { error: "bad_key" | "forbidden"; why?: string }> {
    const p = parsePass(key);
    if (!p) return { error: "bad_key", why: "пропуск не того вида" };
    const rec = this.q<PassRec>("SELECT * FROM passes WHERE kid = ?", p.kid)[0];
    if (!rec || rec.wait || rec.hash !== (await sha256hex(p.secret))) return { error: "bad_key", why: "пропуск не принят" };
    const now = Date.now();
    if (!rec.seen || now - rec.seen > HOUR) this.q("UPDATE passes SET seen = ? WHERE kid = ?", now, rec.kid);
    let addr = rec.addr, project: string | undefined;
    if (as !== undefined) {
      // машина говорит за свои сессии — и только за свои
      if (kindOf(rec.addr) !== "machine" || kindOf(as) !== "session" || machineOf(as) !== machineOf(rec.addr)) return { error: "forbidden", why: "позывной не этой машины" };
      addr = as;
      project = this.sessionOf(as)?.spec?.project;
    }
    const machines = [...this.reach(rec.person)];
    // вид машин — тем же ответом: вход служб спрашивает право запроса (gate) только там, где оно может отказать
    const scripts = this.q<{ name: string }>("SELECT name FROM kinds WHERE kind = 'scripts'").map((r) => r.name).filter((n) => machines.includes(n));
    return { kid: rec.kid, addr, person: rec.person, admin: this.isAdmin(rec.person), ...(project ? { project } : {}), machines, ...(scripts.length ? { scripts } : {}), ...(kindOf(rec.addr) === "machine" && this.machine(machineOf(rec.addr)!)?.away ? { foreign: true as const } : {}) };
  }

  /* ===== Запросы объекту флота ===== */

  async call(fleet: string, who: Who | null, frame: Frame): Promise<{ reply: Reply; drop?: Drop }> {
    const id = frame.id ?? "";
    const def = contract.request(frame.type);
    if (!def || def.target !== "fleet") return { reply: fail(id, "unknown_request", frame.type + " — не запрос объекту флота") };
    const parsed = def.input.safeParse(frame);
    if (!parsed.success) return { reply: fail(id, "bad_input", parsed.error.issues.map((i) => i.path.join(".") + ": " + i.message).join("; ")) };
    try {
      if (!def.open && !who) throw new Refusal("bad_key", "нужен пропуск");
      if (def.admin && !who!.admin) throw new Refusal("forbidden", "только админ флота");
      const out = await this.handle(fleet, who, frame.type, parsed.data as any);
      if (WRITES.has(frame.type)) this.changed();
      return { reply: ok(id, out.result ?? {}), ...(out.drop ? { drop: out.drop } : {}) };
    } catch (e) {
      if (e instanceof Refusal) return { reply: fail(id, e.word, e.why) };
      log.error("запрос объекту флота упал", { type: frame.type, trace: frame.trace, fleet, why: e instanceof Error ? e.message : String(e) });
      return { reply: fail(id, "module_failed", e instanceof Error ? e.message : String(e)) };
    }
  }

  private async handle(fleet: string, who: Who | null, type: string, i: any): Promise<{ result?: unknown; drop?: Drop }> {
    switch (type) {
      case "redeem":
        return await this.redeem(i.invite, i.verifier !== undefined || i.client !== undefined || i.back !== undefined ? { verifier: i.verifier ?? "", client: i.client ?? "", back: i.back ?? "" } : undefined);
      case "invite":
        return { result: await this.invite(fleet, who!, i) };
      case "consent":
        return { result: await this.consent(fleet, who!, i) };
      case "passes": {
        const rows = (who!.admin ? this.q<PassRec>("SELECT * FROM passes ORDER BY at DESC") : this.q<PassRec>("SELECT * FROM passes WHERE person = ? ORDER BY at DESC", who!.person))
          .filter((r) => (!i.kind || kindOf(r.addr) === i.kind) && (!i.kids || i.kids.includes(r.kid)));
        return { result: { passes: this.passRows(rows) } };
      }
      case "fleet.list":
        return { result: this.fleetList(who!, i) };
      case "revoke":
        return this.revoke(who!, i.kid);
      case "whoami":
        return { result: { addr: who!.addr, person: who!.person, admin: who!.admin, machines: who!.machines } };
      case "people.list":
        return { result: this.peopleList(who!) };
      case "people.set":
        return this.peopleSet(i);
      case "people.remove":
        return this.peopleRemove(i.person);
      case "project.set":
        return this.projectSet(i);
      case "project.remove": {
        const members = this.q<{ person: string }>("SELECT person FROM members WHERE project = ?", i.project).map((r) => r.person);
        this.q("DELETE FROM members WHERE project = ?", i.project);
        this.q("DELETE FROM projects WHERE id = ?", i.project);
        this.q("DELETE FROM repos WHERE project = ?", i.project);
        this.q("DELETE FROM roots WHERE project = ?", i.project);
        return { drop: this.access(members) };
      }
    }
    throw new Refusal("unknown_request", type);
  }

  /** Строки пропусков для ответа: кто пригласил и открыто ли сейчас соединение. */
  private passRows(rows: PassRec[]): PassRow[] {
    const by = new Map(this.q<{ kid: string; by: string | null }>("SELECT kid, by FROM invites").map((r) => [r.kid, r.by]));
    const pages = new Set(this.pages().map(([, c]) => c.kid));
    const up = new Set(this.q<{ name: string }>("SELECT name FROM machines WHERE online = 1").map((m) => m.name));
    return rows.map((r) => ({
      kid: r.kid, addr: r.addr, person: r.person, wait: !!r.wait, at: r.at, ...(r.seen ? { seen: r.seen } : {}), ...(by.get(r.kid) ? { by: by.get(r.kid)! } : {}),
      online: kindOf(r.addr) === "machine" ? up.has(machineOf(r.addr)!) : pages.has(r.kid),
    }));
  }

  /** Картина одним ответом: машины и сессии, до которых достаёт спросивший, и люди на связи. */
  private fleetList(who: Who, { machine, project, state, q, under, fold, full }: InputOf<typeof fleetList>): OutputOf<typeof fleetList> {
    const reach = this.reach(who.person);
    if (machine && !reach.has(machine)) throw new Refusal("forbidden", "до машины " + machine + " вы не достаёте");
    const seen = (m: string) => (machine ? m === machine : reach.has(m));
    const machines = this.machines().filter((m) => seen(m.name));
    // дерево — по всем строкам, до которых спросивший достаёт: отбор места не меняет, правило одно со страницей
    const all = this.rowsOn((m) => reach.has(m)).filter((s) => !project || s.spec?.project === project), over = overOf(all), top = under ? branchOf(all, under) : undefined;
    if (under && !top) throw new Refusal("not_found", `${under}: такой сессии ${project ? `в проекте ${project}` : "во флоте"} нет`);
    const branches = top ? top.kids : treeOf(all), fits = (s: SessionRow) => seen(machineOf(s.callsign)!) && (!state || s.state === state) && (!q || found(s, q));
    // свёрнутый список найденного не прячет: верхняя остаётся, когда отбору подошла она или кто-то под ней, и счёт — подошедших
    const below = new Map(branches.map((b) => [b.s, b.all.filter(fits)]));
    const rows = fold ? branches.map((b) => b.s).filter((s) => fits(s) || below.get(s)!.length) : branches.flatMap((b) => [b.s, ...b.all]).filter(fits);
    const count = (list: SessionRow[]) => ({ sessions: list.length, busy: list.filter((s) => s.state === "busy").length, waiting: list.filter((s) => s.state === "waiting").length });
    // картину читает модель: по умолчанию — короткая строка, чтобы найти сессию и написать ей; документ, вопрос целиком и начало ответа — по full
    // корневую переносят — строк с её номером две, а она одна: живая
    const roots = new Set([...this.roots().values()].map((serial) => bySerial(all, serial)));
    const sessions = rows.map((s) => ({ ...(full ? s : { ...brief(s, over(s)?.callsign), ...(roots.has(s) ? { root: true as const } : {}) }), ...(fold && below.get(s)!.length ? { below: count(below.get(s)!) } : {}) }));
    // искали сессии — машины только их, а люди не о том: у поиска они были третью ответа, который читает модель
    if (project || state || q || under) {
      const on = new Set(rows.map((s) => machineOf(s.callsign)));
      return { machines: machines.filter((m) => on.has(m.name)), sessions, people: [] };
    }
    // люди на связи: сам спросивший, владельцы видимых машин и те, с кем общий проект; у админа — все
    const near = new Set<string>([
      who.person, ...machines.map((m) => m.owner),
      ...this.q<{ person: string }>("SELECT m2.person AS person FROM members m1 JOIN members m2 ON m1.project = m2.project WHERE m1.person = ?", who.person).map((r) => r.person),
    ]);
    const names = new Map(this.q<{ person: string; name: string | null }>("SELECT person, name FROM people").map((p) => [p.person, p.name]));
    const live = new Map<string, Set<string>>();
    for (const [, c] of this.pages()) {
      if (!who.admin && !near.has(c.person)) continue;
      (live.get(c.person) ?? live.set(c.person, new Set()).get(c.person)!).add(c.addr);
    }
    const people = [...live].map(([person, devices]) => ({ person, ...(names.get(person) ? { name: names.get(person)! } : {}), devices: [...devices].sort() })).sort((a, b) => a.person.localeCompare(b.person));
    return { machines, sessions, people };
  }

  /** Строка одной сессии. */
  private sessionOf(callsign: string): SessionRow | undefined {
    return this.q<{ row: string }>("SELECT row FROM sessions WHERE callsign = ?", callsign).map((r) => JSON.parse(r.row) as SessionRow)[0];
  }
  /** Строки сессий машин, которые отобрал seen. */
  private rowsOn(seen: (machine: string) => boolean): SessionRow[] {
    return this.q<{ machine: string; row: string }>("SELECT machine, row FROM sessions").filter((s) => seen(s.machine)).map((s) => JSON.parse(s.row) as SessionRow);
  }

  /** again — пропуск у адреса уже есть и действует, пока новый не принят: его закроет приём (redeem). */
  private async issue(fleet: string, addr: string, person: string, by: string, { oauth, again }: { oauth?: { challenge: string; client: string; back: string }; again?: boolean } = {}): Promise<{ kid: string; invite: string }> {
    const now = Date.now();
    const taken = this.q<PassRec>("SELECT * FROM passes WHERE addr = ?", addr);
    if (!again && taken.some((r) => !r.wait)) throw new Refusal("name_taken", "у адреса " + addr + " уже есть пропуск");
    // непринятые приглашения на тот же адрес заменяются новым
    this.q("DELETE FROM invites WHERE kid IN (SELECT kid FROM passes WHERE addr = ? AND wait = 1)", addr);
    this.q("DELETE FROM passes WHERE addr = ? AND wait = 1", addr);
    const kid = randomText(10), secret = randomText(32);
    this.q("INSERT INTO passes(kid, addr, person, hash, wait, at) VALUES(?, ?, ?, ?, 1, ?)", kid, addr, person, await sha256hex(secret), now);
    this.q("INSERT OR REPLACE INTO invites(kid, by, challenge, client, back) VALUES(?, ?, ?, ?, ?)", kid, by, oauth?.challenge ?? null, oauth?.client ?? null, oauth?.back ?? null);
    return { kid, invite: formatPass({ fleet, kid, secret }) };
  }

  /** Согласие OAuth: приглашение нового устройства человека; принимается только с проверкой PKCE и адресов клиента. Описание клиента сверил вход платформы. */
  private async consent(fleet: string, who: Who, i: { client: string; back: string; challenge: string; label?: string }): Promise<{ code: string }> {
    if (kindOf(who.addr) !== "device") throw new Refusal("forbidden", "согласие даёт человек со своего устройства");
    const addr = (i.label ?? "claude").toLowerCase() + "-" + randomText(4) + who.person;
    const { invite } = await this.issue(fleet, addr, who.person, who.addr, { oauth: { challenge: i.challenge, client: i.client, back: i.back } });
    return { code: invite };
  }

  private async invite(fleet: string, who: Who, { addr, owner, fresh, kind: machineKind, again, foreign }: InputOf<typeof invite>): Promise<{ kid: string; invite: string }> {
    const kind = kindOf(addr);
    let person: string;
    if (kind === "device") {
      if (owner || machineKind || again) throw new Refusal("bad_input", "владелец, вид и новый компьютер под прежним именем бывают только у машины");
      person = personOf(addr)!;
    } else if (kind === "machine") person = owner ?? (again ? this.machine(machineOf(addr)!)?.owner : undefined) ?? who.person;
    else throw new Refusal("bad_input", "приглашают устройство вида pult~a@b.c или машину вида @laptop");
    const known = this.q("SELECT 1 FROM people WHERE person = ?", person).length > 0;
    if (fresh && known) throw new Refusal("exists", person + " уже во флоте");
    // своё — любой; чужое и нового человека — админ
    if (person !== who.person && !who.admin) throw new Refusal("forbidden", "чужое приглашает админ флота");
    // под именем машины лежит прошлое её сессий: имя убранной машины другому человеку отдаёт только админ
    const past = kind === "machine" ? this.q<{ owner: string }>("SELECT owner FROM gone WHERE name = ?", machineOf(addr)!)[0] : undefined;
    if (past && past.owner !== person && !who.admin) throw new Refusal("name_taken", "имя " + addr + " носила машина другого человека: под ним переписка её сессий. Возьмите другое имя");
    if (!known) this.q("INSERT INTO people(person, admin, at) VALUES(?, 0, ?)", person, Date.now());
    const had = again ? this.machine(machineOf(addr)!) : null;
    if (had && had.owner !== who.person && !who.admin) throw new Refusal("not_owner", "новый компьютер под именем " + addr + " ставит её владелец или админ");
    const out = await this.issue(fleet, addr, person, who.addr, { again });
    // вид называет приглашение: запись вида ждёт машину под её именем; новое приглашение на то же имя её заменяет
    if (kind === "machine") {
      const name = machineOf(addr)!;
      // вид прежний, если его не назвали; строка машины стоит до приёма: без неё до нового имени никто не достаёт
      if (!again || machineKind) this.q("DELETE FROM kinds WHERE name = ?", name);
      if (machineKind) this.q("INSERT INTO kinds(name, kind) VALUES(?, ?)", name, machineKind);
      // адрес выхода — у компьютера, а не у имени: новый компьютер называет свой
      this.q("DELETE FROM away WHERE name = ?", name);
      if (foreign) this.q("INSERT INTO away(name) VALUES(?)", name);
      if (again) this.seat(name, person);
    }
    return out;
  }

  private async redeem(invite: string, oauth?: { verifier: string; client: string; back: string }): Promise<{ result: { key: string; addr: string }; drop?: Drop }> {
    const p = parsePass(invite);
    if (!p) throw new Refusal("bad_invite", "приглашение не того вида");
    const rec = this.q<PassRec>("SELECT * FROM passes WHERE kid = ?", p.kid)[0];
    if (!rec || !rec.wait || rec.hash !== (await sha256hex(p.secret))) throw new Refusal("bad_invite", "приглашения нет или оно уже принято");
    const now = Date.now();
    if (now - rec.at > DAY) throw new Refusal("bad_invite", "приглашение старше суток");
    // приглашение согласия OAuth принимается только своим клиентом с его проверочным словом (PKCE S256); обычное — только без них
    const o = this.q<{ challenge: string | null; client: string | null; back: string | null }>("SELECT challenge, client, back FROM invites WHERE kid = ?", rec.kid)[0];
    if (o?.challenge) {
      if (!oauth || o.client !== oauth.client || o.back !== oauth.back || o.challenge !== (await s256(oauth.verifier))) throw new Refusal("bad_invite", "код входа не принят: клиент, адрес возврата или проверочное слово не те");
      this.q("UPDATE invites SET challenge = NULL WHERE kid = ?", rec.kid);
    } else if (oauth) throw new Refusal("bad_invite", "это приглашение — не код входа");
    const secret = randomText(40);
    this.q("UPDATE passes SET hash = ?, wait = 0, at = ?, seen = ? WHERE kid = ?", await sha256hex(secret), now, now, rec.kid);
    const result = { key: formatPass({ fleet: p.fleet, kid: rec.kid, secret }), addr: rec.addr };
    if (kindOf(rec.addr) !== "machine") return { result };
    this.seat(machineOf(rec.addr)!, rec.person);
    // под одним именем — один компьютер: пропуск прежнего закрыт, вернётся он — пущен не будет
    const kids = this.q<{ kid: string }>("DELETE FROM passes WHERE addr = ? AND kid <> ? RETURNING kid", rec.addr, rec.kid).map((r) => r.kid);
    return { result, ...(kids.length ? { drop: { kids } } : {}) };
  }

  /** Строка машины во флоте: новая встаёт «без связи», у прежней меняется только владелец — её сессии остаются. */
  private seat(name: string, owner: string): void {
    this.q("INSERT INTO machines(name, owner, online, since) VALUES(?, ?, 0, ?) ON CONFLICT(name) DO UPDATE SET owner = excluded.owner", name, owner, Date.now());
    this.q("DELETE FROM gone WHERE name = ?", name);
    this.reachCache.clear();
    this.emit(name, { machines: [machineRow(this.machine(name)!)] });
  }

  private revoke(who: Who, kid: string): { drop: Drop } {
    const rec = this.q<PassRec>("SELECT * FROM passes WHERE kid = ?", kid)[0];
    if (!rec) throw new Refusal("not_found", "такого пропуска нет");
    if (rec.person !== who.person && !who.admin) throw new Refusal("forbidden", "чужой пропуск отзывает админ флота");
    this.q("DELETE FROM passes WHERE kid = ?", kid);
    this.q("DELETE FROM invites WHERE kid = ?", kid);
    if (kindOf(rec.addr) === "machine") {
      // у имени остался другой пропуск — отозвано приглашение нового компьютера, машина на месте; пропусков нет — машины нет
      if (!this.q("SELECT 1 FROM passes WHERE addr = ?", rec.addr).length) this.removeMachine(machineOf(rec.addr)!);
    }
    for (const [ws, c] of this.pages()) if (c.kid === kid) shut(ws, "revoked");
    return { drop: { kids: [kid] } };
  }

  private removeMachine(name: string): void {
    const viewers = this.viewers(name), were = this.rowsOn((m) => m === name);
    this.q("DELETE FROM sessions WHERE machine = ?", name);
    this.q("INSERT OR REPLACE INTO gone(name, owner) SELECT name, owner FROM machines WHERE name = ?", name);
    this.q("DELETE FROM machines WHERE name = ?", name);
    this.q("DELETE FROM kinds WHERE name = ?", name);
    this.q("DELETE FROM away WHERE name = ?", name);
    this.reachCache.clear();
    for (const ws of viewers) send(ws, { type: "roster.delta", gone: [name] });
    this.crown(were);
  }

  /* ===== Корневая сессия проекта ===== */

  /** Корневые проектов: проект → постоянный номер. Есть она, пока строка с этим номером стоит в этом проекте, в каком бы состоянии ни была:
   *  убрали её машину — корневой нет, и чистить нечего. Правило одно на список проектов, картину и назначение. */
  private roots(): Map<string, string> {
    return new Map(this.q<{ project: string; serial: string }>(
      `SELECT r.project, r.serial FROM roots r WHERE EXISTS
         (SELECT 1 FROM sessions s WHERE json_extract(s.row, '$.serial') = r.serial AND json_extract(s.row, '$.spec.project') = r.project)`,
    ).map((r) => [r.project, r.serial]));
  }

  private setRoot(project: string, serial: string): void {
    this.q("INSERT INTO roots(project, serial) VALUES(?, ?) ON CONFLICT(project) DO UPDATE SET serial = excluded.serial", project, serial);
  }

  /** Корневой у проекта нет, а сессия в нём одна — она и корневая. Папка сессией не считается, остановленная и упавшая ждёт запуска. Пока сессию
   *  переносят, строк с её номером две, а сессия одна. rows — строки, которые легли или ушли: по ним — чьи проекты смотреть. */
  private crown(rows: SessionRow[]): void {
    const has = this.roots();
    let set = false;
    for (const project of new Set(rows.map((s) => s.spec?.project))) {
      if (!project || has.has(project) || !this.q("SELECT 1 FROM projects WHERE id = ?", project).length) continue;
      const all = this.q<{ row: string }>("SELECT row FROM sessions WHERE json_extract(row, '$.spec.project') = ?", project).map((r) => JSON.parse(r.row) as SessionRow).filter((s) => !s.fresh);
      const one = bySerial(all, all[0]?.serial);
      if (!one || !takesMessages(one.state) || all.some((s) => s.serial !== one.serial)) continue;
      this.setRoot(project, one.serial!);
      set = true;
    }
    if (set) this.changed();
  }

  /** Назначаемая корневая: сессия этого проекта, которая работает. */
  private rootOf(project: string, callsign: string): string {
    const s = this.sessionOf(callsign);
    if (s?.spec?.project !== project) throw new Refusal("not_found", `${callsign}: такой сессии в проекте ${project} нет`);
    if (!s.serial) throw new Refusal("not_found", `${callsign}: постоянного номера у неё нет — на её машине старая сборка`);
    if (s.fresh) throw new Refusal("stopped", `${callsign} — папка, её ещё не запускали: корневая всегда живая`);
    if (!takesMessages(s.state)) throw new Refusal("stopped", `${callsign} ${s.state === "failed" ? "упала" : "остановлена"}: корневая всегда живая — сначала запустите её`);
    return s.serial;
  }

  /** Люди и проекты, какие пришедшему видны: админу — все, остальным — их проекты и участники этих проектов. */
  private peopleList(who: Who): { people: PersonRow[]; projects: Project[] } {
    const mine = this.q<MachineRec>(MACHINES).map((m) => m.name).filter((m) => this.reaches(who.person, m));
    const projects = this.projects().filter((p) => who.admin || p.members.includes(who.person)), near = new Set([who.person, ...projects.flatMap((p) => p.members)]);
    const passes = this.passRows(this.q<PassRec>("SELECT * FROM passes ORDER BY at"));
    const people = this.q<{ person: string; name: string | null; admin: number; at: number }>("SELECT * FROM people ORDER BY at").filter((p) => who.admin || near.has(p.person)).map((p) => ({
      person: p.person, ...(p.name ? { name: p.name } : {}), admin: !!p.admin, projects: projects.filter((x) => x.members.includes(p.person)).map((x) => x.id), at: p.at,
      machines: mine.filter((m) => this.reaches(p.person, m)),
      online: this.online(p.person),
      devices: passes.filter((d) => d.person === p.person).map((d) => ({ kid: d.kid, addr: d.addr, wait: d.wait, online: !!d.online, at: d.at, ...(d.seen ? { seen: d.seen } : {}) })),
    }));
    return { people, projects };
  }

  /** Проекты флота — службам и картине людей: имя, участники, папка проекта в git и корневая сессия; папка не названа, корневой нет — нет и поля. */
  projects(): Project[] {
    const roots = this.roots();
    const members = this.q<{ project: string; person: string }>("SELECT project, person FROM members");
    return this.q<{ id: string; name: string; repo: string | null }>("SELECT p.id, p.name, r.repo FROM projects p LEFT JOIN repos r ON r.project = p.id ORDER BY p.id")
      .map((p) => ({ id: p.id, name: p.name, members: members.filter((m) => m.project === p.id).map((m) => m.person), ...(p.repo ? { repo: p.repo } : {}), ...(roots.has(p.id) ? { root: roots.get(p.id)! } : {}) }));
  }

  /** Смена доступа: сбросить расчёт и переподключить затронутых — они получат новую картину. */
  private access(persons: string[]): Drop {
    this.reachCache.clear();
    const set = new Set(persons);
    for (const [ws, c] of this.pages()) if (set.has(c.person)) shut(ws, "access");
    return { persons: [...set] };
  }

  private membersOf(projects: string[]): string[] {
    if (!projects.length) return [];
    return this.q<{ person: string }>("SELECT DISTINCT person FROM members WHERE project IN (SELECT value FROM json_each(?))", JSON.stringify(projects)).map((r) => r.person);
  }

  private peopleSet(i: { person: string; name?: string; admin?: boolean; projects?: string[] }): { drop?: Drop } {
    // проверки — до первой записи: отказ ничего не оставляет
    for (const id of i.projects ?? []) if (!this.q("SELECT 1 FROM projects WHERE id = ?", id).length) throw new Refusal("not_found", "проекта " + id + " нет");
    const was = this.q<{ admin: number }>("SELECT admin FROM people WHERE person = ?", i.person)[0];
    if (!was) this.q("INSERT INTO people(person, admin, at) VALUES(?, 0, ?)", i.person, Date.now());
    if (i.name !== undefined) this.q("UPDATE people SET name = ? WHERE person = ?", i.name, i.person);
    let touched: string[] = [];
    if (i.admin !== undefined && !!was?.admin !== i.admin) {
      this.q("UPDATE people SET admin = ? WHERE person = ?", i.admin ? 1 : 0, i.person);
      touched.push(i.person);
    }
    if (i.projects) {
      const old = this.q<{ project: string }>("SELECT project FROM members WHERE person = ?", i.person).map((r) => r.project);
      const changed = [...old.filter((p) => !i.projects!.includes(p)), ...i.projects.filter((p) => !old.includes(p))];
      if (changed.length) {
        touched = [...touched, i.person, ...this.membersOf(changed)];
        this.q("DELETE FROM members WHERE person = ?", i.person);
        for (const id of i.projects) this.q("INSERT INTO members(project, person) VALUES(?, ?)", id, i.person);
      }
    }
    return touched.length ? { drop: this.access(touched) } : {};
  }

  private peopleRemove(person: string): { drop: Drop } {
    if (!this.q("SELECT 1 FROM people WHERE person = ?", person).length) throw new Refusal("not_found", "такого человека нет");
    const kids = this.q<{ kid: string }>("SELECT kid FROM passes WHERE person = ?", person).map((r) => r.kid);
    const near = this.membersOf(this.q<{ project: string }>("SELECT project FROM members WHERE person = ?", person).map((r) => r.project));
    for (const m of this.q<{ name: string }>("SELECT name FROM machines WHERE owner = ?", person)) this.removeMachine(m.name);
    this.q("DELETE FROM invites WHERE kid IN (SELECT kid FROM passes WHERE person = ?)", person);
    this.q("DELETE FROM passes WHERE person = ?", person);
    this.q("DELETE FROM members WHERE person = ?", person);
    this.q("DELETE FROM people WHERE person = ?", person);
    for (const [ws, c] of this.pages()) if (c.person === person) shut(ws, "revoked");
    const drop = this.access(near.filter((p) => p !== person));
    return { drop: { kids, persons: drop.persons } };
  }

  private projectSet(i: { project: string; name?: string; members?: string[]; repo?: string; root?: string }): { drop?: Drop } {
    // проверки — до первой записи: отказ не оставляет созданный или переименованный проект
    for (const p of i.members ?? []) if (!this.q("SELECT 1 FROM people WHERE person = ?", p).length) throw new Refusal("not_found", "человека " + p + " нет во флоте");
    const root = i.root && this.rootOf(i.project, i.root);
    if (i.name !== undefined) this.q("INSERT INTO projects(id, name) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name", i.project, i.name);
    else if (!this.q("SELECT 1 FROM projects WHERE id = ?", i.project).length) throw new Refusal("not_found", "проекта " + i.project + " нет: новому проекту нужно имя — name");
    if (i.repo) this.q("INSERT INTO repos(project, repo) VALUES(?, ?) ON CONFLICT(project) DO UPDATE SET repo = excluded.repo", i.project, i.repo);
    if (root) this.setRoot(i.project, root);
    if (!i.members) return {};
    const old = this.q<{ person: string }>("SELECT person FROM members WHERE project = ?", i.project).map((r) => r.person);
    const same = old.length === i.members.length && old.every((p) => i.members!.includes(p));
    if (same) return {};
    this.q("DELETE FROM members WHERE project = ?", i.project);
    for (const p of i.members) this.q("INSERT INTO members(project, person) VALUES(?, ?)", i.project, p);
    return { drop: this.access([...old, ...i.members]) };
  }

  /** Завести флот: первый человек — админ; ответ — приглашение его первого устройства. */
  async boot(fleet: string, person: string): Promise<{ invite: string; addr: string } | { error: string; why: string }> {
    if (kindOf(person) !== "person") return { error: "bad_input", why: "человек вида ~a@b.c" };
    if (this.q("SELECT 1 FROM people LIMIT 1").length) return { error: "exists", why: "флот уже заведён" };
    this.q("INSERT INTO people(person, admin, at) VALUES(?, 1, ?)", person, Date.now());
    const addr = "pult" + person;
    const { invite } = await this.issue(fleet, addr, person, person);
    return { invite, addr };
  }

  /* ===== Картина ===== */

  /** Открытые страницы с их карточками. */
  private pages(): Array<[WebSocket, Extract<Card, { kid: string }>]> {
    return this.ctx.getWebSockets().flatMap((ws) => {
      const c = cardOf(ws);
      return c.role === "page" ? [[ws, c]] : [];
    });
  }

  /** Страницы, которым видна машина. */
  private viewers(machine: string): WebSocket[] {
    return this.pages().flatMap(([ws, c]) => (this.reaches(c.person, machine) ? [ws] : []));
  }

  private emit(machine: string, delta: { machines?: MachineRow[]; sessions?: Array<{ callsign: string; row: SessionRow | null }> }): void {
    for (const ws of this.viewers(machine)) send(ws, { type: "roster.delta", ...delta });
  }

  /** Кадр страницам флота как есть; ответ — скольким отдан. Подписок нет: слушатели — живые соединения страниц. */
  tell(frame: Frame, except?: WebSocket): number {
    const to = this.pages().filter(([ws]) => ws !== except);
    for (const [ws] of to) send(ws, frame);
    return to.length;
  }

  /** «Изменилось» от самого объекта флота: его записи (люди, проекты, пропуска) или присутствие (страница вошла или ушла, машина сменила связь). */
  private changed(): void {
    this.tell({ type: "changed", from: ".fleet" });
  }
  /** Страница вошла или вышла: записи флота прежние. */
  private presence(ws: WebSocket): void {
    this.tell({ type: "changed", from: ".fleet", what: changedWhat("presence") }, ws);
  }

  /** Изменение от объекта машины. Снимок заменяет строки машины; изменение строки сливается; обрыв — «нет связи», строки остаются.
   *  У машины для скриптов Host не бывает: её «на связи» и систему ведёт связь Keeper, вести о Host в её строку не идут.
   *  Строку пишет сама машина, а проекту в ней верят корневая, сайты, сейф и память: чужой её владельцу проект в картину не ложится. */
  rows(machine: string, change: RowsChange): void {
    const m = this.machine(machine);
    if (!m) return; // машины во флоте нет: её пропуск отозван
    const scripts = m.kind === "scripts";
    if (scripts && change.kind !== "keeper") return;
    const now = Date.now();
    const mine = this.isAdmin(m.owner) ? undefined : new Set(this.q<{ project: string }>("SELECT project FROM members WHERE person = ?", m.owner).map((r) => r.project));
    const seated = (s: SessionRow): SessionRow => (!mine || !s.spec?.project || mine.has(s.spec.project) ? s : { ...s, spec: { ...s.spec, project: undefined } });
    if (change.kind === "snapshot") {
      const sessions = change.sessions.map(seated);
      const were = this.rowsOn((x) => x === machine), was = new Set(were.map((r) => r.callsign));
      this.q("DELETE FROM sessions WHERE machine = ?", machine);
      for (const s of sessions) {
        this.q("INSERT OR REPLACE INTO sessions(callsign, machine, row) VALUES(?, ?, ?)", s.callsign, machine, JSON.stringify(s));
        was.delete(s.callsign);
      }
      this.q("UPDATE machines SET online = 1, since = ?, build = ?, sdk = ?, os = ? WHERE name = ?", m.online ? m.since : now, change.build ?? null, change.sdk ?? null, change.os ?? null, machine);
      this.emit(machine, { machines: [machineRow(this.machine(machine)!)], sessions: [...sessions.map((s) => ({ callsign: s.callsign, row: s })), ...[...was].map((callsign) => ({ callsign, row: null }))] });
      if (!m.online) this.changed();
      this.crown([...were, ...sessions]);
      return;
    }
    if (change.kind === "delta") {
      if (machineOf(change.callsign) !== machine) return;
      const row = change.row && seated({ ...change.row, callsign: change.callsign });
      const was = this.sessionOf(change.callsign);
      if (row === null) this.q("DELETE FROM sessions WHERE callsign = ?", change.callsign);
      else this.q("INSERT OR REPLACE INTO sessions(callsign, machine, row) VALUES(?, ?, ?)", change.callsign, machine, JSON.stringify(row));
      this.emit(machine, { sessions: [{ callsign: change.callsign, row }] });
      // строка ложится на каждую смену состояния, а корневую решает только это
      const seat = (s?: SessionRow | null) => s && [s.serial, s.spec?.project, !!s.fresh, takesMessages(s.state)].join();
      if (seat(was) !== seat(row)) this.crown([was, row].filter((s) => !!s));
      return;
    }
    if (change.kind === "offline") {
      if (!m.online) return;
      this.q("UPDATE machines SET online = 0, since = ? WHERE name = ?", now, machine);
      this.changed();
    } else {
      if (!!m.keeper === change.on) return;
      if (scripts) {
        this.q("UPDATE machines SET keeper = ?1, online = ?1, since = ?2, os = ?3 WHERE name = ?4", change.on ? 1 : 0, now, change.os ?? m.os, machine);
        this.changed();
      } else this.q("UPDATE machines SET keeper = ? WHERE name = ?", change.on ? 1 : 0, machine);
    }
    this.emit(machine, { machines: [machineRow(this.machine(machine)!)] });
  }

  /** Живые из названных номеров пропусков: отозванных в ответе нет. */
  alive(kids: string[]): string[] {
    if (!kids.length) return [];
    return this.q<{ kid: string }>("SELECT kid FROM passes WHERE wait = 0 AND kid IN (SELECT value FROM json_each(?))", JSON.stringify(kids)).map((r) => r.kid);
  }

  online(person: string): boolean {
    return this.pages().some(([, c]) => c.person === person);
  }

  machines(): MachineRow[] {
    return this.q<MachineRec>(MACHINES + " ORDER BY m.name").map(machineRow);
  }

  /** Чья машина: имя → владелец. И убранные из флота: прошлое их сессий остаётся за владельцем. */
  owners(): Record<string, string> {
    return Object.fromEntries(this.q<{ name: string; owner: string }>("SELECT name, owner FROM machines UNION SELECT name, owner FROM gone").map((m) => [m.name, m.owner]));
  }

  /** Строки сессий флота — службам: «идёт сейчас» в архиве, сессии на ключе, сводка здоровья. */
  sessions(): SessionRow[] {
    return this.rowsOn(() => true);
  }

  /** Админы флота — получатели оповещений о сбоях. */
  admins(): string[] {
    return this.q<{ person: string }>("SELECT person FROM people WHERE admin = 1 ORDER BY at").map((r) => r.person);
  }

  /* ===== Соединения страниц ===== */

  override async fetch(request: Request): Promise<Response> {
    // без подъёма до WebSocket объект называет отпечаток своего кода: так выкладка видит, что он уже отвечает новым
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return health(this.env);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    // имя флота — из адреса входа: своего имени объект не знает, а отказ во входе пишется в журнал этого флота
    pair[1].serializeAttachment({ role: "new", fleet: new URL(request.url).pathname.split("/")[2] } satisfies Card);
    helloLimit(pair[1], this.env);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const c = cardOf(ws);
    if (c.role !== "new") return; // страница после входа только слушает
    const f = typeof data === "string" ? parseFrame(data) : null;
    const h = hello.payload.safeParse(f);
    if (!h.success || h.data.role !== "page") return shut(ws, "bad_frame");
    if (h.data.proto !== PROTO) return shut(ws, "proto");
    const who = await this.who(h.data.key);
    if ("error" in who) {
      log.warn("страница не вошла", { fleet: c.fleet, word: who.error, why: who.why });
      return shut(ws, who.error);
    }
    if (kindOf(who.addr) !== "device") return shut(ws, "forbidden");
    const fleet = parsePass(h.data.key)!.fleet;
    ws.serializeAttachment({ role: "page", kid: who.kid, addr: who.addr, person: who.person, fleet } satisfies Card);
    const reach = this.reach(who.person);
    const machines = this.machines().filter((m) => reach.has(m.name));
    const sessions = this.rowsOn((m) => reach.has(m));
    send(ws, { type: "roster", you: { addr: who.addr, person: who.person, admin: who.admin }, machines, sessions });
    this.presence(ws);
    log.info("страница вошла", { fleet, from: who.addr });
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    if (cardOf(ws).role === "page") this.presence(ws);
    closeBack(ws, code, reason);
  }
}
