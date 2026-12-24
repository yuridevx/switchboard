// Объект флота: кто пришёл, люди, проекты, пропуска и картина флота.
import { Callsign, Done, Empty, frame, Name, Person, request, z } from "../define.ts";
import { SessionNow, SessionRow, SessionState } from "./session.ts";
import { Hello, type HelloOk, Serial } from "../wire.ts";
import { Repo } from "./github.ts";

export const PassRow = z.object({
  kid: z.string(),
  /** устройство `pult~a@b.c` или машина `@laptop` */
  addr: z.string(),
  /** человек, от чьего имени действует */
  person: Person,
  /** приглашение ещё не принято */
  wait: z.boolean(),
  at: z.number(),
  seen: z.number().optional(),
  /** кто пригласил: адрес предъявителя */
  by: z.string().optional(),
  /** открыто ли сейчас соединение этим пропуском (страница или машина на связи) */
  online: z.boolean().optional(),
});
export type PassRow = z.infer<typeof PassRow>;

/** Вид машины: scripts — машина для скриптов: на компьютере один Keeper, флот исполняет на ней скрипты, сессий она не держит.
 *  hired — заказанный компьютер: ставит и убирает его служба заказа (hire.order), без связи он спит, а не потерян.
 *  Без вида — обычная машина. Вид хранит только запись машины у объекта флота: на компьютере его копии нет.
 *  Запрос сессии или машине (Host) на машину для скриптов — отказ словом scripts_only. */
export const MachineKind = z.enum(["scripts", "hired"]);
export type MachineKind = z.infer<typeof MachineKind>;

/** Пригласить: своё устройство или машину — любой; чужого человека — админ. Приглашение живёт сутки.
 *  fresh — ждём нового человека: человек уже во флоте — отказ `exists`. kind — вид машины: приём приглашения заводит машину с ним. */
export const invite = request("invite", {
  owner: "fleet", target: "fleet",
  tool: "Выдать приглашение на сутки: addr — устройство вида pult~a@b.c или машина вида @laptop; owner — владелец машины (по умолчанию вы); kind: scripts — машина для скриптов: на ней один Keeper, сессий она не держит. again: true — новый компьютер под именем машины, которая уже есть во флоте: её сессии поднимутся на нём сами, пропуск прежнего компьютера закроется, когда новый примет приглашение.", example: {"addr":"@laptop"},
  input: z.object({ addr: z.string(), owner: Person.optional(), fresh: z.boolean().optional(), kind: MachineKind.optional(), again: z.boolean().optional(), foreign: z.literal(true).optional() }),
  output: z.object({ kid: z.string(), invite: z.string() }),
});
/** Принять приглашение: без пропуска; ответ — пропуск. У приглашения согласия OAuth — ещё verifier, client и back: без них оно не принимается. */
export const redeem = request("redeem", {
  owner: "fleet", target: "fleet", open: true,
  input: z.object({ invite: z.string(), verifier: z.string().optional(), client: z.string().optional(), back: z.string().optional() }),
  output: z.object({ key: z.string(), addr: z.string() }),
});
/** Согласие на вход внешнего клиента (OAuth): человек со страницы разрешает клиенту действовать от его имени.
 *  client — адрес описания клиента (client_id), back — адрес возврата (redirect_uri), challenge — code_challenge (S256).
 *  Ответ — код (приглашение устройства `<имя>~почта`): страница возвращает человека на back с ?code=…&state=…. Адреса возврата нет в описании клиента — отказ bad_client. */
