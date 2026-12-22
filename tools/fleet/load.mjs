// Тесно ли компьютеру, на котором идут живые проверки: им тесно — страницы и ожидания встают разом, и красные называют не то.
// Меряет сама ОС Linux: /proc/pressure — сколько времени хоть один процесс ждал процессора, памяти, диска. На других ОС строка короче.
import fs from "node:fs";
import os from "node:os";

const EVERY_MS = 5000;
const WORD = { cpu: "процессора", memory: "памяти", io: "диска" };
/** Сколько всего микросекунд ждали: поле total строки some. Файла нет — null. */
export const waited = (text) => Number(/^some .*total=(\d+)/m.exec(text ?? "")?.[1] ?? NaN);
const read = (what) => { try { return waited(fs.readFileSync(`/proc/pressure/${what}`, "utf8")); } catch { return NaN; } };
const sample = () => ({ t: Date.now(), free: os.freemem(), load: os.loadavg()[0], ...Object.fromEntries(Object.keys(WORD).map((w) => [w, read(w)])) });

/** Строка итога по снимкам: самый тесный миг памяти и самые тяжёлые пять секунд ожидания — с секундой от начала. */
export function told(all, cores, total) {
  const from = all[0].t, at = (x) => `+${Math.round((x.t - from) / 1000)} с`, gb = (n) => (n / 2 ** 30).toFixed(1);
  const low = all.reduce((a, b) => (b.free < a.free ? b : a)), top = all.reduce((a, b) => (b.load > a.load ? b : a));
  const out = [`ядер ${cores}`, `очередь до ${top.load.toFixed(0)} (${at(top)})`, `свободно памяти не меньше ${gb(low.free)} из ${gb(total)} ГБ (${at(low)})`];
  for (const [what, word] of Object.entries(WORD)) {
    const steps = all.slice(1).map((x, i) => ({ t: x.t, part: (x[what] - all[i][what]) / 1000 / (x.t - all[i].t) })).filter((x) => x.part >= 0);
    if (!steps.length) continue;
    const worst = steps.reduce((a, b) => (b.part > a.part ? b : a)), whole = (all.at(-1)[what] - all[0][what]) / 1000 / (all.at(-1).t - from);
    out.push(`ждали ${word} ${Math.round(100 * whole)} % времени, до ${Math.round(100 * Math.min(1, worst.part))} % (${at(worst)})`);
  }
  return `раннер: ${out.join(" · ")}`;
}

/** Мерить с этого мига; ответ — кончить и отдать строку. */
export function watchLoad() {
  const all = [sample()], timer = setInterval(() => all.push(sample()), EVERY_MS);
  timer.unref();
  return () => (clearInterval(timer), all.push(sample()), told(all, os.availableParallelism(), os.totalmem()));
}
