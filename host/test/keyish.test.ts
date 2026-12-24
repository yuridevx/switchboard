// Ключ в словах человека: в сейф, а в разговоре — его имя. Стенд — настоящее ядро и чат, поддельные SDK и служба сейфа.
// чьё: слово владельца 24 дек. 2026 — «сейфовое хранилище и передача секретов»; дизайн — запись памяти «Дизайн: сейф секретов», «Ключ, пришедший сообщением».
// Ключи здесь случайные на прогон: настоящих и похожих на настоящие в файле нет.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Refusal } from "@sb/protocol";
import { sealed, unkeyed } from "../src/core/keyish.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { stand, until, type Stand } from "../stand/index.ts";

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** Случайное слово; строчная, заглавная и цифры в нём есть всегда. */
const rnd = (n: number): string => [...randomBytes(n)].map((b, i) => (i < 6 ? "aZ0918"[i] : ABC[b % ABC.length])).join("");
const hex = (kind: string) => createHash(kind).update(randomBytes(8)).digest("hex");
const found = (text: string): string[] => { const out: string[] = []; unkeyed(text, (k) => (out.push(k.value), "")); return out; };

describe("похоже на ключ", () => {
  it.each([
    ["CLOUDFLARE_API_TOKEN", () => `cfut_${rnd(40)}`], ["ANTHROPIC_API_KEY", () => `sk-ant-oat01-${rnd(60)}`], ["OPENAI_API_KEY", () => `sk-proj-${rnd(48)}`], ["STRIPE_API_KEY", () => `sk_live_${rnd(24)}`],
    ["GH_TOKEN", () => `ghp_${rnd(36)}`], ["AWS_ACCESS_KEY_ID", () => `AKIA${rnd(16).toUpperCase()}`], ["GOOGLE_API_KEY", () => `AIza${rnd(35)}`], ["GOOGLE_CLIENT_SECRET", () => `GOCSPX-${rnd(28)}`],
    ["GOOGLE_REFRESH_TOKEN", () => `1//0${rnd(60)}`], ["SLACK_TOKEN", () => `xoxb-${rnd(40)}`], ["SECRET", () => rnd(40)], ["SECRET", () => `${rnd(43)}#${rnd(43)}`],
    ["PRIVATE_KEY", () => `-----BEGIN OPENSSH PRIVATE KEY-----\n${rnd(64)}\n${rnd(30)}/+==\n-----END OPENSSH PRIVATE KEY-----`],
  ])("%s", (name, make) => {
    const key = make(), got: Array<{ name: string; value: string }> = [];
    for (const text of [key, `вот ключ: ${key}, положи`, `KEY=${key}`, `\`${key}\``, `«${key}».`, `держи ${key}.`, `первый:\n${key}\nположи`]) {
      expect(unkeyed(text, (k) => (got.push(k), "•"))).toBe(text.replace(key, "•"));
      expect(got.pop()).toMatchObject({ name, value: key });
    }
  });

  it("код из адреса возврата после входа — только он, адрес остаётся", () => {
    const code = rnd(80);
    expect(unkeyed(`http://localhost:1455/callback?code=${code}&state=${rnd(43)}`, () => "•")).toMatch(/^http:\/\/localhost:1455\/callback\?code=•&state=\w{43}$/);
  });

  it("обычные длинные слова не тронуты: адреса, хэши, пути, имена", () => {
    const many = (n: number, make: (i: number) => string) => Array.from({ length: n }, (_, i) => make(i));
    const sri = () => `sha512-${randomBytes(64).toString("base64")}`;
    const words = [
      ...many(20, () => hex("sha1")), ...many(20, () => hex("sha256")), ...many(10, () => `sha256:${hex("sha256")}`), ...many(20, sri), ...many(10, () => `t-${randomUUID()}`),
      ...many(20, () => `https://dash.example.com/Profile/API-Tokens/${rnd(44)}`), ...many(20, () => `https://auth.example.com/o/authorize?state=${rnd(43)}&code_challenge=${rnd(43)}`),
      ...many(15, (i) => `/home/User${i}/Projects2026/${rnd(20)}/node_modules/@scope/Package.${i}.min.js`), ...many(15, () => `C:\\Users\\Admin2025\\AppData\\Local\\${rnd(40)}`),
      ...many(15, (i) => `Screenshot_2026-12-24-${10 + i}-30-55-Chrome.Beta.png`), ...many(15, () => `AAAAC3NzaC1lZDI1NTE5AAAAI${rnd(43)}`), ...many(10, () => `${rnd(30)}@${rnd(20)}.iam.gserviceaccount.com`),
      ...many(10, (i) => `testUserLoginWithOAuth2AndSessionRefreshAfterReconnect${i}`),
    ];
    expect(words).toHaveLength(200);
    expect(words.filter((w) => found(`смотри ${w}, это он`).length)).toEqual([]);
  });

  it("блок base64 — сертификат, картинка, вывод команды — не ключи; два ключа, каждый своей строкой, — ключи", () => {
    const rows = (width: number) => randomBytes(3_000).toString("base64").replace(new RegExp(`(.{${width}})`, "g"), "$1\n");
    for (const block of [rows(64), rows(76), rows(76).replaceAll("\n", "\r\n")]) expect(found(`вот сертификат:\n${block}\nпроверь`)).toEqual([]);
    const two = [rnd(48), rnd(48)];
    expect(found(`ключи:\n${two.join("\n")}\nположи`)).toEqual(two);
  });

  // чьё: приёмка 24 дек. 2026 — прежнее правило держало Host 43 секунды на таком сообщении, и связь машины рвалась
  it("вставленные данные в сотни тысяч знаков Host не держат", () => {
    const data = randomBytes(300_000).toString("base64"), sha = hex("sha1"), key = rnd(48), started = performance.now();
    const texts = [`data:image/png;base64,${data} коммит ${sha}`, data.replace(/[+/]/g, "-"), data.replace(/(.{76})/g, "$1\n"), `строка журнала ${sha} путь a/b/c.ts\n`.repeat(8_000), "-----BEGIN PRIVATE KEY-----\n".repeat(10_000)];
    for (const text of texts) expect(found(`${text} ${key}`)).toEqual([key]);
    // запас — на занятую машину: само правило проходит всё это за десятки миллисекунд
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  it("один ключ дважды в сейф не кладут; без ключа сейф не зовут", async () => {
    const key = rnd(48), puts: string[] = [], put = async (k: { value: string }) => (puts.push(k.value), "secret");
    expect(await sealed(`${key} и ещё раз ${key}`, put)).toBe("[ключ — в сейфе: secret] и ещё раз [ключ — в сейфе: secret]");
    expect(await sealed("просто слова", put)).toBe("просто слова");
    expect(puts).toEqual([key]);
  });
});

describe("слова человека сессии", () => {
  let st: Stand;
  afterEach(() => st.stop());
  const CS = "site@laptop", PULT = "pult~yuri@example.com";
  /** Что легло в сейф и от чьего имени. */
  let puts: Array<{ as?: string; values: Record<string, string>; name?: string; vars: object; about: string }> = [];
  const safe = () => {
    puts = [];
    st.services.handlers["secret.put"] = (f, as) => (puts.push({ ...(f as never as (typeof puts)[number]), as }), { name: "cloudflare-api-token" });
  };
  /** Есть ли слово хоть в одном файле машины: базе, журнале, памяти. Процессам и зрителям — тем же вопросом. */
  const leaked = (key: string): string[] => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() && statSync(join(dir, e.name)).size ? [join(dir, e.name)] : []));
    const heard = { процесс: st.proc(CS)?.inputs, соединение: st.link.of("session.events"), картина: st.link.rows(CS), разговор: st.talk() };
    return [...walk(st.home).filter((f) => readFileSync(f).includes(key)), ...Object.entries(heard).filter(([, v]) => JSON.stringify(v ?? "").includes(key)).map(([k]) => k)];
  };
  async function begin(): Promise<Awaited<ReturnType<Stand["open"]>>> {
    st = await stand({ modules: [chat()] });
    safe();
    const x = await st.open("site", {}, PULT);
    await st.request("session.watch", { to: CS }, PULT);
    return x;
  }
  const said = (proc: { inputs: Array<{ message: { content: unknown } }> }) => JSON.stringify(proc.inputs.map((i) => i.message.content));

  it("сообщение с ключом: процессу и в разговор идёт имя, ключ — в сейф от имени сессии, на машине его нет", async () => {
    const { proc } = await begin(), key = `cfut_${rnd(40)}`;
    expect(await st.request("message", { to: CS, text: `токен ${key} для сайта` }, PULT)).toMatchObject({ ok: true });
    await st.turn(CS);
    expect(said(proc)).toContain("токен [ключ — в сейфе: cloudflare-api-token] для сайта");
    expect(puts).toMatchObject([{ as: CS, values: { CLOUDFLARE_API_TOKEN: key }, vars: { CLOUDFLARE_API_TOKEN: "Ключ" }, about: "Ключ Cloudflare: из сообщения человека" }]);
    expect(puts[0]).not.toHaveProperty("name");
    expect(leaked(key)).toEqual([]);
  });

  it("сессия занята: в очереди стоит уже имя", async () => {
    const { proc, s } = await begin(), key = rnd(52);
    await st.request("message", { to: CS, text: "работай" }, PULT);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    expect(await st.request("message", { to: CS, text: `держи ${key}` }, "telegram~yuri@example.com")).toMatchObject({ ok: true, result: { queued: true } });
    expect(JSON.stringify(s.facade(st.kernel.mods[0]!).queue())).toContain("держи [ключ — в сейфе: cloudflare-api-token]");
    expect(leaked(key)).toEqual([]);
  });

  it("свой ответ на вопрос: сессии и в отметку — имя, а сам вопрос прежний", async () => {
    const { proc } = await begin(), key = `ghp_${rnd(36)}`, question = "Какой токен взять?";
    const answered = proc.ask("AskUserQuestion", { questions: [{ question, header: "Токен", options: [{ label: "Нет" }] }] }, "q-1");
    await until(() => (st.link.rows(CS).at(-1)?.row as { ask?: unknown })?.ask, "вопрос у человека");
    expect(await st.request("answer", { to: CS, ask: "q-1", answer: { answers: { [question]: `вот ${key}` } } }, PULT)).toMatchObject({ ok: true });
    expect((await answered).updatedInput.answers).toEqual({ [question]: "вот [ключ — в сейфе: cloudflare-api-token]" });
    expect(puts).toHaveLength(1);
    expect(leaked(key)).toEqual([]);
  });

  it("форма сервера инструментов: серверу — как ввели, в отметке разговора ключа нет", async () => {
    await begin();
    const key = rnd(48), given = st.sdk.last(CS)!.options as { onElicitation: (req: object, o: { signal: AbortSignal; requestId: string }) => Promise<unknown> };
    const answered = given.onElicitation({ serverName: "почта", message: "Вход", requestedSchema: {} }, { signal: new AbortController().signal, requestId: "f-1" });
    await until(() => (st.link.rows(CS).at(-1)?.row as { ask?: unknown })?.ask, "форма у человека");
    expect(await st.request("answer", { to: CS, ask: "f-1", answer: { action: "accept", content: { token: key } } }, PULT)).toMatchObject({ ok: true });
    expect(await answered).toEqual({ action: "accept", content: { token: key } });
    expect(st.talk().at(-1)).toMatchObject({ kind: "mark", what: "answer", asked: { answer: { action: "accept", content: { token: "[ключ]" } } } });
    expect([puts, leaked(key)]).toEqual([[], []]);
  });

  it("сейф не ответил: сообщение не принято, причина словами", async () => {
    const { proc } = await begin(), key = rnd(44);
    st.services.handlers["secret.put"] = () => { throw new Error("записи молчат"); };
    const r = await st.request("message", { to: CS, text: `держи ${key}` }, PULT);
    expect(r).toMatchObject({ ok: false, why: expect.stringContaining("Сообщение не отправлено") });
    expect(JSON.stringify(r)).not.toContain(key);
    await proc.settle();
    expect([proc.inputs, leaked(key)]).toEqual([[], []]);
  });

  it("сессия вне проекта: сейфа у неё нет — человеку сказано, что сделать", async () => {
    await begin();
    st.services.handlers["secret.put"] = () => { throw new Refusal("no_project", `${CS} вне проекта: сейф есть только у проекта`); };
    expect(await st.request("message", { to: CS, text: `держи ${rnd(44)}` }, PULT)).toMatchObject({ ok: false, error: "no_project", why: expect.stringContaining("поставьте сессию в проект или уберите ключ") });
  });

  it("без ключа сейф не спрашивают; слова другой сессии не смотрят", async () => {
    const { proc } = await begin(), long = rnd(48);
    await st.request("message", { to: CS, text: "просто дело" }, PULT);
    await st.request("message", { to: CS, text: `прогон ${long}` }, "boss@desk");
    await st.settle(CS);
    expect([puts, said(proc).includes(long)]).toEqual([[], true]);
  });

  it("ключ в первой задаче новой сессии: заголовок его не несёт", async () => {
    const key = `cfut_${rnd(40)}`;
    st = await stand({ modules: [chat()] });
    safe();
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir }, prompt: `Настрой DNS, токен ${key}` }, PULT)).toMatchObject({ ok: true });
    await until(() => st.proc(CS)?.inputs.length, "задача у процесса");
    expect(st.kernel.sessions.get(CS)!.title).toBe("Настрой DNS, токен [ключ]");
    expect([puts.map((x) => x.as), leaked(key)]).toEqual([[CS], []]);
  });
});
