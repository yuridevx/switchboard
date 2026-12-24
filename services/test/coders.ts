// Мастерская с двумя кодерами: определение, сессии и действия над ней запросами и кадрами. Один мир тестов досок, побудок и отказов.
import { type Frame, type Reply, type SessionRow, sha256hex, type WsTicket } from "@sb/protocol";
import type { Stand } from "./stand.ts";
import { FILE, type Repo, repoFleet, signed, STOOD } from "./workshop.ts";

const CH_URL = "https://ch.test:8443/";

export const ROLE = { title: "Кодер", duties: "Берёт тикеты кода с доски проблем, доводит до слияния", boards: ["problems"], at: "@laptop", cwd: "~/work/site", key: "claude", model: "claude-fable-5-2" };
/** Мастерская «site»: два кодера с тактом, адресом и будильником запросов на слияние; хозяин доски — без будильников, на новой памяти. */
export const DEF = {
  project: "site",
  roles: {
    coder: { ...ROLE, size: 2, wake: { every: "30m", pr: true, hook: "ci" } },
    "move-owner": { ...ROLE, title: "Хозяин движения", duties: "Доска проблем не стареет", },
  },
  boards: { problems: { title: "Проблемы", about: "Что болит: симптом, где, сколько раз", owner: "move-owner" }, human: { title: "Ждёт вас", about: "Вопросы человеку", owner: "human" } },
};
export const MIN = 60_000;
/** Определение с числом книги: ссылка number: держит тикет, только пока число есть в определении. */
export const NUMBERED = { ...DEF, numbers: { deaths: { title: "Смертей в час", owner: "coder", check: { at: "@laptop", run: "true", for: "30s" }, goal: "≤ 7.7 в час", every: "1h", board: "problems" } } };
/** Человек стенда, который закрывает тикеты без позывного: строка о закрытии — от него. */
export const HUMAN = "~yuri@example.com";
export const serial = (n: number) => `s-00000000-0000-4000-8000-00000000000${n}`;
export const session = (callsign: string, n: number, state: SessionRow["state"] = "idle"): SessionRow => ({ callsign, serial: serial(n), state, spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: "~yuri@example.com", since: 1 });
export const WORKERS = [session("coder@laptop", 1), session("coder-2@laptop", 2), session("move-owner@laptop", 3)];

/** Флот с проектом-мастерской «site»; sessions — сессии, которые уже есть во флоте. */
export async function shop(def: unknown = DEF, sessions: SessionRow[] = WORKERS): Promise<{ s: Stand; repo: Repo }> {
  const repo: Repo = { files: { [FILE]: JSON.stringify(def) }, sha: "c1" };
  const s = await repoFleet(repo, { CH_URL });
  const net = s.state.net;
  s.state.net = (url, init) => {
    const path = new URL(url).pathname;
    // запросы репозитория team/site у GitHub: не слиты, пока тест не скажет иначе
    if (path === "/repos/team/site/installation") return Response.json({ id: 5 });
    if (path === "/repos/team/site/pulls/404") return new Response("{}", { status: 404 });
    if (/^\/repos\/team\/site\/pulls\/\d+$/.test(path)) return Response.json({ merged: false });
    return net(url, init);
  };
  s.state.sessions = sessions;
  return { s, repo };
}
export const apply = (s: Stand) => s.ask("workshop.apply", { project: "site" });
export const as = (s: Stand, callsign: string, type: string, fields: Record<string, unknown> = {}) => s.ask(type, fields, "klaptop", callsign);
export const act = (s: Stand, callsign: string, fields: Record<string, unknown>) => as(s, callsign, "board.do", fields);
export const post = async (s: Stand, by: string, title: string, more: Record<string, unknown> = {}) => ((await act(s, by, { do: "post", board: "problems", title, ...more })).result as { id: string }).id;
/** Строки истории флота о тикетах мастерской, которые записала служба. */
export const trail = (s: Stand) =>
  s.seen.net.filter((n) => n.url.startsWith(CH_URL) && String(n.init?.body ?? "").includes('"file":"workshop"'))
    .map((n) => JSON.parse(String(n.init!.body)) as { msg: string; kind: string; session: string; machine: string; text: string; data: string })
    .map((l): Record<string, unknown> => ({ kind: l.kind, session: l.session, machine: l.machine, text: l.text, ...(JSON.parse(l.data) as Record<string, unknown>) }));
