// Эталон скриптов командной строки: длинный ответ доходит до читателя целиком. Флот — поддельный, на этом компьютере.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Длиннее любого буфера канала: process.exit отдавал из него первые десятки килобайт. */
const LONG = "д".repeat(300_000) + "конец";
const AT = 1_700_000_000_000;
const dev = fs.mkdtempSync(path.join(os.tmpdir(), "sb2-cli-")), mark = path.join(dev, "v2-box-comments.at");
let server;

before(async () => {
  server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const asked = JSON.parse(body);
    const events = [{ at: AT, who: "~a@box.test", data: { comments: [{ text: LONG, where: { hash: "#", selector: "p", element: "<p>", w: 1, h: 1, theme: "light", agent: "a" } }] } }];
    res.end(JSON.stringify(req.url === "/mcp" ? { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: LONG }] } } : { type: "reply", id: asked.id, ok: true, result: { text: LONG, events } }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  fs.writeFileSync(path.join(dev, "v2-fleet.env"), `SB2_BASE=http://127.0.0.1:${server.address().port}\n`);
  fs.writeFileSync(path.join(dev, "v2-box-cli.pass"), "box:cli:secret\n");
});
after(() => (server.close(), server.closeAllConnections(), fs.rmSync(dev, { recursive: true, force: true })));

/** Скрипт дочерним процессом: код выхода и всё, что дошло по каналу; deaf — читатель ушёл сразу. */
const run = (file, args, deaf = false) => new Promise((done) => {
  const child = spawn(process.execPath, [path.join(here, file), "box", "cli", ...args], { env: { ...process.env, SB2_DEV: dev, SB2_ENV: "" }, stdio: ["ignore", "pipe", "ignore"] });
  const got = [];
  if (deaf) child.stdout.destroy();
  else child.stdout.on("data", (d) => got.push(d));
  child.on("close", (code) => done({ code, text: Buffer.concat(got).toString("utf8") }));
});

// чьё: факт 22 дек. (тикет pmx6r0757-w540) — ответ fleet.list доходил обрезком на 7 559 знаках: process.exit не ждёт записи в канал
for (const [file, args] of [["call.ts", ["fleet.list"]], ["mcp.mjs", ["fleet_list"]], ["comments.ts", []]])
  test(`${file}: ответ длиннее буфера канала доходит целиком`, async () => {
    fs.rmSync(mark, { force: true });
    const { code, text } = await run(file, args);
    assert.equal(code, 0);
    assert.ok(text.includes(LONG), `дошло знаков: ${text.length}`);
  });

test("comments.ts: замечания отмечены прочитанными, только когда ушли читателю", async () => {
  fs.rmSync(mark, { force: true });
  assert.notEqual((await run("comments.ts", [], true)).code, 0);
  assert.ok(!fs.existsSync(mark));
  assert.equal((await run("comments.ts", [])).code, 0);
  assert.equal(fs.readFileSync(mark, "utf8"), String(AT));
});
