// Расход Cloudflare своих Worker'ов и объектов (sb2-*) против включённого в подписку Workers Paid: node tools/cost/cloudflare.mjs [суток=7]
// Печатает восемь статей в пересчёте на месяц с долей включённого объёма, самые дорогие объекты базы по чтению строк — по данным Cloudflare —
// и самые дорогие запросы служб по полю read их строки журнала. Только чтение. Токен — из ~/.switchboard-dev/v2-cloudflare.secret или окружения
// (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN); идёт заголовком, не печатается.
// Теста нет осознанно: запускают руками, решений по нему никто сам не принимает, а подделка ответов Cloudflare сверяла бы скрипт с самим собой.
// Сменится API — отказ его словами в первой же строке.
import { cloudflareFile, readSecret } from "../dev.mjs";

const OURS = "sb2";
const days = Number(process.argv[2] ?? 7);
if (!(days > 0)) throw new Error("нужно: [суток > 0]");
const env = readSecret(cloudflareFile);
const account = env.CLOUDFLARE_ACCOUNT_ID, token = env.CLOUDFLARE_API_TOKEN;
if (!account || !token) throw new Error("нет CLOUDFLARE_ACCOUNT_ID или CLOUDFLARE_API_TOKEN: ни в ~/.switchboard-dev/v2-cloudflare.secret, ни в окружении");

const until = new Date(), since = new Date(until.getTime() - days * 864e5);
const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
const LIMIT = AbortSignal.timeout(120_000);
/** Запрос к API аккаунта: ответ или ошибка словами Cloudflare. */
async function rest(method, tail, body) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${tail}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: LIMIT });
  const j = await r.json();
  if (!j.success) throw new Error(`${tail}: ${r.status} ${(j.errors ?? []).map((e) => e.message).join("; ")}`);
  return j.result;
}
/** Запрос к аналитике: поля аккаунта за период. */
async function graph(fields, vars = {}) {
  const query = `query($acc:String!,$since:Time!,$until:Time!${Object.keys(vars).map((k) => `,$${k}:String!`).join("")}){viewer{accounts(filter:{accountTag:$acc}){${fields}}}}`;
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers, body: JSON.stringify({ query, variables: { acc: account, since: since.toISOString(), until: until.toISOString(), ...vars } }), signal: LIMIT });
  const j = await r.json();
  if (j.errors?.length) throw new Error("аналитика: " + j.errors.map((e) => e.message).join("; "));
  return j.data.viewer.accounts[0];
}
const PERIOD = "filter:{datetime_geq:$since,datetime_leq:$until}";
const sum = (list, pick) => list.reduce((n, x) => n + (pick(x) ?? 0), 0);
const ours = (name) => String(name ?? "").startsWith(OURS);

const [workers, calls, periodic, namespaces, queues, queueOps, kvSpaces, kvOps, browser] = await Promise.all([
  graph(`workersInvocationsAdaptive(limit:1000,${PERIOD}){sum{requests}dimensions{scriptName}}`),
  graph(`durableObjectsInvocationsAdaptiveGroups(limit:1000,${PERIOD}){sum{requests}dimensions{scriptName}}`),
  graph(`durableObjectsPeriodicGroups(limit:1000,${PERIOD}){sum{duration rowsRead rowsWritten}dimensions{namespaceId}}`),
  rest("GET", "/workers/durable_objects/namespaces?per_page=100"),
  rest("GET", "/queues?per_page=100"),
  graph(`queueMessageOperationsAdaptiveGroups(limit:1000,${PERIOD}){sum{billableOperations}dimensions{queueId}}`),
  rest("GET", "/storage/kv/namespaces?per_page=100"),
  graph(`kvOperationsAdaptiveGroups(limit:1000,${PERIOD}){sum{requests}dimensions{namespaceId actionType}}`),
  // чей Worker открывал браузер, Cloudflare здесь не говорит: счёт — на весь аккаунт
  graph(`browserRenderingBrowserTimeUsageAdaptiveGroups(limit:1000,${PERIOD}){sum{totalSessionDurationMs}}`),
]);
const spaces = new Map(namespaces.filter((n) => ours(n.script)).map((n) => [n.id, `${n.script} · ${n.class}`]));
const ourQueues = new Set(queues.filter((q) => ours(q.queue_name)).map((q) => q.queue_id));
const ourKv = new Set(kvSpaces.filter((n) => ours(n.title)).map((n) => n.id));
const objects = periodic.durableObjectsPeriodicGroups.filter((x) => spaces.has(x.dimensions.namespaceId));

