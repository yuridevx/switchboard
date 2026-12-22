// Проверка второй страницы после её выкладки: node tools/deploy/web2.mjs <флот> [устройство] [адрес]
// Запускает CI (.github/workflows/deploy-web2.yml). Адрес не назван — Worker sb2-web2 рядом со службами флота на workers.dev.
// Проверяет то, чего тест Worker'а не видит: на адресе стоит собранная страница, а запрос и сокет через него доходят до служб флота.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { httpTransport, newId, within } from "@sb/protocol";
import { fleetEnv, pass } from "../dev.mjs";
import { settleWait } from "./settle.mjs";

const STEP_MS = 30_000; // предел одного запроса и подъёма сокета
const [fleet, device = "ci", named] = process.argv.slice(2);
if (!fleet) throw new Error("нужно: <флот> [устройство] [адрес]");
const base = named ?? fleetEnv.SB2_BASE.replace("//sb2-services.", "//sb2-web2.");
if (base === fleetEnv.SB2_BASE) throw new Error("адрес служб флота — не sb2-services на workers.dev: назовите адрес второй страницы");

const get = (p) => fetch(base + p, { signal: AbortSignal.timeout(STEP_MS) });
const must = (ok, what) => {
  if (!ok) throw new Error("не так: " + what);
  console.log("✓ " + what);
};
const print = (text) => crypto.createHash("sha256").update(text).digest("hex");

const html = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web2/dist/index.html"), "utf8");
const page = async () => {
  const r = await get("/").catch(() => undefined);
  return r?.ok ? print(await r.text()) : undefined;
};
console.log(`✓ страница: стоит эта сборка, устоялась за ${await settleWait(page, print(html))} залпов`);

const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
const js = await get(script);
must(js.ok && js.headers.get("content-type")?.includes("javascript"), "скрипт страницы: отдан скриптом");
must((await get("/assets/none.js")).status === 404, "файла под /assets/ нет: 404");
must((await (await get("/health")).json()).part === "services", "/health: отвечает служба");

const ask = (key) => httpTransport({ base, key }).call({ type: "fleet.list", id: newId("r"), trace: newId("t") });
const no = await ask("");
must(!no.ok && no.error === "bad_key", `запрос без пропуска: отказ кадром (${no.error})`);
const yes = await ask(pass(fleet, device));
must(yes.ok, `запрос с пропуском: ответ флота${yes.ok ? "" : ` — ${yes.error} ${yes.why ?? ""}`}`);

let link;
const open = new Promise((done, fail) => {
  link = httpTransport({ base, key: pass(fleet, device) }).open("page", { onFrame: () => {}, onState: (s, why) => (s === "open" ? done() : s === "stopped" && fail(new Error(`сокет страницы: флот отказал — ${why}`))) });
});
await within(open, STEP_MS, "сокет страницы молчит").finally(() => link.close());
must(true, "сокет страницы: флот принял соединение и ответил кадром");

if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Вторая страница · флот ${fleet}\n\n${base}\n`);
