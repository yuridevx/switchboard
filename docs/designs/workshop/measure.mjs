// Замер мастерской проекта по истории флота — шаг 8 порядка реализации дизайна. Только читает: строки «ticket» и «wake»
// модуля мастерской в ClickHouse через запрос log.query; досок, сессий и определения не трогает.
// Числа: тикеты по исходам, доля «сделано» с фактом, доля дублей, пойманных при постинге, побудки по источникам и пустые,
// время «свободен → взят». Вопросы владельца «что происходит» считаются отдельно — по разговорам, не здесь.
// Запуск из корня репозитория: node --experimental-strip-types docs/designs/workshop/measure.mjs <номер проекта> [дней=7]
// Флот — тестовый; SB2_ENV=prod — прод (пропуск устройства cli из настроек разработки).
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const P = await imp("protocol/src/index.ts");
const { fleetEnv, pass } = await imp("tools/dev.mjs");
const fleet = process.env.SB2_ENV === "prod" ? "prod" : "test";
const api = P.createApi(P.httpTransport({ base: fleetEnv.SB2_BASE.replace(/\/$/, ""), key: pass(fleet, "cli") }));
const [project, days = "7"] = process.argv.slice(2);
if (!project) { console.error("назовите проект: номер из people_list"); process.exit(2); }
const until = Date.now(), since = until - Number(days) * 86_400_000;

/** все строки истории с именем msg за отрезок, старые первыми: запрос отдаёт новые первыми и не больше 200 — читаем назад по before */
async function read(msg) {
  const all = [];
  for (let before = until; ;) {
    const r = await api.call(P.logQuery, { msg, since, before, limit: 200 });
    all.push(...r.lines.filter((l) => l.msg === msg && l.data?.project === project));
    if (!r.cut || !r.lines.length) break;
    const last = r.lines.at(-1).at;
    before = last < before ? last : before - 1;
  }
  return all.sort((a, b) => a.at - b.at);
}
const [tickets, wakes] = [await read("ticket"), await read("wake")];

const n = (list, f) => list.filter(f).length;
const share = (a, b) => (b ? `${a} из ${b} (${Math.round((100 * a) / b)} %)` : `0 из 0`);
const span = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)} с` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} мин` : `${(ms / 3_600_000).toFixed(1)} ч`);
const quant = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : undefined; };
const times = (xs) => (xs.length ? `медиана ${span(quant(xs, 0.5))}, 90 % — до ${span(quant(xs, 0.9))}, дольше всего ${span(Math.max(...xs))} (случаев ${xs.length})` : "случаев нет");

// 1. тикеты: что с ними делали
const kind = (k) => tickets.filter((l) => l.kind === k);
const closes = kind("close"), merges = kind("merge");
const outcome = (o) => n(closes, (l) => l.data.outcome === o);
console.log(`Мастерская ${project}, флот ${fleet}, ${days} дн.: строк истории о тикетах ${tickets.length}, о побудках ${wakes.length}`);
console.log(`тикеты: заведено ${kind("post").length}, повторов по ключу ${kind("repeat").length}, взято ${kind("take").length}, отдано ${kind("give").length}, ушедших держателей ${kind("gone").length}`);
console.log(`закрыто ${closes.length + merges.length}: сделано ${outcome("done")}, снято ${outcome("dropped")}, ложных ${outcome("false")}, дублей слито ${merges.length}`);

// 2. «сделано» с фактом: строка закрытия несёт факт — каким путём «сделано» принято. Факт — машины или слово человека:
// закрытие, принятое словом сессии (старые строки «принял хозяин доски»), считается «без факта»
const done = closes.filter((l) => l.data.outcome === "done");
const WAYS = [["запрос ", "слитый запрос"], ["тикеты из ссылок", "закрытые тикеты из ссылок"], ["число в цели", "число книги в цели"], ["подтвердил человек", "человек"]];
const way = (l) => WAYS.find(([head]) => String(l.data.fact ?? "").startsWith(head))?.[1] ?? "без факта";
const ways = done.reduce((m, l) => ((m[way(l)] = (m[way(l)] ?? 0) + 1), m), {});
console.log(`«сделано» с фактом: ${share(n(done, (l) => way(l) !== "без факта"), done.length)}; по путям: ${Object.entries(ways).map(([k, c]) => `${k} ${c}`).join(", ") || "закрытий нет"}`);

// 3. дубли: пойманные при постинге (пост по ключу лёг в открытый тикет) против слитых позже руками
const caught = kind("repeat").length;
console.log(`дубли, пойманные при постинге: ${share(caught, caught + merges.length)}`);

// 4. побудки: источники, не дошедшие, пустые
const sent = wakes.filter((l) => l.kind !== "failed");
const by = sent.reduce((m, l) => ((m[l.kind] = (m[l.kind] ?? 0) + 1), m), {});
console.log(`побудки: ${sent.length} — ${Object.entries(by).map(([k, c]) => `${k} ${c}`).join(", ") || "нет"}; не дошли ${wakes.length - sent.length}; легли после идущего хода ${n(sent, (l) => l.data.queued)}`);
const ticks = sent.filter((l) => l.kind === "tick");
const remind = (l) => (l.text ?? "").split("\n").filter(Boolean).every((x) => x.startsWith("— держишь"));
console.log(`побудки такта, где только напоминание «держишь, и он ничего не ждёт»: ${share(n(ticks, remind), ticks.length)}`);
// пустая побудка: до следующей побудки того же работника он не сделал ни одного действия с тикетом
const acts = tickets.filter((l) => !["gone", "fact"].includes(l.kind));
const idle = sent.filter((w, i) => {
  const next = sent.find((x, j) => j > i && x.data.worker === w.data.worker)?.at ?? until;
  return !acts.some((a) => a.data.by === w.data.worker && a.at >= w.at && a.at < next);
});
console.log(`побудки без действия с тикетом до следующей побудки: ${share(idle.length, sent.length)} — ${Object.entries(idle.reduce((m, l) => ((m[l.kind] = (m[l.kind] ?? 0) + 1), m), {})).map(([k, c]) => `${k} ${c}`).join(", ") || "нет"}`);

// 5. время «свободен → взят» и «взят → отдан или закрыт»: по строкам одного тикета подряд
const free = [], held = [];
const of = Map.groupBy(tickets, (l) => l.data.ticket);
let waiting = 0;
for (const lines of of.values()) {
  let freed, taken;
  for (const l of lines) {
    if (l.kind === "post" || l.kind === "give" || l.kind === "gone") { if (taken !== undefined && l.kind !== "post") held.push(l.at - taken); freed = l.at; taken = undefined; }
    else if (l.kind === "take") { if (freed !== undefined) free.push(l.at - freed); taken = l.at; freed = undefined; }
    else if (l.kind === "close" || l.kind === "merge") { if (taken !== undefined) held.push(l.at - taken); freed = taken = undefined; }
  }
  if (freed !== undefined) waiting++;
}
console.log(`свободен → взят: ${times(free)}; свободными на конец отрезка остались ${waiting}`);
console.log(`взят → отдан или закрыт: ${times(held)}`);
