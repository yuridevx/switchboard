// Ключ в словах человека: что на него похоже, а что нет. Правило одно на разговор (Host) и тикеты (службы).
// чьё: слово владельца 24 дек. 2026 — «сейфовое хранилище и передача секретов»; дизайн — запись памяти «Дизайн: сейф секретов», «Ключ, пришедший сообщением».
// Ключи здесь случайные на прогон: настоящих и похожих на настоящие в файле нет.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sealed, unkeyed } from "./keyish.ts";

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** Случайное слово; строчная, заглавная и цифры в нём есть всегда. */
const rnd = (n: number): string => [...randomBytes(n)].map((b, i) => (i < 6 ? "aZ0918"[i] : ABC[b % ABC.length])).join("");
const hex = (kind: string) => createHash(kind).update(randomBytes(8)).digest("hex");
const found = (text: string): string[] => { const out: string[] = []; unkeyed(text, (k) => (out.push(k.value), "")); return out; };

describe("похоже на ключ", () => {
  it.each([
    ["CLOUDFLARE_API_TOKEN", () => `cfut_${rnd(40)}`], ["ANTHROPIC_API_KEY", () => `sk-ant-oat01-${rnd(60)}`], ["OPENAI_API_KEY", () => `sk-proj-${rnd(48)}`], ["STRIPE_API_KEY", () => `sk_live_${rnd(24)}`],
    ["GH_TOKEN", () => `ghp_${rnd(36)}`], ["AWS_ACCESS_KEY_ID", () => `AKIA${rnd(16).toUpperCase()}`], ["GOOGLE_API_KEY", () => `AIza${rnd(35)}`], ["GOOGLE_CLIENT_SECRET", () => `GOCSPX-${rnd(28)}`],
    ["GOOGLE_REFRESH_TOKEN", () => `1//0${rnd(60)}`], ["GOOGLE_AUTH_CODE", () => `4/0A${rnd(69)}`], ["GOOGLE_AUTH_CODE", () => `4/1A${rnd(69)}`], ["SLACK_TOKEN", () => `xoxb-${rnd(40)}`], ["SECRET", () => rnd(40)], ["SECRET", () => `${rnd(43)}#${rnd(43)}`],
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
      ...many(5, (i) => `4/1April-release-notes-${i}`), ...many(5, () => `objects/4/0A${hex("sha1").slice(4)}`),
      ...many(10, (i) => `testUserLoginWithOAuth2AndSessionRefreshAfterReconnect${i}`),
    ];
    expect(words).toHaveLength(210);
    expect(words.filter((w) => found(`смотри ${w}, это он`).length)).toEqual([]);
  });

  it("блок base64 — сертификат, картинка, вывод команды — не ключи; два ключа, каждый своей строкой, — ключи", () => {
    const rows = (width: number) => randomBytes(3_000).toString("base64").replace(new RegExp(`(.{${width}})`, "g"), "$1\n");
    for (const block of [rows(64), rows(76), rows(76).replaceAll("\n", "\r\n")]) expect(found(`вот сертификат:\n${block}\nпроверь`)).toEqual([]);
    const two = [rnd(48), rnd(48)];
    expect(found(`ключи:\n${two.join("\n")}\nположи`)).toEqual(two);
  });

  // чьё: приёмка 24 дек. 2026 — прежнее правило держало Host 43 секунды на таком сообщении, и связь машины рвалась
  it("вставленные данные в сотни тысяч знаков никого не держат", () => {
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