/** Статья: что, сколько за период, сколько включено в месяц, единица и делитель для печати. */
const month = 30.44 / days;
const BILL = [
  ["чтение строк базы", sum(objects, (x) => x.sum.rowsRead), 25e9, "млрд", 1e9],
  ["запросы к объектам", sum(calls.durableObjectsInvocationsAdaptiveGroups.filter((x) => ours(x.dimensions.scriptName)), (x) => x.sum.requests), 1e6, "млн", 1e6],
  ["время объектов в памяти", sum(objects, (x) => x.sum.duration), 400e3, "тыс. ГБ·с", 1e3],
  ["запросы к Worker'ам", sum(workers.workersInvocationsAdaptive.filter((x) => ours(x.dimensions.scriptName)), (x) => x.sum.requests), 10e6, "млн", 1e6],
  ["запись строк базы", sum(objects, (x) => x.sum.rowsWritten), 50e6, "млн", 1e6],
  ["чтения KV", sum(kvOps.kvOperationsAdaptiveGroups.filter((x) => ourKv.has(x.dimensions.namespaceId) && x.dimensions.actionType === "read"), (x) => x.sum.requests), 10e6, "млн", 1e6],
  ["операции очередей", sum(queueOps.queueMessageOperationsAdaptiveGroups.filter((x) => ourQueues.has(x.dimensions.queueId)), (x) => x.sum.billableOperations), 1e6, "млн", 1e6],
  ["время браузера", sum(browser.browserRenderingBrowserTimeUsageAdaptiveGroups, (x) => x.sum.totalSessionDurationMs), 36e6, "ч", 36e5],
];
const num = (x, digits = 1) => x.toLocaleString("ru", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
console.log(`Расход Cloudflare, ${OURS}-*, за ${num(days)} сут. в пересчёте на месяц · доля включённого в подписку`);
for (const [what, spent, included, unit, by] of BILL) {
  const perMonth = spent * month;
  console.log(`  ${what.padEnd(26)} ${num(perMonth / by).padStart(9)} ${unit.padEnd(10)} ${num((perMonth / included) * 100, 0).padStart(5)} %  (включено ${num(included / by)} ${unit})`);
}

// самые дорогие объекты: у Cloudflare у объекта есть только номер — пространство называет Worker и класс
const top = (await Promise.all([...spaces.keys()].map(async (ns) =>
  (await graph(`durableObjectsPeriodicGroups(limit:5,orderBy:[sum_rowsRead_DESC],filter:{datetime_geq:$since,datetime_leq:$until,namespaceId:$ns}){sum{rowsRead rowsWritten duration}dimensions{objectId}}`, { ns }))
    .durableObjectsPeriodicGroups.map((x) => ({ ns, ...x })),
))).flat().sort((a, b) => b.sum.rowsRead - a.sum.rowsRead).slice(0, 5);
const allRead = BILL[0][1] || 1;
console.log(`\nОбъекты базы по чтению строк за ${num(days)} сут. · прочитано · записано · ГБ·с`);
for (const x of top) console.log(`  ${spaces.get(x.ns).padEnd(34)} ${x.dimensions.objectId.slice(0, 12)}  ${num(x.sum.rowsRead / 1e6).padStart(10)} млн (${num((x.sum.rowsRead / allRead) * 100, 0)} %) · ${num(x.sum.rowsWritten / 1e3)} тыс. · ${num(x.sum.duration, 0)}`);

// виновник по имени: строка запроса служб несёт поля read и written; срок часов — строка «часы: срок»
const scripts = [...new Set(namespaces.filter((n) => ours(n.script) && n.class === "Records").map((n) => n.script))];
for (const script of scripts) {
  for (const [msg, key] of [["запрос", "type"], ["часы: срок", "kind"]]) {
    let got;
    try {
      got = await rest("POST", "/workers/observability/telemetry/query", {
        queryId: "cost", timeframe: { from: since.getTime(), to: until.getTime() }, view: "calculations", limit: 5,
        parameters: {
          datasets: ["cloudflare-workers"], limit: 5,
          filters: [{ key: "$metadata.service", operation: "eq", type: "string", value: script }, { key: "msg", operation: "eq", type: "string", value: msg }],
          calculations: [{ key: "read", keyType: "number", operator: "sum" }, { key: "written", keyType: "number", operator: "sum" }, { operator: "count" }],
          groupBys: [{ type: "string", value: key }], orderBy: { value: "sum(read)", order: "desc" },
        },
      });
    } catch (e) {
      console.log(`\n${script} · «${msg}»: журнал не прочитан — ${e.message}`);
      continue;
    }
    const rows = new Map();
    for (const c of got.calculations ?? []) for (const a of c.aggregates ?? []) {
      const name = (a.groups ?? []).map((g) => g.value).join("/");
      rows.set(name, { ...rows.get(name), [`${c.calculation}${c.alias ?? ""}`]: a.value });
    }
    const list = [...rows].map(([name, v]) => { const vals = Object.values(v); return { name, read: vals[0] ?? 0, written: vals[1] ?? 0, n: vals[2] ?? 0 }; }).sort((a, b) => b.read - a.read).slice(0, 5);
    console.log(`\n${script} · «${msg}» по чтению строк за ${num(days)} сут. · прочитано · записано · раз`);
    for (const r of list) console.log(`  ${String(r.name).padEnd(28)} ${num(r.read / 1e3).padStart(10)} тыс. · ${num(r.written / 1e3)} тыс. · ${num(r.n, 0)}`);
    if (!list.length) console.log("  строк с расходом нет");
  }
}
