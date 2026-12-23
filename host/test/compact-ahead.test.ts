// Настоящий Claude Code закреплённой версии и поддельный провайдер: разговор сжимается раньше предела окна у имени, которого программа не знает, —
// так для неё выглядит каждая модель, вышедшая позже её выпуска. Размер разговора называет провайдер; сам разговор короткий.
// чьё: слово владельца 23 дек. 2026 (pmx6r0757-w989) — «prompt is too long: 1000250 tokens > 1000000 maximum»; факт — 101 такой отказ за двое суток у
// Opus 5.6, вышедшей позже программы, и ни одного у прежних.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { expect, it } from "vitest";
import { COMPACT_ASK } from "@sb/protocol";
import { compactHooks, procModel, strange } from "../src/core/engine/claude.ts";
import { troubles } from "../src/core/engine/troubles.ts";
import { launchEnv } from "../src/modules/model/pair.ts";

/** Ходы, у которых провайдер назвал такие размеры разговора. calls — вызовы по порядку: размер либо «сводка»; later — сочла ли программа модель незнакомой. */
async function run(model: string, window: number, sizes: number[], compact?: number): Promise<{ calls: Array<number | "сводка">; later: boolean; asked: string[]; summed: string[]; told: string[] }> {
  const asked: string[] = [], summed: string[] = [], told: string[] = [];
  const seen: Array<number | "сводка"> = [], home = mkdtempSync(join(tmpdir(), "sb2-ahead-"));
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d)).on("end", () => {
      const json = (o: object) => void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(o));
      if (!req.url!.startsWith("/v1/messages")) return void res.writeHead(404).end("{}");
      if (req.url!.includes("count_tokens")) return json({ input_tokens: 1000 });
      const body = JSON.parse(raw), sums = /<summary>/.test(JSON.stringify(body.messages.at(-1))), size = sums ? 5000 : body.tools?.length ? sizes[Math.min(seen.filter((x) => x !== "сводка").length, sizes.length - 1)]! : 500;
      if (sums) asked.push(JSON.stringify(body.messages.at(-1)));
      if (sums || body.tools?.length) seen.push(sums ? "сводка" : size);
      const answer = { id: `msg_${seen.length}`, type: "message", role: "assistant", model: body.model, stop_sequence: null }, text = sums ? "<summary>кратко</summary>" : "ок", usage = { input_tokens: size, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 };
      if (!body.stream) return json({ ...answer, content: [{ type: "text", text }], stop_reason: "end_turn", usage });
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const e of [
        { type: "message_start", message: { ...answer, content: [], stop_reason: null, usage } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }, { type: "message_stop" },
      ]) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  let next = () => {};
  const input = (async function* (): AsyncGenerator<SDKUserMessage> {
    for (const i of [...sizes, 0].keys()) {
      yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: `ход ${i}` } };
      await new Promise<void>((r) => (next = r));
    }
  })();
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/.test(k)));
  try {
    const env = { ...own, ...launchEnv({ key: "claude", model, protocol: "claude", window }, compact), CLAUDE_CONFIG_DIR: join(home, "claude"), ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-stand", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_UPDATES: "1" };
    const q = query({ prompt: input, options: { cwd: home, model: procModel(model, window), settingSources: [], env, hooks: compactHooks((x) => void summed.push(x)) } }), later = strange(await q.initializationResult(), procModel(model, window));
    for await (const m of q) {
      told.push(...troubles(m).map((l) => `${l.level} ${l.msg}`));
      if (m.type === "result") next();
    }
    return { calls: seen, later, asked, summed, told };
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}

it.each([["окно в миллион", 1_000_000, 970_000], ["окно в 200 тысяч", 200_000, 170_000]])("модель, вышедшая позже программы, %s: разговор сжат до предела — следующий вызов уходит уже после сводки", async (_name, window, size) => {
  const { calls, later } = await run("claude-later-9-9", window, [20_000, size]);
  expect(calls.slice(0, 3)).toEqual([20_000, size, "сводка"]);
  expect(later).toBe(true);
});

// чьё: решение code-chief 24 дек. (pmx6r0757-w1104) — порог называет проект, первым sbdev: 400 тысяч
it.each([["знакомая", "claude-opus-4-8", 1_000_000, 370_000], ["вышла позже программы", "claude-later-9-9", 1_000_000, 370_000], ["окно уже проектного", "claude-later-9-9", 200_000, 170_000]])("проект назвал окно в 400 тысяч, модель — %s: разговор сжат по меньшему из окон", async (_name, model, window, size) => {
  expect((await run(model, window, [20_000, size], 400_000)).calls.slice(0, 3)).toEqual([20_000, size, "сводка"]);
});

it("прежняя модель, которую программа знает, незнакомой не названа", async () => {
  expect(await run("claude-opus-4-8", 1_000_000, [20_000])).toMatchObject({ later: false });
});

// чьё: проба 23 дек. 2026 (pmx6r0757-w1067) — с указанием, что удержать, сессия после трёх сжатий верно отвечает на 65 % вопросов вместо 50
it("сжатие само по себе: указание, что удержать, стоит в просьбе о сводке целиком и один раз, сводка доходит, бед в ленте нет", async () => {
  const { asked, summed, told } = await run("claude-opus-4-8", 200_000, [20_000, 170_000]);
  expect(asked).toHaveLength(1);
  expect(asked[0]!.split(JSON.stringify(COMPACT_ASK).slice(1, -1))).toHaveLength(2);
  expect(summed).toEqual([expect.stringContaining("кратко")]);
  expect(told).toEqual([]);
});
