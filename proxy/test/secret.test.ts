// Секрет сессии: номер и подпись посредника. Источник свойств — дизайн «Посредник и ключи», блок «Секрет сессии», и условия совета 3 дек.
// (Neon, Fable: до первого снимка отказ временный).
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { logger, PROXY_DOOR, proxySecret, proxySessions } from "@sb/protocol";
import { ROOT_FILE, start } from "../src/proxy.ts";
import { ROOT_BYTES, StartError } from "../src/secret.ts";
import { FakeHost } from "../stand/index.ts";
import { answer, live, mcp, S1, S2, session, up } from "./kit.ts";

/** Кому открыт файл на Windows: строки списка доступа. */
function aclOf(file: string): string[] {
  const out = execFileSync("icacls", [file], { encoding: "utf8" });
  return [...out.matchAll(/(\S[^\r\n]*?):\(/g)].map((m) => m[1]!.replace(file, "").trim());
}

describe("секрет сессии", () => {
  it("верный секрет пускает: вызов дошёл до сервера инструментов", async () => {
    const { s, secret } = await live();
    const res = mcp(s, secret);
    await answer(s);
    expect((await res).status).toBe(200);
    // секрет несёт номер сессии: чей он, видно из него самого
    expect(secret.startsWith(`${S1}.`)).toBe(true);
  });

  it("чужой номер с подписью другого номера не пускает: окончательный отказ, сервер инструментов запроса не видел", async () => {
    const { s, secret } = await live([session(S1, "site@laptop"), session(S2, "other@laptop")]);
    const forged = `${S2}.${secret.slice(secret.lastIndexOf(".") + 1)}`;
    for (const given of [forged, "", `${S1}.`, secret.slice(0, -1)]) {
      const res = await mcp(s, given);
      expect([given, res.status, res.headers.get("retry-after")]).toEqual([given, 403, null]);
    }
    expect(s.tools.seen).toHaveLength(0);
  });

  it("после перезапуска посредника секрет того же номера тот же, порт двери — прежний", async () => {
    const { s, secret } = await live();
    const door = s.proxy.door;
    // чьё: факт — порт двери, взятый из временных портов ОС, при подмене сборки занимала другая программа, и посредник не вставал
    expect(Number(new URL(door).port)).toBeGreaterThanOrEqual(20_000);
    expect(Number(new URL(door).port)).toBeLessThan(30_000);
    // порт двери занят — прежним посредником: второй на той же папке не стартует и называет причину
    await expect(start({ data: s.data, base: s.tools.base, pass: () => "", clock: s.clock, log: logger("proxy", () => {}) })).rejects.toThrow(/порт двери \d+ на 127\.0\.0\.1 не открыть: занят/);
    await s.restart();
    const host = await FakeHost.open(s.data);
    expect((await host.call(proxySecret, { who: S1 })).secret).toBe(secret);
    expect(s.proxy.door).toBe(door);
  });

  it("корень короче 32 байт: посредник не стартует, называет причину и файл не трогает", async () => {
    const s = await up();
    await s.proxy.stop("тест");
    const file = join(s.data, ROOT_FILE);
    writeFileSync(file, "00ff");
    const again = start({ data: s.data, base: s.tools.base, pass: () => "", clock: s.clock, log: logger("proxy", () => {}) });
    await expect(again).rejects.toThrow(StartError);
    await expect(again).rejects.toThrow(`2 байт вместо ${ROOT_BYTES}`);
    expect(readFileSync(file, "utf8")).toBe("00ff");
  });

  it("сессии нет в снимке: окончательный отказ", async () => {
    const { s, host } = await live();
    const res = await mcp(s, (await host.call(proxySecret, { who: S2 })).secret);
    expect([res.status, res.headers.get("retry-after")]).toEqual([403, null]);
    expect(((await res.json()) as { error: { type: string } }).error.type).toBe("unknown_session");
  });

  it("до первого снимка верный секрет получает временный отказ, неверный — окончательный; после снимка тот же секрет пускает", async () => {
    const s = await up();
    const host = await FakeHost.open(s.data);
    const { secret } = await host.call(proxySecret, { who: S1 });
    const early = await mcp(s, secret);
    expect([early.status, early.headers.get("retry-after")]).toEqual([503, "1"]);
    expect((await mcp(s, `${S1}.bad`)).status).toBe(403);
    await host.call(proxySessions, { sessions: [session(S1, "site@laptop")] });
    const res = mcp(s, secret);
    await answer(s);
    expect((await res).status).toBe(200);
  });

  // чьё: факт опыта 4 дек. — claude при каждом старте процесса шлёт HEAD /api/hello без секрета и без номера сессии (тикет pmx6r0757-274)
  it("проверка связи claude: HEAD /api/hello без секрета — 200 без тела, строк журнала 0, провайдер и сервер инструментов запроса не видели; другой метод и другой путь без секрета — отказ со строкой, где метод и путь", async () => {
    const { s } = await live();
    // строки двери: остальной журнал посредника — чтение лестницы и правил — идёт своим ходом
    const doors = () => s.journal.filter((l) => l.msg === "door");
    const hello = await fetch(`${s.proxy.door}/api/hello`, { method: "HEAD" });
    expect([hello.status, await hello.text()]).toEqual([200, ""]);
    expect(doors()).toEqual([]);
    for (const [method, path] of [["GET", "/api/hello"], ["HEAD", "/v1/messages"], ["HEAD", "/api/hello?x=1"]] as const) {
      expect((await fetch(s.proxy.door + path, { method })).status).toBe(403);
      expect(doors().at(-1)).toMatchObject({ word: "unknown_session", method, path });
    }
    expect(doors()).toHaveLength(3);
    expect([s.provider.seen, s.tools.seen]).toEqual([[], []]);
  });

  it("корень секретов и файл двери открыты только владельцу", async () => {
    const s = await up();
    for (const file of [join(s.data, ROOT_FILE), join(s.data, PROXY_DOOR)]) {
      if (process.platform === "win32") expect(aclOf(file).map((who) => who.toLowerCase())).toEqual([execFileSync("whoami", { encoding: "utf8" }).trim().toLowerCase()]);
      else expect(statSync(file).mode & 0o777).toBe(0o600);
    }
  });
});
