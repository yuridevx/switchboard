// Аккаунт ChatGPT — ключ флота со входом по подписке: путь вызова, срок значения ключа и умерший вход — на двери посредника.
// Источник свойств — факты опыта 18 нояб. (бэкенд подписки читает кэш только с заголовком session_id; токен доступа живёт дни и стареет;
// на 401 программа модели делает 2 вызова за 3 с, на 529 — 11 за 185 с) и нынешнее поведение кода посредника («чьё: код»).
import { describe, expect, it } from "vitest";
import { until } from "../stand/index.ts";
import { ask, asked, frames, model, S1, sent, session } from "./kit.ts";

const KEY = "gpt", MODEL = "gpt-6.2-astra", SID = "9d0c7f3e-1111-4222-8333-444455556666";
const DAY = 86_400_000;
const DOWN = '{"error":{"message":"upstream is down"}}';
/** Сессия на аккаунте ChatGPT; бэкенд подписки — поддельный провайдер: адрес с путём и без версии API, как у настоящего. */
async function chat() {
  const made = await model([], [session(S1, "site@laptop", { pair: { key: KEY, model: MODEL, protocol: "chatgpt", window: 272_000 } })]);
  const token = (value: string) => void (made.s.fleet.values[KEY] = { value, protocol: "chatgpt", base: `${made.s.provider.base}/backend-api/codex`, until: made.s.clock.now() + 9 * DAY });
  token("at-1");
  /** Вызов модели от процесса сессии; бэкенд отвечает на вызов номер n отказом 503. */
  const call = async (n: number) => {
    const res = ask(made.s, made.secret, { body: JSON.stringify({ model: MODEL, max_tokens: 100, messages: [{ role: "user", content: "привет" }], metadata: { user_id: JSON.stringify({ session_id: SID }) } }) });
    const q = await sent(made.s, n);
    q.res.writeHead(503, { "content-type": "application/json" }).end(DOWN);
    return { res: await res, q };
  };
  return { ...made, token, call };
}

describe("аккаунт ChatGPT", () => {
  // чьё: факт опыта 18 нояб. — кэш читается только с заголовком session_id (0 → 8192 токенов из 8413)
  it("вызов уходит на {база}/responses без /v1, с токеном доступа и заголовком session_id, равным ключу кэша тела; итог и строка журнала называют ключ", async () => {
    const { s, host, call } = await chat();
    const { res, q } = await call(0);
    // отказ бэкенда доходит словами
    expect(res.status).toBe(529);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("upstream is down");
    const body = JSON.parse(q.body) as { model: string; prompt_cache_key: string; store: boolean; stream: boolean };
    expect([q.req.url, q.req.headers.authorization, body.model]).toEqual(["/backend-api/codex/responses", "Bearer at-1", MODEL]);
    expect(body.prompt_cache_key).toBe(`ccp:${SID}`);
    expect(q.req.headers.session_id).toBe(body.prompt_cache_key);
    expect([body.store, body.stream]).toEqual([false, true]);
    // строка вызова — с именем ключа: по ней вызов виден в истории флота
    expect(s.journal.filter((l) => l.msg === "call").at(-1)).toMatchObject({ callsign: "site@laptop", key: KEY, model: MODEL, status: 529 });
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, key: KEY, status: 529, model: MODEL }]);
  });

  // чьё: факт опыта 18 нояб. — токен доступа стареет; код — один запрос на всех, кто ждёт
  it("до срока значения ключ у службы не спрашивается; после — один запрос на все вызовы, что идут разом, и вызовы идут с новым токеном", async () => {
    const { s, call, token } = await chat();
    await call(0);
    await call(1);
    expect(asked(s, "keys.value")).toHaveLength(1);
    s.clock.advance(9 * DAY);
    token("at-2");
    const three = await Promise.all([call(2), call(3), call(4)]);
    expect(asked(s, "keys.value")).toHaveLength(2);
    expect([...s.provider.seen.slice(0, 2), ...three.map((x) => x.q)].map((q) => q.req.headers.authorization)).toEqual(["Bearer at-1", "Bearer at-1", "Bearer at-2", "Bearer at-2", "Bearer at-2"]);
  });

  // чьё: факт опыта 18 нояб. — отказ входа должен быть 401, а не «перегружено»: на 401 программа модели не повторяет вызов минутами
  it("вход умер: служба отказала в значении словом bad_token — сессии 401 со словами отказа, бэкенду не ушло ничего; новый вход — следующий вызов идёт с новым токеном", async () => {
    const { s, host, secret, call, token } = await chat();
    s.fleet.refuse["keys.value"] = "bad_token";
    const res = await ask(s, secret);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ type: "error", error: { type: "authentication_error", message: expect.stringMatching(/^bad_token: .*войдите в аккаунт заново/) } });
    expect(s.provider.seen).toHaveLength(0);
    await until(() => frames(host, "proxy.called").length, "итог отказанного вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, status: 401, why: expect.stringMatching(/^bad_token: /) }]);
    // человек вошёл заново: отказ в памяти посредника не держится — следующий вызов спрашивает службу сам
    delete s.fleet.refuse["keys.value"];
    token("at-2");
    const { q } = await call(0);
    expect(q.req.headers.authorization).toBe("Bearer at-2");
  });
});
