// Мок «Сейфа»: проект «Арена» хранит четыре секрета и просит два. Значений в моке нет: положенное человеком служба мока не держит, помнит лишь «лежит».
// Человек положил — просившая сессия слышит новость и запускает команду с секретом; ключ, вставленный сообщением, уходит в сейф, а в разговоре стоит его имя.
import { Refusal, type SecretRow, type SessionRow, unkeyed } from "@sb/protocol";
import { done, type Ev, got, peer, reply, say, text, uid, use } from "./convo.ts";
import type { MockCtx } from "./screens.ts";
import { WORKSHOP_PROJECT as ARENA } from "./workshop.ts";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
type H = Record<string, (f: any) => unknown>;
type Step = () => Ev[];

export function secretsMock(c: MockCtx, o: { /** секреты и просьбы «Арены» с двумя её сессиями; без них сейф пуст */ seeds: boolean; add(callsign: string, state: SessionRow["state"], project: string, r: Record<string, unknown>): void; run(callsign: string, steps: Step[]): void }): { handlers: H; found(callsign: string, said: string, project?: string): string } {
  const { T, ME, MY_ADDR, now } = c, by = (n: string) => `${n}@server`;
  const HETZNER = { name: "hetzner", about: "Токен Hetzner: заказ и удаление машин", vars: { HCLOUD_TOKEN: "Токен" }, where: "https://console.hetzner.cloud/projects" };
  const rows: SecretRow[] = !o.seeds ? [] : [
    { project: ARENA, ...HETZNER, about: "Токен Hetzner: все машины", ask: { by: by("coder"), at: T - 4 * MIN, why: "поднять вторую машину под ночные прогоны", without: "гоняю на нынешней, ночь займёт вдвое дольше", same: { project: "infra", name: "hetzner" } } },
    { project: ARENA, name: "game-21", about: "Вход в игру: окно 21", vars: { GAME_LOGIN: "Логин", GAME_PASSWORD: "Пароль" }, put: { by: MY_ADDR, at: T - 30 * DAY }, ask: { by: by("build"), at: T - 26 * HOUR, why: "вернуть окно в прогоны", without: "окно стоит, играют остальные семь", bad: "игра ответила «неверный пароль»" }, used: [{ by: by("build"), at: T - 27 * HOUR, run: "node login.mjs" }] },
    { project: ARENA, name: "cloudflare", about: "Токен Cloudflare: сайт и DNS зоны example.com", vars: { CLOUDFLARE_API_TOKEN: "Токен" }, where: "https://dash.cloudflare.com/profile/api-tokens", put: { by: MY_ADDR, at: T - 12 * DAY }, until: T + 78 * DAY,
      used: [{ by: by("build"), at: T - 2 * HOUR, run: "wrangler deploy" }, { by: by("build"), at: T - 9 * HOUR, run: "wrangler deploy" }, { by: by("coder"), at: T - DAY, run: "curl" }] },
    { project: ARENA, name: "storage", about: "Хранилище записей боёв: чтение и запись", vars: { R2_ACCESS_KEY_ID: "Ключ", R2_SECRET_ACCESS_KEY: "Секрет" }, where: "https://dash.cloudflare.com/r2/api-tokens", put: { by: MY_ADDR, at: T - 81 * DAY }, until: T + 6 * DAY,
      used: [{ by: "@server", at: T - 20 * MIN, run: "rclone sync" }, { by: by("coder"), at: T - 3 * HOUR, run: "node replay.mjs" }] },
    { project: ARENA, name: "journal-db", about: "База журнала игры: только чтение", vars: { CH_PASSWORD: "Пароль" }, put: { by: by("build"), at: T - 20 * DAY }, used: [{ by: by("move-owner"), at: T - 40 * MIN, run: "node measure.mjs" }] },
    { project: ARENA, name: "mail", about: "Почта рассылки: отправка писем", vars: { SMTP_PASSWORD: "Пароль" }, same: { project: "infra", name: "mail" }, put: { by: MY_ADDR, at: T - 9 * DAY }, used: [{ by: by("build"), at: T - 5 * HOUR, run: "node digest.mjs" }] },
    { project: ARENA, name: "cloudflare-tunnel", about: "Токен Cloudflare: туннель до домашней машины", vars: { CLOUDFLARE_API_TOKEN: "Токен" }, where: "https://dash.cloudflare.com/profile/api-tokens", ask: { by: by("build"), at: T - 50 * MIN, why: "открыть домашнюю машину наружу под своим адресом", without: "оставлю её доступной только из сети", bad: "токен «Инфры» правит адреса, а туннель ему закрыт" } },
    { project: "infra", name: "cloudflare", about: "Токен Cloudflare: адреса зоны example.org", vars: { CF_TOKEN: "Токен" }, where: "https://dash.cloudflare.com/profile/api-tokens", put: { by: MY_ADDR, at: T - 33 * DAY }, used: [{ by: by("deploy"), at: T - 3 * DAY, run: "wrangler deploy" }] },
    { project: "infra", name: "mail", about: "Почта рассылки: отправка писем", vars: { SMTP_PASSWORD: "Пароль" }, put: { by: MY_ADDR, at: T - 40 * DAY }, used: [{ by: by("ingest"), at: T - 6 * HOUR, run: "node report.mjs" }] },
    { project: "infra", ...HETZNER, about: "Токен Hetzner: все машины", put: { by: MY_ADDR, at: T - 50 * DAY }, used: [{ by: by("lead"), at: T - 2 * DAY, run: "hcloud server" }] },
  ];
  const of = (project: string, name: string) => rows.find((r) => r.project === project && r.name === name);
  const drop = (r: SecretRow) => void rows.splice(rows.indexOf(r), 1);
  const membersOf = (id: string) => c.projects.find((p) => p.id === id)?.members ?? [];
  /** Чужой проект виден, когда каждый участник этого до него и так достаёт: участник или админ (в моке админ — человек у страницы). */
  const sees = (a: string, b: string) => a !== b && membersOf(a).every((m) => m === ME || membersOf(b).includes(m));
  /** Лежащее у других проектов: само, а не ссылкой. */
  const others = (project: string) => rows.filter((r) => r.put && !r.same && sees(project, r.project));
  /** Кому открыт — из самих ссылок; когда и кто дал — отметка ссылки. */
  const given = (r: SecretRow) => rows.filter((x) => x.same && x.put && x.same.project === r.project && x.same.name === r.name).map((x) => ({ project: x.project, name: x.name, ...(gave.get(x) ?? { by: MY_ADDR, at: T - 9 * DAY }) }));
  const gave = new Map<SecretRow, { by: string; at: number }>();
  const projectOf = (f: { project?: string; from?: string }) => f.project ?? c.sessions[f.from ?? ""]?.spec.project ?? ARENA;

  if (o.seeds) {
    o.add(by("coder"), "idle", ARENA, { title: "Кодер", last: T - 4 * MIN, cwd: "~/arena", result: "Настройка второй машины готова, жду токен. Пока гоняю на нынешней." });
    o.add(by("build"), "idle", ARENA, { title: "Сборка", last: T - 2 * HOUR, cwd: "~/arena", result: "Сайт выложен." });
    const call = (at: number, r: SecretRow, before: string): Ev[] => { const id = uid("t"), a = r.ask!; return [
      reply([text(before), use(id, "mcp__fleet__secret_ask", "other", { name: r.name, ...(a.same ? {} : { about: r.about, vars: r.vars }), why: a.why, without: a.without, ...(r.where && !a.same ? { where: r.where } : {}), ...(a.bad ? { bad: a.bad } : {}), ...(a.same ? { same: a.same } : {}) })], at),
      got(id, JSON.stringify({ ...r, ...(a.bad ? {} : { put: undefined }) }), at + 400)]; };
    /** Команда с секретом: вывод приходит уже без значения. */
    const ran = (at: number, name: string, cmd: string, out: string): Ev[] => { const id = uid("t"); return [reply([use(id, "Bash", "command", { command: `sb secret run ${name} -- ${cmd}` })], at), got(id, out, at + 9_000)]; };
    c.emit(by("coder"), [say("Ночные прогоны не успевают к утру. Подними вторую машину.", T - 9 * MIN), ...((id) => [reply([use(id, "mcp__fleet__secret_list", "other", {})], T - 7 * MIN), got(id, JSON.stringify({ secrets: rows.filter((r) => r.project === ARENA && r.put), others: others(ARENA).map(({ project, name, about }) => ({ project, name, about })) }), T - 7 * MIN + 300)])(uid("t")), ...call(T - 6 * MIN, rows[0]!, "Токен Hetzner уже лежит у «Инфры» — нового не прошу, прошу доступ. Тем временем готовлю настройку."),
      reply([text("Настройка второй машины готова: `infra/night-2.yaml`. Без токена заказать её нельзя, поэтому сегодня прогоны идут на нынешней — к утру пройдёт половина. Дадите доступ — закажу и перенесу остаток.")], T - 4 * MIN), done(T - 4 * MIN, 5 * MIN)]);
    c.emit(by("build"), [say("Выложи сайт с новой картой.", T - 2 * HOUR - 2 * MIN), ...ran(T - 2 * HOUR - MIN, "cloudflare", "wrangler deploy", "⛅️ wrangler 4.58.0\nUploaded arena-site (3.1 sec)\nToken: •••\nDeployed arena-site triggers (0.4 sec)\n  https://arena.example.com"),
      reply([text("Сайт выложен: https://arena.example.com. Токен взяла из сейфа, в выводе на его месте точки.")], T - 2 * HOUR), done(T - 2 * HOUR, 118_000), ...call(T - 26 * HOUR, rows[1]!, "Окно 21 вышло из игры и обратно не входит: пароль не подошёл.")]);
  }

  const used = (r: SecretRow, who: string, run: string) => { r.used = [{ by: who, at: now(), run }, ...(r.used ?? [])].slice(0, 5); c.changed("secrets"); };
  /** Просившая слышит новость и делает то, ради чего просила. */
  const go = (r: SecretRow, who: string) => {
    if (!c.sessions[who]) return;
    c.emit(who, [peer(".secrets", `Секрет ${r.name} — «${r.about}» — в сейфе. Запуск: sb secret run ${r.name} -- команда; значение придёт в ${Object.keys(r.vars).join(", ")}.`, now(), "news")]);
    const id = uid("t"), [cmd, out, said] = r.name === "hetzner" ? ["hcloud server create --name night-2 --type cpx51 --user-data-from-file infra/night-2.yaml", "Waiting for create_server   100%\nServer 58120377 created\nIPv4: 203.0.113.24", "Вторая машина встала, перенёс на неё половину прогонов. К утру пройдут все."] : ["node login.mjs --window 21", "вход: •••\nокно 21 в игре", "Окно 21 снова в игре."];
    o.run(who, [() => [reply([text("Секрет в сейфе — продолжаю."), use(id, "Bash", "command", { command: `sb secret run ${r.name} -- ${cmd}` })], now())], () => (used(r, who, cmd.split(" ").slice(0, 2).join(" ")), [got(id, out, now())]), () => [reply([text(said)], now()), done(now(), 21_000)]]);
  };
  return {
    handlers: {
      "secret.list": (f) => ({ secrets: rows.filter((r) => (f.project ? r.project === f.project : c.projects.some((p) => p.id === r.project && p.members.includes(ME)))).map((r) => { const g = given(r); return { ...r, ...(g.length ? { given: g } : {}) }; }), ...(f.from ? { others: others(projectOf(f)).map(({ project, name, about, until }) => ({ project, name, about, ...(until ? { until } : {}) })) } : {}) }),
      "secret.put": (f) => {
        const project = projectOf(f), r = of(project, f.name) ?? (rows.push({ project, name: f.name, about: f.about ?? f.name, vars: f.vars ?? Object.fromEntries(Object.keys(f.values ?? {}).map((x) => [x, x])) }), rows.at(-1)!), ask = r.ask;
        if (f.same) { const s = of(f.same.project, f.same.name); if (!s) throw new Refusal("not_found", `секрета ${f.same.name} нет`); Object.assign(r, { same: f.same, about: s.about, vars: s.vars, where: s.where }); gave.set(r, { by: MY_ADDR, at: now() }); }
        if (f.values || f.same) { r.put = { by: MY_ADDR, at: now() }; delete r.ask; delete r.no; delete r.until; if (ask) go(r, ask.by); }
        return { name: r.name };
      },
      "secret.deny": (f) => {
        const r = of(f.project, f.name), ask = r?.ask;
        if (!r || !ask) throw new Refusal("not_found", `секрета ${f.name} не просят`);
        delete r.ask;
        r.no = { by: MY_ADDR, at: now() };
        if (c.sessions[ask.by]) c.emit(ask.by, [peer(".secrets", `Секрет ${r.name} человек не дал. Делай, как обещала: ${ask.without}.`, now(), "news")]);
        return {};
      },
      "secret.remove": (f) => { const r = of(projectOf(f), f.name); if (!r) throw new Refusal("not_found", `секрета ${f.name} нет`); for (const x of rows.filter((x) => x.same?.project === r.project && x.same.name === r.name)) drop(x); drop(r); c.changed("secrets"); return {}; },
    },
    found: (callsign, said, project = c.sessions[callsign]?.spec.project) => unkeyed(said, ({ about, name: v }) => {
      if (!project) throw new Refusal("no_project", `в сообщении ключ, а сейф его не принял — ${callsign} вне проекта: сейф есть только у проекта. Сообщение не отправлено: поставьте сессию в проект или уберите ключ`);
      const base = v.toLowerCase().replaceAll("_", "-");
      let name = base;
      for (let n = 2; of(project, name); n++) name = `${base}-${n}`;
      rows.push({ project, name, about: `${about}: из вашего сообщения`, vars: { [v]: "Ключ" }, put: { by: MY_ADDR, at: now() } });
      c.changed("secrets");
      return `[ключ — в сейфе: ${name}]`;
    }),
  };
}
