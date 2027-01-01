// Настоящий Claude Code закреплённой версии: сервер инструментов из настроек машины соединение берёт и молчит — первый ход начинается без него.
// чьё: w1734 — факт рабочего флота 20 дек. 2026 – 1 янв. 2027: 807 запусков из 863 на одной машине ждали такие серверы по 30 с.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo, createServer as tcp, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import { expect, it } from "vitest";
import { SERVERS_WAIT } from "../src/core/engine/claude.ts";

const up = async (s: Server): Promise<string> => (await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)), `http://127.0.0.1:${(s.address() as AddressInfo).port}`);

it("молчащий сервер из настроек первый ход не держит: к его началу он ещё подключается, а сервер флота уже на месте", async () => {
  const held: Socket[] = [], mute = tcp((c) => void held.push(c.on("error", () => {})));
  const fleet = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d)).on("end", () => {
      const m = raw ? JSON.parse(raw) : {};
      if (m.id === undefined) return void res.writeHead(req.method === "POST" ? 202 : 405).end();
      const result = m.method === "initialize" ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fleet", version: "1" } } : { tools: [] };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
    });
  });
  const home = mkdtempSync(join(tmpdir(), "sb2-wait-")), conf = join(home, "claude");
  mkdirSync(conf);
  writeFileSync(join(conf, ".claude.json"), JSON.stringify({ mcpServers: { mute: { type: "http", url: `${await up(mute)}/mcp` } } }));
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|MCP)/.test(k)));
  const env = { ...own, ...SERVERS_WAIT, CLAUDE_CONFIG_DIR: conf, ANTHROPIC_BASE_URL: "http://127.0.0.1:1", CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-stand", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_UPDATES: "1" };
  // конца процесса тест ждёт сам: Windows не отдаёт папку, пока жив тот, чья она рабочая
  let over: Promise<unknown> = Promise.resolve();
  const hold: NonNullable<Options["spawnClaudeCodeProcess"]> = ({ command, args, signal, ...o }) => {
    const proc = spawn(command, args, { ...o, signal, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    over = once(proc.on("error", () => {}), "close");
    return proc;
  };
  const q = query({ prompt: "привет", options: { spawnClaudeCodeProcess: hold, cwd: home, model: "claude-opus-4-8", env, mcpServersDelivery: "initialize", mcpServers: { fleet: { type: "http", url: `${await up(fleet)}/mcp` } } } });
  try {
    for await (const m of q)
      if (m.type === "system" && m.subtype === "init") {
        expect(Object.fromEntries(m.mcp_servers.map((x) => [x.name, x.status]))).toEqual({ mute: "pending", fleet: "connected" });
        return;
      }
    expect.fail("процесс кончился, не начав хода");
  } finally {
    q.close();
    await over;
    for (const c of held) c.destroy();
    fleet.closeAllConnections();
    for (const s of [mute, fleet]) s.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}, 60_000);
