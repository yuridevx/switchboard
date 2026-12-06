// Посев пулов при переходе на «ресурс только через проект»: node tools/fleet/pools-seed.mjs <флот> <устройство> [имя пула]
// Запускается один раз на флот, сразу после запуска выкладки сборки с пулами (SB2_ENV=prod — прод): ждёт, пока службы флота начнут
// принимать keys.pool, и переносит нынешние подключения на новые записи:
//   — пул (по умолчанию «план») из аккаунтов, стоящих в плане подписок; в плане никого — пула нет;
//   — пул «прочие» из аккаунтов остальных видов (ChatGPT, Antigravity): план вёл только аккаунты Claude, и сессии других видов
//     в проектах на плане брали любой аккаунт своего вида — без этого пула они остались бы без аккаунта;
//   — проектам, подключённым к плану целиком, — оба пула;
//   — остальным проектам флота без записи — все ресурсы;
//   — проекты, подключённые к названным аккаунтам, не трогает и называет: их прежняя запись действует, пулы им раскладывает человек.
// В конце печатает сессии без проекта: аккаунта они больше не получают — список владельцу.
// Повторный запуск ничего не ломает: пул записывается заново тем же составом, проекты с новой записью пропускаются.
import { httpTransport, isAccount, newId } from "@sb/protocol";
import { fleetEnv, pass } from "../dev.mjs";

const [fleet = "test", device = "cli", POOL = "план"] = process.argv.slice(2);
const REST = "прочие";
/** Сколько ждать сборку с пулами и как часто спрашивать. */
const WAIT_MS = 30 * 60_000, EVERY_MS = 15_000;

const transport = httpTransport({ base: fleetEnv.SB2_BASE, key: pass(fleet, device) });
const call = (type, fields = {}) => transport.call({ ...fields, type, id: newId("r") });
const must = async (type, fields) => {
  const r = await call(type, fields);
  if (!r.ok) throw new Error(`${type}: ${r.error} ${r.why ?? ""}`);
  return r.result;
};

const { keys, routes = [] } = await must("keys.list");
const led = keys.filter((k) => k.strategy).map((k) => k.name);
const planned = routes.filter((r) => r.strategy && !r.all && !r.pools);
if (!led.length && planned.length) throw new Error(`в плане подписок нет ни одного аккаунта, а к плану подключены проекты: ${planned.map((r) => r.project).join(", ")}`);

// сборка с пулами выложена — keys.pool принят; прежняя сборка отвечает unknown_request. Проба — удаление пула, которого нет: ничего не меняет
const until = Date.now() + WAIT_MS;
for (;;) {
  const r = await call("keys.pool", { name: `seed-${newId("p")}`, drop: true });
  if (r.ok) break;
  if (r.error !== "unknown_request") throw new Error(`keys.pool: ${r.error} ${r.why ?? ""}`);
  if (Date.now() > until) throw new Error(`службы флота ${fleet} не приняли keys.pool за ${WAIT_MS / 60_000} мин: сборка с пулами не выложена`);
  console.log("жду сборку с пулами: keys.pool ещё не принят");
  await new Promise((done) => setTimeout(done, EVERY_MS));
}
if (led.length) (await must("keys.pool", { name: POOL, accounts: led }), console.log(`пул «${POOL}»: ${led.join(", ")}`));
else console.log("в плане подписок аккаунтов нет: пул не заведён");
const rest = keys.filter((k) => isAccount(k.protocol) && k.protocol !== "claude").map((k) => k.name);
if (rest.length) (await must("keys.pool", { name: REST, accounts: rest }), console.log(`пул «${REST}»: ${rest.join(", ")}`));
const given = [...(led.length ? [POOL] : []), ...(rest.length ? [REST] : [])];

const { projects } = await must("people.list");
const fresh = (r) => r.all || r.pools;
for (const p of projects) {
  const r = routes.find((x) => x.project === p.id);
  if (r && fresh(r)) console.log(`${p.id} (${p.name}): запись уже новая — пропущен`);
  else if (r?.strategy) (await must("keys.route", { project: p.id, pools: given }), console.log(`${p.id} (${p.name}): был на плане целиком — пулы ${given.join(", ")}`));
  else if (r) console.log(`${p.id} (${p.name}): подключён к аккаунтам ${r.accounts.join(", ")} — не тронут, пулы раскладывает человек`);
  else (await must("keys.route", { project: p.id, all: true }), console.log(`${p.id} (${p.name}): записи не было — все ресурсы`));
}
// запись проекта, которого у флота уже нет
for (const r of routes.filter((x) => !projects.some((p) => p.id === x.project))) console.log(`${r.project}: запись есть, проекта у флота нет — не тронута`);

const { sessions } = await must("fleet.list", { full: true });
const free = sessions.filter((s) => !s.spec?.project && s.state !== "stopped" && s.state !== "failed" && isAccount(s.spec?.key));
console.log(free.length ? `\nсессии на аккаунтах без проекта — аккаунта не получат (${free.length}):\n${free.map((s) => `  ${s.callsign} · ${s.spec.key} · ${s.spec.model ?? ""}`).join("\n")}` : "\nсессий на аккаунтах без проекта нет");
