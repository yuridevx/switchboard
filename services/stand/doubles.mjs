// Двойники для теста выхода службы через прокси аккаунта: прокси SOCKS5 (тот же, что у флота в коробке), провайдер без защиты и счёт
// соединений. Поднимаются до тестов вне рабочей среды: тест в ней получает адреса и спрашивает счёт запросом.
import http from "node:http";
import net from "node:net";
import { serve as socks } from "../../tools/box/socks.mjs";

const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));

export default async function setup(project) {
  let via = 0, direct = 0, issued = 0;
  /** запросы, дошедшие до провайдера: путь и чем назвался клиент */
  const asked = [];
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  // ответы серверов входа и каталогов провайдеров — по путям, которыми к ним ходит служба ключей: обмен ChatGPT (токен со сроком внутри,
  // два часа), обмен Google, каталог Antigravity, каталог Claude
  const canned = {
    "/oauth/token": () => ({ access_token: `h.${b64({ exp: Math.floor(Date.now() / 1000) + 7200 })}.t${++issued}`, refresh_token: `rt-${issued}` }),
    "/token": () => ({ access_token: `g-${++issued}`, expires_in: 3599, token_type: "Bearer" }),
    "/v1internal:fetchAvailableModels": () => ({ models: { "gemini-3-pro": { displayName: "Gemini 3 Pro", maxTokens: 1048576, modelProvider: "MODEL_PROVIDER_GOOGLE" } }, agentModelSorts: [{ groups: [{ modelIds: ["gemini-3-pro"] }] }],
      groupedModels: { "gemini-3": { displayName: "Gemini 3", supportedThinkingLevels: [{ thinkingSuffix: "pro" }], defaultThinkingSuffix: "pro" } } }),
    "/v1/models": () => ({ data: [{ id: "claude-fable-5-2", display_name: "Claude Fable 5.2", max_input_tokens: 1000000, capabilities: { effort: { supported: true, high: { supported: true } } } }] }),
  };
  // провайдер: /echo — что пришло; /chunked — тело кусками; /hang — молчит; /no — отказ 400
  const provider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      if (req.url === "/hang") return;
      // промежуточный ответ перед настоящим
      if (req.url === "/continue") res.writeContinue();
      const path = req.url.split("?")[0];
      if (canned[path]) {
        asked.push({ path, auth: req.headers.authorization ?? "" });
        const json = JSON.stringify(canned[path]());
        return void res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(json) }).end(json);
      }
      if (req.url === "/chunked") return void (res.writeHead(200, { "transfer-encoding": "chunked" }), res.write("первый·"), res.end("второй"));
      const out = JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body });
      res.writeHead(req.url === "/no" ? 400 : 200, { "content-type": "application/json", "content-length": Buffer.byteLength(out) }).end(out);
    });
  });
  provider.on("connection", () => direct++);
  const providerPort = await listen(provider);
  // порты прокси: свободные, узнаются занятием и освобождением; на втором никто не слушает
  const probe = net.createServer(), socksPort = await listen(probe), dead = net.createServer(), deadPort = await listen(dead);
  await new Promise((r) => probe.close(r));
  await new Promise((r) => dead.close(r));
  const proxy = await socks(socksPort, () => via++);
  // счёт соединений: сколько дошло до провайдера и сколько из них — через прокси
  const stats = http.createServer((_req, res) => res.end(JSON.stringify({ provider: direct, via, asked })));
  const statsPort = await listen(stats);
  project.provide("doubles", { proxy: proxy.url, dead: proxy.url.replace(`:${socksPort}`, `:${deadPort}`), provider: `http://127.0.0.1:${providerPort}`, stats: `http://127.0.0.1:${statsPort}` });
  return () => (proxy.close(), provider.close(), stats.close(), provider.closeAllConnections());
}
