// Заливка старой переписки в историю флота: файлы разговоров Claude Code на диске машины → записи разговора флота в файлах talk-<дата>.jsonl.
// Слово пользователя 6 дек.: «Залить в ClickHouse флота уцелевшую переписку сессий до 3 дек.» — история флота ведётся с 3 дек., прежние
// разговоры лежат только файлами харнеса. Скрипт сам в историю не пишет: готовые файлы кладутся в папку журнала машины, и Host отправляет
// их своим путём — с пропуском машины, тем же запросом, что и свои записи.
//
// Запуск:  node tools/talk-import/import.ts --machine hz-ex44-2 --before 2026-12-03T00:00:00Z --out <папка> --dir <projects> [--dir …] [--names <файл>]
//   --before — граница: записи с этого времени уже ведёт история флота, они не заливаются;
//   --names  — JSON {номер разговора харнеса: {callsign, project?}}: чей разговор; нет в файле — позывной old-<начало номера>@машина.
// Повтор безвреден: номер разговора флота выводится из номера разговора харнеса (t-<номер>), место записи — её порядок в файле;
// история заменяет строку с тем же номером и местом, а не добавляет вторую.
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { TalkRecord, TEXT_MAX } from "@sb/protocol";
import { claudeTranslator } from "../../host/src/core/engine/translate.ts";

const { values: arg } = parseArgs({ options: { machine: { type: "string" }, before: { type: "string" }, out: { type: "string" }, dir: { type: "string", multiple: true }, names: { type: "string" } } });
if (!arg.machine || !arg.before || !arg.out || !arg.dir?.length) throw new Error("нужны --machine, --before, --out и хотя бы один --dir");
const before = Date.parse(arg.before);
if (!Number.isFinite(before)) throw new Error(`--before: не время — ${arg.before}`);
const names: Record<string, { callsign: string; project?: string }> = arg.names ? JSON.parse(readFileSync(arg.names, "utf8")) : {};
/** Строка файла разговора длиннее пачки отправки осталась бы на машине навсегда: такая запись не пишется и идёт в счёт. */
const LINE_MAX = 3 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// один разговор — один файл: тот же номер в памяти нескольких рабочих папок — берётся самый большой
const files = new Map<string, { path: string; size: number }>();
for (const root of arg.dir) {
  for (const folder of readdirSync(root, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    for (const name of readdirSync(join(root, folder.name))) {
      const id = name.endsWith(".jsonl") ? name.slice(0, -6) : "";
      if (!UUID.test(id)) continue;
      const path = join(root, folder.name, name);
      const size = statSync(path).size;
      if (size > (files.get(id)?.size ?? -1)) files.set(id, { path, size });
    }
  }
}

const part = join(arg.out, "part");
rmSync(arg.out, { recursive: true, force: true });
mkdirSync(part, { recursive: true });
const cut = (text: string): string => (text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}\n… обрезано при заливке: всего ${text.length} знаков` : text);
const total = { talks: 0, empty: 0, records: 0, bytes: 0, invalid: 0, long: 0, named: 0, pics: 0, unknown: new Map<string, number>() };

for (const [id, file] of files) {
  const who = names[id];
  const session = who?.callsign ?? `old-${id.slice(0, 8)}@${arg.machine}`;
  const t = claudeTranslator();
  let seq = 0;
  let at = 0;
  const put = (rec: Record<string, any>): void => {
    if (rec.kind === "tool" && rec.pics) (total.pics += rec.pics.length), delete rec.pics;
    if (typeof rec.text === "string") rec.text = cut(rec.text);
    if (rec.kind === "out") for (const p of rec.parts) if (typeof p.text === "string") p.text = cut(p.text);
    const full = { talk: `t-${id}`, seq: seq + 1, at, session, ...rec, ...(rec.kind === "out" && who?.project ? { project: who.project } : {}) };
    if (!TalkRecord.safeParse(full).success) return void total.invalid++;
    const line = `${JSON.stringify(full)}\n`;
    if (line.length > LINE_MAX) return void total.long++;
    seq++;
    total.bytes += Buffer.byteLength(line);
    appendFileSync(join(part, `talk-${new Date(at).toISOString().slice(0, 10)}.jsonl`), line);
  };
  for await (const text of createInterface({ input: createReadStream(file.path), crlfDelay: Infinity })) {
    if (!text) continue;
    let m: any;
    try {
      m = JSON.parse(text);
    } catch {
      continue;
    }
    const ts = Date.parse(m.timestamp ?? "");
    if (!Number.isFinite(ts) || m.isSidechain) continue;
    // с границы разговор ведёт история флота
    if (ts >= before) break;
    at = Math.max(at, ts);
    const got = t.step(m);
    if (got.unknown) total.unknown.set(got.unknown, (total.unknown.get(got.unknown) ?? 0) + 1);
    for (const rec of got.records) put(rec);
  }
  // в файле на диске конца хода нет: без него последний ответ остался бы придержанным
  if (at) for (const rec of t.step({ type: "result", subtype: "success" }).records) if (rec.kind !== "end") put(rec);
  if (seq) total.talks++, (total.records += seq), who && total.named++;
  else total.empty++;
}

// файл дня встаёт целиком: Host мог бы отправить недописанный
const days = readdirSync(part).sort();
for (const name of days) renameSync(join(part, name), join(arg.out, name));
rmSync(part, { recursive: true });
console.log(JSON.stringify({ files: files.size, ...total, unknown: Object.fromEntries(total.unknown), days: days.length, first: days[0], last: days.at(-1), mb: Math.round(total.bytes / 1e6) }, null, 2));
if (!existsSync(arg.out)) process.exit(1);