export const consent = request("consent", {
  owner: "fleet", target: "fleet",
  input: z.object({ client: z.string(), back: z.string(), challenge: z.string().min(16), label: Name.optional() }),
  output: z.object({ code: z.string() }),
});
/** kind — только машины или только устройства; kids — только эти номера (отозванных в ответе нет). */
export const passes = request("passes", {
  owner: "fleet", target: "fleet", tool: "Пропуска флота: свои; у админа — все. kind — machine или device; kids — только эти номера.", example: {"kind":"machine"}, reads: true,
  input: z.object({ kind: z.enum(["machine", "device"]).optional(), kids: z.array(z.string()).optional() }), output: z.object({ passes: z.array(PassRow) }),
});
/** Отозвать пропуск или приглашение: свои — любой, чужие — админ. Соединения с ним закрываются. */
export const revoke = request("revoke", {
  owner: "fleet", target: "fleet", tool: "Отозвать пропуск или приглашение по номеру.", example: {"kid":"k7f2"},
  input: z.object({ kid: z.string() }), output: Done,
});
export const whoami = request("whoami", {
  owner: "fleet", target: "fleet",
  input: Empty,
  output: z.object({ addr: z.string(), person: Person, admin: z.boolean(), machines: z.array(z.string()) }),
});

export const PersonRow = z.object({
  person: Person, name: z.string().optional(), admin: z.boolean(), projects: z.array(z.string()), at: z.number(),
  /** до каких машин флота он достаёт — из тех, до которых достаёт спросивший */
  machines: z.array(z.string()),
  /** открыта ли у человека страница */
  online: z.boolean().optional(),
  /** устройства и машины человека: на связи, ждёт входа (приглашение не принято) */
  devices: z.array(z.object({ kid: z.string(), addr: z.string(), wait: z.boolean(), online: z.boolean(), at: z.number(), seen: z.number().optional() })).optional(),
});
export type PersonRow = z.infer<typeof PersonRow>;
/** Папка репозитория по её адресу: владелец/имя/папка → владелец/имя и папка. Короткий адрес и выход из папки — null. */
export function splitFolder(id: string): { repo: string; folder: string } | null {
  const parts = id.split("/");
  if (parts.length < 3 || parts.some((p) => !p || p === "." || p === "..")) return null;
  return { repo: parts.slice(0, 2).join("/"), folder: parts.slice(2).join("/") };
}
/** Папка проекта в git: репозиторий «владелец/имя» или папка в нём «владелец/имя/папка». */
export const ProjectRepo = z.string().refine((s) => Repo.safeParse(s.split("/").length > 2 ? splitFolder(s)?.repo : s).success, "папка проекта вида владелец/имя или владелец/имя/папка");
/** repo — папка проекта в git: в ней определение, память и скилы проекта. Хозяин адреса — запись проекта; не названа — поля нет.
 *  root — корневая сессия, постоянным номером: одна на проект, записана только здесь. Сессии с этим номером в проекте нет — нет и поля. */
export const Project = z.object({ id: Name, name: z.string(), members: z.array(Person), repo: ProjectRepo.optional(), root: Serial.optional() });
export type Project = z.infer<typeof Project>;

export const peopleList = request("people.list", {
  owner: "fleet", target: "fleet", tool: "Люди флота и проекты. Бери, чтобы узнать номер проекта для spec.project: в ответе projects — id (номер), name (имя для людей), repo — папка проекта в git (владелец/имя или владелец/имя/папка), если названа; root — постоянный номер корневой сессии (в fleet_list у её строки root: true); people — люди, их проекты и кто админ.", example: {}, reads: true,
  input: Empty, output: z.object({ people: z.array(PersonRow), projects: z.array(Project) }),
});
export const peopleSet = request("people.set", {
  owner: "fleet", target: "fleet", admin: true,
  input: z.object({ person: Person, name: z.string().optional(), admin: z.boolean().optional(), projects: z.array(z.string()).optional() }),
  output: Done,
});
export const peopleRemove = request("people.remove", {
  owner: "fleet", target: "fleet", admin: true,
  input: z.object({ person: Person }), output: Done,
});
export const projectSet = request("project.set", {
  owner: "fleet", target: "fleet", admin: true,
  tool: "Изменить или завести проект — админу флота и его сессиям. project — номер проекта (из people_list). Меняется только названное: name — имя для людей; members — участники списком целиком; repo — папка проекта в git: владелец/имя или владелец/имя/папка (в ней определение, память и скилы проекта; папку не снимают — меняют на другую); root — корневая сессия проекта, позывным: она одна и всегда живая, снять её нельзя — назначают другую; единственная сессия проекта становится корневой сама. Новому проекту нужно name. Отказы: not_found (нового проекта без name, человека из members или такой сессии в проекте нет), stopped (root — остановлена, упала или папка).",
  example: {"project":"site","repo":"home/profiles/site"},
  /** project — номер проекта. */
  input: z.object({ project: Name, name: z.string().optional(), members: z.array(Person).optional(), repo: ProjectRepo.optional(), root: Callsign.optional() }), output: Done,
});
export const projectRemove = request("project.remove", {
  owner: "fleet", target: "fleet", admin: true,
  input: z.object({ project: Name }), output: Done,
});

