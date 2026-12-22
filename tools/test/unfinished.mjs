// Второй отчёт vitest: какие файлы тестов начаты и не кончены. Предел команды снимает vitest целиком, и его собственный отчёт о файле приходит
// только с концом файла: по нему не видно, что шло. Этот пишет событие строкой в файл SB2_TESTS_STEPS сразу, а прочитать его можно и после снятия.
// Файл назван всегда, тест — почти: последнюю пачку событий файла vitest изредка не отдаёт (throttle в @vitest/runner 4.1.12: таймер ровно в срок).
import fs from "node:fs";
import path from "node:path";

export default class Steps {
  file = process.env.SB2_TESTS_STEPS;
  put(ev, module, more = {}) {
    fs.appendFileSync(this.file, JSON.stringify({ ev, file: path.relative(process.cwd(), module.moduleId), at: Date.now(), ...more }) + "\n");
  }
  onTestRunStart(list) { for (const m of list) this.put("queued", m); }
  onTestModuleStart(m) { this.put("start", m); }
  onTestModuleEnd(m) { this.put("end", m); }
  onTestCaseReady(t) { this.put("case", t.module, { test: t.name }); }
  onTestCaseResult(t) { this.put("done", t.module, { test: t.name }); }
}

/** Незаконченное по строкам отчёта: идущие файлы — сколько идут и на каком тесте стоят, дольше идущие первыми; сколько файлов не начато. */
export function unfinished(text, now) {
  const files = new Map();
  // последняя строка без перевода — оборванная снятием прогона
  for (const l of text.split("\n").slice(0, -1)) {
    const e = JSON.parse(l), f = files.get(e.file) ?? files.set(e.file, { tests: new Set() }).get(e.file);
    if (e.ev === "start") f.at = e.at;
    if (e.ev === "end") files.delete(e.file);
    if (e.ev === "case") f.tests.add(e.test);
    if (e.ev === "done") f.tests.delete(e.test);
  }
  const all = [...files], going = all.filter(([, f]) => f.at !== undefined).sort((a, b) => a[1].at - b[1].at);
  const said = going.map(([name, f]) => `  ${name} · ${((now - f.at) / 1000).toFixed(1)} с${f.tests.size ? ` · тест ${[...f.tests].map((t) => `«${t}»`).join(", ")}` : ""}`);
  const rest = all.filter(([, f]) => f.at === undefined).map(([name]) => name);
  return [...(said.length ? ["не кончились:", ...said] : []), ...(rest.length ? [`не начаты (${rest.length}): ${rest.join(", ")}`] : [])].join("\n");
}
