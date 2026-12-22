// @vitest-environment node
import { expect, test } from "vitest";
import worker from "./worker.ts";

/** Ответ Worker'а и то, что дошло до служб. */
async function ask(path: string, init?: RequestInit) {
  const services: Request[] = [];
  const req = new Request("https://web2.test" + path, init);
  const res = await worker.fetch(req, { SERVICES: { fetch: async (r) => (services.push(r), new Response("служба")) } });
  return { req, res, services };
}

test("запрос, сокеты и здоровье уходят службам тем же запросом", async () => {
  for (const [path, init] of [["/call", { method: "POST", body: "{}" }], ["/health"], ["/f/test", { headers: { upgrade: "websocket" } }], ["/m/test/laptop", { headers: { upgrade: "websocket" } }]] as [string, RequestInit?][]) {
    const r = await ask(path, init);
    expect(r.services.length, path).toBe(1);
    expect(r.services[0], path).toBe(r.req);
    expect(await r.res.text(), path).toBe("служба");
  }
});

test("файла нет и входы, которые странице не нужны, — 404, к службам не идут", async () => {
  for (const path of ["/assets/index-old.js", "/mcp", "/telegram/test", "/h/test/x", "/healthz", "/call/x"]) {
    const r = await ask(path);
    expect(r.res.status, path).toBe(404);
    expect(r.services, path).toEqual([]);
  }
});