/* ===== Картина флота ===== */

export const MachineRow = z.object({
  name: Name,
  owner: Person,
  online: z.boolean(),
  /** с какого момента на связи или без связи */
  since: z.number(),
  build: z.number().optional(),
  sdk: z.string().optional(),
  os: z.string().optional(),
  keeper: z.boolean().optional(),
  /** вид машины; у обычной поля нет. У машины для скриптов online — связь её Keeper: Host на ней не бывает */
  kind: MachineKind.optional(),
  /** у компьютера свой адрес выхода в сеть, а не адрес машины флота: аккаунты он получает только со своим прокси */
  foreign: z.literal(true).optional(),
  /** на связи, а Host не той сборки, что назначена машине, — словами (lateHost); кладёт вход служб в ответ fleet.list, в кадрах картины поля нет */
  late: z.string().optional(),
});
export type MachineRow = z.infer<typeof MachineRow>;
/** Машина потеряна: до её сессий не достать — её нет в картине или она не на связи. Строки сессий ушедшей машины остаются с прежним состоянием.
 *  Заказанный компьютер без связи спит — его поднимет сообщение. */
export const lost = (m: Pick<MachineRow, "online" | "kind"> | undefined): boolean => !m || (!m.online && m.kind !== "hired");

/** Короткая строка сессии в ответе fleet.list: то, что нужно модели, чтобы найти сессию и написать ей. Полная строка — с full: true. */
export const SessionBrief = z.object({
  callsign: z.string(), state: z.string(), title: z.string().optional(), cwd: z.string(), key: z.string().optional(), model: z.string().optional(),
  /** под кем стоит — позывной верхней; нет — на верхнем уровне проекта */
  under: z.string().optional(), project: z.string().optional(), doing: z.string().optional(),
  /** корневая сессия своего проекта */
  root: z.literal(true).optional(),
  /** только с fold: сколько отобранных сессий под ней на любую глубину, сколько из них работают и ждут ответа */
  below: z.object({ sessions: z.number(), busy: z.number(), waiting: z.number() }).optional(),
  /** фраза сессии о своём деле и время записи */
  now: SessionNow.optional(),
  /** сессия в непрерывном режиме: у неё есть сводка — session.sheet */
  sheet: z.literal(true).optional(),
  /** с сессией работает этот человек, пока не скажет «дальше сама»: пиши в её тикет, а не ей */
  human: z.string().optional(),
  /** чего ждёт от нового процесса — как в полной строке: процесс работает на прежнем, restart встанет с перезапуском по просьбе */
  later: z.array(z.string()).optional(),
  /** на какую модель ждёт смены — как в полной строке */
  next: SessionRow.shape.next,
  /** ждущий вопрос: номер — для инструмента answer */
  ask: z.object({ id: z.string(), kind: z.string(), text: z.string() }).optional(),
});
export type SessionBrief = z.infer<typeof SessionBrief>;

/** Картина флота одним ответом — для модели и скриптов: машины и сессии, до которых достаёт спросивший, и люди на связи. Отобраны сессии (project, state, q,
 *  under) — машины только их, людей нет. */
