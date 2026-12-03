// Адрес флота страницы: сборка для выкладки не берёт его из ссылки — пропуск устройства уходит только на свой адрес.
import { redeem } from "@sb/protocol";
import { afterEach, expect, test, vi } from "vitest";

const kv = vi.hoisted(() => ({ set: [] as [string, string | null][] }));
vi.mock("./lib/kv.ts", () => ({ kvSet: async (k: string, v: string | null) => void kv.set.push([k, v]) }));

const PASS = "home:abcdef12:0123456789abcdef0123";

async function page(url: string, built: string | undefined) {
  vi.resetModules();
  kv.set.length = 0;
  if (built === undefined) vi.stubEnv("VITE_FLEET", undefined as unknown as string);
  else vi.stubEnv("VITE_FLEET", built);
  (window as any).happyDOM.setURL(url);
  const asked: { url: string; auth: string }[] = [];
  vi.stubGlobal("fetch", async (u: string, init: RequestInit) => {
    asked.push({ url: String(u), auth: (init.headers as Record<string, string>).authorization });
    return new Response("нет");
  });
  const m = await import("./api.ts");
  m.keyStore.set(PASS);
  m.connect();
  if (!m.isMock) await m.api.call(redeem, { invite: "x" }).catch(() => {});
  return { m, asked };
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); localStorage.clear(); });

test("сборка для выкладки: ?fleet= из ссылки не действует — запросы и копия для сервис-воркера идут на адрес страницы", async () => {
  const { m, asked } = await page("https://fleet.example/?fleet=https://evil.example", "origin");
  expect(m.fleetBase).toBe("https://fleet.example");
  expect(asked).toEqual([{ url: "https://fleet.example/call", auth: "Bearer " + PASS }]);
  expect(kv.set).toContainEqual(["base", "https://fleet.example"]);
  expect(JSON.stringify([asked, kv.set])).not.toContain("evil.example");
});

test("сборка без адреса (разработка): ?fleet= задаёт адрес флота", async () => {
  const { m, asked } = await page("http://localhost:4831/?fleet=http://localhost:4831", undefined);
  expect(m.fleetBase).toBe("http://localhost:4831");
  expect(asked.map((a) => a.url)).toEqual(["http://localhost:4831/call"]);
});

test("?mock — мок на сборке для выкладки: адреса флота нет, копии адреса нет", async () => {
  const { m, asked } = await page("https://fleet.example/?mock", "origin");
  expect(m.isMock).toBe(true);
  expect(asked).toEqual([]);
  expect(kv.set).toContainEqual(["base", null]);
});
