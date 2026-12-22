// Стенд «Мастерской»: флот с проектом «site», приложением GitHub и репозиторием team/roles — определение проекта читается из него.
import { expect } from "vitest";
import type { Frame, ProjectSystem, Reply, SessionRow, WsBoard, WsTicket } from "@sb/protocol";
import type { Env, Outside } from "../src/env.ts";
import { type Stand, stand } from "./stand.ts";

/** Ключ приложения GitHub в PEM. */
async function pem(): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign"])) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
}

/** Секрет подписи событий приложения GitHub флота: его называет GitHub при создании приложения. */
export const WEBHOOK_SECRET = "whsec_test_secret";
export const REPO = "team/roles";

/** Репозиторий ролей у двойника GitHub: файлы — путь → текст, sha — нынешний коммит. Тест меняет поля на месте — так, как их меняет коммит. */
export type Repo = { files: Record<string, string>; sha: string };
/** Определение проекта в репозитории: файл в его корне. */
export const FILE = "workshop.json";

/** Флот с проектом «site» (участники — Юра и Аня), приложением GitHub и репозиторием ролей. Определение не применено. */
export async function repoFleet(repo: Repo, env?: Partial<Env>, system: ProjectSystem = "workshop"): Promise<Stand> {
  const s = stand(undefined, env ? { env } : {});
  s.state.projects = [{ id: "site", name: "Сайт", members: ["~yuri@example.com", "~anya@example.com"], system, ...(system === "workshop" ? { repo: REPO } : {}) }];
  const key = await pem(), contents = `/repos/${REPO}/contents/`;
  s.state.net = (url) => {
    const path = new URL(url).pathname;
    if (path === "/app-manifests/code123/conversions") return Response.json({ id: 42, slug: "switchboard-test", owner: { login: "team" }, pem: key, webhook_secret: WEBHOOK_SECRET });
    if (path === `/repos/${REPO}/installation`) return Response.json({ id: 5 });
    if (path === "/app/installations/5/access_tokens") return Response.json({ token: "ghs_token", expires_at: new Date(Date.now() + 3_600_000).toISOString() });
    if (path === `/repos/${REPO}/commits/HEAD`) return Response.json({ sha: repo.sha });
    if (path.startsWith(contents)) {
      const text = repo.files[path.slice(contents.length)];
      return text === undefined ? new Response("{}", { status: 404 }) : Response.json({ content: Buffer.from(text).toString("base64"), encoding: "base64" });
    }
    return new Response(null, { status: 201 });
  };
  expect((await s.ask("github.setup", { code: "code123" })).ok).toBe(true);
  await s.ask("repos.set", { repos: [REPO] });
  return s;
}

/** Сессия проекта «site» с номером: по номеру мастерская узнаёт держателя тикета. */
export const session = (callsign: string, n: number, project = "site"): SessionRow => ({ callsign, serial: `s-00000000-0000-4000-8000-00000000000${n}`, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project }, by: "~yuri@example.com", since: 1 });
export const ROLE = { title: "Ведущий", duties: "Разбирает события служб проекта", boards: ["events"], at: "@laptop", cwd: "~/work/site", key: "claude", model: "claude-fable-5-2", pieces: ["team/roles/lead"] };
/** Определение по умолчанию: ведущий — хозяин доски событий служб. */
export const DEF = {
  project: "site", events: "events",
  roles: { lead: ROLE },
  boards: { events: { title: "События служб", about: "Что сказали службы проекта", owner: "lead" }, human: { title: "Ждёт вас", about: "Вопросы человеку", owner: "human" } },
};

/** Флот, у проекта «site» которого применено определение: DEF с полями def поверх. Работник роли lead уже во флоте; кадры машинам — с нуля. */
export async function appliedShop(def: object = {}, o: { env?: Partial<Env>; sessions?: SessionRow[] } = {}): Promise<{ s: Stand; repo: Repo }> {
  const repo: Repo = { files: { [FILE]: JSON.stringify({ ...DEF, ...def }) }, sha: "c1" };
  const s = await repoFleet(repo, o.env);
  s.state.sessions = o.sessions ?? [session("lead@laptop", 1)];
  expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: true });
  s.seen.delivered.length = 0;
  return { s, repo };
}

const result = <T>(r: Reply): T => {
  expect(r).toMatchObject({ ok: true });
  return r.result as T;
};
/** Открытые тикеты доски (по умолчанию — событий служб): строки, как их видит читатель доски. */
export const board = async (s: Stand, name = "events") => result<{ boards: WsBoard[] }>(await s.ask("board.get", { project: "site", board: name })).boards[0]!.tickets;
export const ticket = async (s: Stand, id: string) => result<{ ticket: WsTicket }>(await s.ask("board.get", { ticket: id })).ticket;
/** Побудки работников ролей, ушедшие машинам, — и сброс счёта: что ушло с прошлого вызова. */
export const wakes = (s: Stand) => {
  const got = (s.seen.delivered.filter((f) => f.type === "role.wake") as (Frame & { name: string; text: string })[]).map((f) => ({ to: f.name, text: f.text }));
  s.seen.delivered.length = 0;
  return got;
};
/** Внешний мир для срока часов на стенде. */
export const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never });