export const fleetList = request("fleet.list", {
  owner: "fleet", target: "fleet",
  tool: "Картина флота: машины, сессии и люди на связи — только то, до чего ты достаёшь. Машина kind: hired — заказанная: без связи она спит, а не сломана, — сообщение её сессии или session_open её разбудит. late у машины — ей назначена другая сборка: ставит её или не смогла. Бери, чтобы найти сессию, узнать её состояние или свои key, model и проект (строка с твоим позывным). У сессии короткая строка: callsign, state, title, cwd, key, model, under (под кем стоит — позывной; нет — на верхнем уровне проекта), root (корневая сессия своего проекта: одна на проект), project, doing (чем занят ход — последний вызов инструмента), now (что сессия делает и чего ждёт — её фраза text и время записи at, мс; пишет она сама инструментом session_now), sheet: true (у сессии есть сводка: session_sheet), later (что ждёт нового процесса сессии: build — новая сборка, sdk — версия движка, ключи правок документа, restart — перезапуск попросили), ask (ждущий вопрос и его номер). full: true — полные строки с документом. Отборы сочетаются: machine — только эта машина; project — номер проекта; state — idle, busy, waiting, stopped или failed; q — слова запроса, каждое есть в названии или позывном; с отбором сессий machines — только их машины, people пуст. Сессии идут деревом: сначала верхняя, за ней те, кто под ней. under — только её ветка: {\"under\":\"lead@laptop\"}. fold: true — только верхний уровень (с under — только стоящие прямо под ней), у строки below — сколько отобранных сессий под ней, busy и waiting: с него начинай большой флот. Верхняя остаётся и тогда, когда q, state или machine подошла не она, а кто-то под ней. Место сессии меняет session_update, новой его даёт session_open — поле place. cut: true — вошло не всё: сузь отбором.", example: {"project":"q7k2","fold":true}, reads: true, long: { list: "sessions" },
  input: z.object({
    machine: Name.optional(), project: z.string().optional(), state: SessionState.optional(),
    /** слова запроса: каждое — в названии или позывном (правило found) */
    q: z.string().optional(),
    /** только ветка этой сессии, без неё самой */
    under: Callsign.optional(),
    /** только верхний уровень; кто ниже — счётом below. Верхняя остаётся, когда отбору подошла она или кто-то под ней */
    fold: z.boolean().optional(),
    /** полные строки сессий: документ, вопрос целиком, начало последнего ответа */
    full: z.boolean().optional(),
  }),
  output: z.object({ machines: z.array(MachineRow), sessions: z.array(z.union([SessionRow, SessionBrief])),
    people: z.array(z.object({ person: Person, name: z.string().optional(), devices: z.array(z.string()) })) }),
});

/** Снимок картины: приходит странице при подключении. В нём только машины, до которых человек достаёт. */
export const roster = frame("roster", {
  owner: "fleet",
  payload: z.object({
    you: z.object({ addr: z.string(), person: Person, admin: z.boolean() }),
    machines: z.array(MachineRow),
    sessions: z.array(SessionRow),
  }),
});
/** Изменения картины: строка машины, строка сессии (null — убрана); gone — машины убраны из флота вместе со своими сессиями. */
export const rosterDelta = frame("roster.delta", {
  owner: "fleet",
  payload: z.object({
    machines: z.array(MachineRow).optional(),
    gone: z.array(z.string()).optional(),
    sessions: z.array(z.object({ callsign: z.string(), row: SessionRow.nullable() })).optional(),
  }),
});

/** Первое сообщение соединения. role: page — к объекту флота; host, keeper, watch — к объекту машины. Приёмник сверяет его схемой: это вход во флот. */
export const hello = frame("hello", { owner: "fleet", payload: Hello });

/** Зритель ушёл: объект машины → Host, когда у адреса не осталось соединений с этой машиной. from — адрес зрителя. */
export const watcherGone = frame<{ from: string }>("watcher.gone", { owner: "platform" });

/** Соединение с объектом машины принято: ответ на hello ролям host, keeper и watch. Странице ответом служит roster. */
export const helloOk = frame<Omit<z.infer<typeof HelloOk>, "type">>("hello.ok", { owner: "platform" });
