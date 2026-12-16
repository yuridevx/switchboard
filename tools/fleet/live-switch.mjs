// Живая проверка «Свободной смены модели»: одна сессия, один процесс — смена модели на лету обычным запросом session.update, как со страницы.
// node tools/fleet/live-switch.mjs <флот> <устройство> <машина> <key/model> <key/model> [<key/model> …]
// Первая пара — с чем открыть; каждая следующая — смена и ход. Ход печатает число командой: её итог проверка читает из записи результата в ленте.
// Что разговор переехал целиком, видно за двойником модели: он называет число прошлого хода из запроса, который получил.
// В конце — смена посреди хода: ход стоит на шаге сценария, пока проверка его не отпустит. Последней строкой — что о сменах записал журнал машины.
// SB2_ENV=prod — прод; KEEP=1 — сессию не убирать.
import { answerOf, check, Failed, TOOLS } from "./harness.mjs";
import { mark as latin, said, say, turn as script } from "./turn.mjs";

const pairs = process.argv.slice(5);
const doc = (s) => ({ key: s.slice(0, s.indexOf("/")), model: s.slice(s.indexOf("/") + 1) });
const short = (v, n = 90) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, n);
const ECHO = TOOLS.command("").tool;

await check(async (t) => {
  if (pairs.length < 2) throw new Failed("нужно: <флот> <устройство> <машина> <key/model> <key/model> …");
  let s;
  /** Метка хода n — своя случайная: по ней строка сессии узнаёт этот ход. */
  const mark = (n) => latin(`n${n}x${t.tag}`);
  /** Ход n: команда печатает его число; ответ — метка хода и число прошлого хода. */
  const task = (n) => script(TOOLS.command(`echo ${n * 11}`), say(`${mark(n)}, прошлое число: {прошлый итог}`));
  /** Что напечатала команда хода — из записи её результата в ленте. */
  const echoed = (reply, want, fits) => {
    const a = answerOf(reply.records, ECHO, fits);
    if (a.refused || !a.text.includes(want)) throw new Failed(`команда хода не вернула «${want}»: ${short(a.text)}`);
    return a.text.trim();
  };
  /** Строка сессии, догнавшая ход: в начале его ответа — метка хода. Кто ответил не той моделью — отказ. */
  const settled = async (want) => {
    const r = await t.wait(`строка сессии с итогом хода «${want}»`, async () => {
      const x = await s.row();
      return said(x?.result ?? "", want) && x;
    });
    if (r.answers) throw new Failed(`ответила не та модель: ${r.answers}`);
    return r;
  };

  await t.step(`открыта на ${pairs[0]}`, async () => {
    s = await t.session({ name: "switch", ...doc(pairs[0]), prompt: task(1) });
    return `команда хода: ${echoed(s.first, "11")}`;
  });

  for (let i = 1, n = 2; i < pairs.length; i++, n++) await t.step(`${pairs[i - 1]} → ${pairs[i]}`, async () => {
    const u = await t.must("session.update", { to: s.callsign, patch: doc(pairs[i]) });
    const reply = await s.turn(task(n));
    // ход на новой модели принят и кончен, его команда исполнена
    const out = echoed(reply, String(n * 11));
    // разговор переехал целиком: двойник называет число прошлого хода из запроса, который получил. Слов настоящей модели проверка не читает
    if (t.lacks("mind") && !reply.scripted.includes(String((n - 1) * 11))) throw new Failed(`в ответе нет числа прошлого хода ${(n - 1) * 11}: ${short(reply.scripted)}`);
    const r = await settled(mark(n));
    // окно, которое считает живой процесс: должно совпасть с окном каталога
    const w = await t.call("session.call", { to: s.callsign, method: "contextUsage" });
    const cache = r.cache ? ` · кэш ${r.cache.until ? "до " + new Date(r.cache.until).toISOString().slice(11, 16) : "—"}${r.cache.size ? `, ${Math.round((100 * (r.cache.read ?? 0)) / r.cache.size)} % из кэша` : ""}` : "";
    return `${(u.later ?? []).length ? "окружение ждёт нового процесса · " : ""}команда хода: ${out}${cache}${w.ok ? ` · окно процесса ${w.result?.max ?? "?"}` : ""}`;
  });

  const target = pairs.find((p) => p !== pairs.at(-1));
  await t.step(`посреди хода ${pairs.at(-1)} → ${target}`, async () => {
    // ход стоит на команде, пока проверка его не отпустит: смена приходит именно посреди хода
    const hold = await s.hold(say(mark("mid")));
    await t.must("session.update", { to: s.callsign, patch: doc(target) });
    const reply = await hold.release();
    await settled(mark("mid"));
    // итог — у той команды, что стояла на воротах: настоящая модель, принявшая ход посреди него, может позвать команду ещё раз своими
    // словами (дев-флот 16 дек.: Muse повторила шаг с выдуманным именем файла ворот и ждала его 120 с) — её слов проверка не читает
    return `смена принята · команда хода: ${echoed(reply, "отпущено", (input) => JSON.stringify(input).includes(hold.gate))}`;
  });

  // модель с окном меньше разговора есть только у двойника коробки: на живом флоте такой разговор — сотни тысяч токенов
  if (t.lacks("mind")) await t.step("модель с окном меньше разговора: сначала сжатие прежней моделью, потом смена — сессия отвечает", async () => {
    // разговор заметно больше окна маленькой модели, а после сжатия — меньше: длинный вывод команды уходит со сжатием. Сжатый разговор
    // больше окна смену не получает — это держит эталон стенда; здесь проверяется путь, которым смена проходит
    // вывод длиннее 30 тыс. знаков Claude Code убирает в файл: два вывода по 25 тыс.
    for (const n of [1, 2]) await s.turn(script(TOOLS.command(`node -e "process.stdout.write(String(7).repeat(25000))"`), say(`длинный вывод ${n} получен`)));
    await s.idle();
    const [key] = target.split("/");
    const size = (await s.row()).cache?.size ?? 0;
    const small = (await t.must("keys.models", { name: key })).models.find((m) => m.window && m.window < size);
    if (!small) throw new Failed(`в каталоге ${key} нет модели с окном меньше разговора (${size} токенов)`);
    const marks = async () => (await s.records()).filter((r) => r.kind === "mark" && r.what === "compact").length;
    const before = await marks();
    const u = await t.must("session.update", { to: s.callsign, patch: { model: small.id } });
    if (!(u.later ?? []).includes("model")) throw new Failed(`смена на ${small.id} не отложена до сжатия: ${short(u)}`);
    await t.wait("отметка сжатия в записях разговора", async () => (await marks()) > before);
    await t.wait(`модель в документе сессии — ${small.id}`, async () => (await s.row())?.spec.model === small.id);
    const reply = await s.turn(task(9));
    return `разговор ${size} токенов, окно ${small.id} — ${small.window} · сжат и переведён · команда хода: ${echoed(reply, "99")}`;
  });

  // что о сменах записал журнал машины — строкой для чтения, не шагом
  const lines = (await t.must("machine.journal", { to: "@" + t.machine, session: s.callsign, limit: 400 })).lines;
  const switches = lines.filter((l) => l.msg === "model_switch");
  const refused = lines.filter((l) => l.msg === "call" && (l.status ?? 200) >= 400);
  console.log(`журнал машины: строк model_switch ${switches.length} (на лету ${switches.filter((l) => l.how === "hot").length}, окружение ждёт нового процесса ${switches.filter((l) => l.how === "waits").length}) · перезапусков процесса ${lines.filter((l) => l.msg === "restart").length} · отклонённых вызовов ${refused.length}`);
  for (const l of refused.slice(0, 6)) console.log(`  отказ вызова: ${l.status} ${short(l.why ?? l.text ?? "", 200)}`);
}, { second: "" });