export const ticket = async (s: Stand, id: string) => ((await s.ask("board.get", { ticket: id })).result as { ticket: WsTicket }).ticket;
export const sent = (s: Stand, type: string) => s.seen.delivered.filter((f) => f.type === type) as (Frame & { to: string; name?: string; text?: string; spec?: Record<string, unknown> })[];
/** Чаты людей стенда: у каждого устройство — Telegram. */
export const YURI = 500, ANYA = 600;
export async function phones(s: Stand): Promise<void> {
  const token = "123:token", net = s.state.net;
  s.state.net = (url, init) => {
    if (!url.includes("api.telegram.org")) return net(url, init);
    const method = url.split("/").pop();
    return Response.json({ ok: true, result: method === "getMe" ? { username: "sb_bot" } : method === "sendMessage" ? { message_id: 1 } : {} });
  };
  await s.ask("reach.bot", { token });
  for (const [who, chat] of [["kyura1", YURI], ["kanya1", ANYA]] as const) {
    const { code } = (await s.ask("reach.telegram", {}, who)).result as { code: string };
    await s.http("/telegram/" + s.fleet, { method: "POST", headers: { "x-telegram-bot-api-secret-token": await sha256hex("webhook|" + token) }, body: JSON.stringify({ message: { message_id: 1, chat: { id: chat }, from: { id: chat }, text: `/start ${code}` } }) });
  }
  s.seen.net.length = 0;
}
/** Уведомления людям: чат и текст. */
export const notes = (s: Stand) => s.seen.net.filter((n) => n.url.endsWith("/sendMessage")).map((n) => JSON.parse(String(n.init!.body)) as { chat_id: number; text: string }).map((b) => [b.chat_id, b.text] as const);

const woken = (s: Stand, of: (line: string) => boolean) => {
  const got = sent(s, "role.wake").map((f) => ({ to: `${f.name}@${f.to.split("@")[1]}`, lines: f.text!.split("\n").filter(of) })).filter((w) => w.lines.length);
  s.seen.delivered.length = 0;
  return got;
};
/** Побудки, ушедшие машинам, — и сброс счёта: что ушло с прошлого вызова. Строк о стоящих тикетах здесь нет: тест, который двигает часы на часы
 *  вперёд, получил бы их к любой побудке; их читает nudges. */
export const wakes = (s: Stand) => woken(s, (l) => !STOOD.test(l));
/** Строки прохода о стоящих — и сброс того же счёта. */
export const nudges = (s: Stand) => woken(s, (l) => STOOD.test(l));
export const busy = (s: Stand, callsign: string, state: SessionRow["state"] = "busy") => void (s.state.sessions = s.state.sessions.map((r) => (r.callsign === callsign ? { ...r, state } : r)));
/** Событие приложения GitHub флоту: запрос team/site#number закрыт — слит или нет; body — его описание. */
export async function github(s: Stand, number: number, merged: boolean, action = "closed", body = ""): Promise<number> {
  const raw = JSON.stringify({ action, repository: { full_name: "team/site" }, sender: { login: "octocat" }, pull_request: { number, merged, body, merged_at: merged ? new Date().toISOString() : null, closed_at: new Date().toISOString() } });
  return (await s.http(`/github/${s.fleet}`, { method: "POST", headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-hub-signature-256": await signed(raw) }, body: raw })).status;
}
export const hook = (s: Stand, url: string, body: object) => s.http(new URL(url).pathname, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
export const refused = (r: Reply) => (r.ok ? "ok" : r.error);
