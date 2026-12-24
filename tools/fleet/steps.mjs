// Журнал шагов живого списка: одна строка журнала общей формы (protocol/src/log.ts) на каждый шаг проверки.
// Проверка (вход check, harness.mjs) пишет свои строки в файл, который ей называет список (live.mjs); список ставит на них место и прогон
// и дописывает в файл SB2_STEPS прогона, работа CI сохраняет его при прогоне;
// по этим файлам разбор истории (tools/test/history.mjs) считает красные работы и плавающие шаги.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { fleetEnv } from "../dev.mjs";
import { FLEET } from "./list.mjs";

/** Слово причины красного, когда причину обвязка не назвала: в журнале машины свидетельства нет или проверка упала мимо шагов. */
export const UNKNOWN = "причина не установлена";
/** Слово причины: внешний мир не дал проверить — годных аккаунтов нет («аккаунты»), провайдер промолчал о каталоге моделей («каталог»)
 *  либо запрос проверки оборвался по дороге («сеть»).
 *  Чего не дали, стоит в скобках первым словом. Ставит обвязка (harness.mjs) по журналу машины и словам отказа. */
export const ENVIRONMENT = "окружение";

/** Исходы проверки. «Не проверена» — внешний мир не дал проверить: о продукте прогон ничего не сказал. */
export const PASSED = "прошла", UNPROVEN = "не проверена", RED = "красная";
/** Исход проверки по коду выхода её процесса и строкам шагов. «Не проверена» — красных шагов нет, а какой-то внешний мир проверить не дал (Unproven,
 *  harness.mjs): остальное проверка прошла. Или — только на живом тестовом флоте (place — слово списка) — процесс дошёл до конца сам и все красные шаги — «окружение». В коробке модель — двойник, прод держит проверка: там красное — красное. */
export function verdict(status, steps, place) {
  if (status === 0) return steps.some((s) => s.unproven) ? UNPROVEN : PASSED;
  const reds = steps.filter((s) => !s.ok);
  const closed = reds.length > 0 && reds.every((s) => wordOf(s) === ENVIRONMENT);
  return place === FLEET && status === 1 && closed ? UNPROVEN : RED;
}
/** Непроверенные проверки словами итога: сколько, чего не дали — с числом, и каждая со своей причиной. checks: [{ title, cause }]; нет ни одной — пустая строка. */
export function missing(checks) {
  if (!checks.length) return "";
  const n = new Map();
  for (const c of checks) { const what = /\(([^:)]+)/.exec(c.cause)?.[1] ?? c.cause; n.set(what, (n.get(what) ?? 0) + 1); }
  return `не проверено ${checks.length} (${[...n].map(([what, k]) => `${what} ${k}`).join(", ")}): ${checks.map((c) => `${c.title} — ${c.cause}`).join("; ")}`;
}
/** Слово причины красного шага — без подробностей в скобках. */
const wordOf = (s) => String(s.cause ?? UNKNOWN).split(" (")[0];

/** Почта: и в адресе страницы (@ записан как %40); у имени аккаунта — вместе с видом провайдера, даже когда проверка обрезала её посередине. */
const MAIL = /(?:\b(?<kind>claude|chatgpt|gemini|kimi)(?:\/|%2F))?[a-z0-9._+-]+(?:@|%40)(?:[a-z0-9-]+\.)+[a-z]{2,}|\b(?<cut>claude|chatgpt|gemini|kimi)(?:\/|%2F)[a-z0-9._+-]+(?:@|%40)[a-z0-9.-]*/gi;
/** Не почты людей: выдуманные домены тестов и коробки, адрес git у GitHub. */
const PLAIN = /(?:@|%40)(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|test|example|invalid)$|^git@github\.com$/i;
/** Почты людей в тексте, как они в нём стоят: у имени аккаунта — с видом провайдера. */
export const mailsIn = (text) => (text.match(MAIL) ?? []).filter((m) => !PLAIN.test(m));
/** Метка почты: у одной почты — одна на весь прогон, у разных — разная. Адрес флота в счёте — секрет: без него метку не подобрать по догадке. */
const markOf = (mail) => createHash("sha256").update(`${fleetEnv.SB2_BASE ?? ""} ${mail.toLowerCase().replace("%40", "@")}`).digest("hex").slice(0, 4);

/** Текст для журнала прогона и его следов: репозиторий открыт, и читают их все. У пропуска и приглашения (`флот:номер:секрет`, в адресе — с %3A)
 *  секрет срезан; вместо почты — «claude/…3f2a» или «…3f2a». Сравнивать почты проверка обязана до этого: здесь только вывод. */
export const sealed = (text) => String(text)
  .replace(/\b([a-z0-9-]+(?::|%3A)[a-z0-9]{6,32}(?::|%3A))[^\s"'&<>·]{16,}/gi, "$1…")
  .replace(MAIL, (all, ...rest) => {
    if (PLAIN.test(all)) return all;
    const { kind, cut } = rest.at(-1), of = kind ?? cut;
    return `${of ? `${of.toLowerCase()}/` : ""}…${markOf(of ? all.slice(of.length).replace(/^(?:\/|%2F)/i, "") : all)}`;
  });
/** Строка журнала шагов — той же мерой: каждое её слово. */
const sealedLine = (l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, typeof v === "string" ? sealed(v) : v]));

/** Строки шагов одной проверки — в журнал прогона: к каждой место, коммит и прогон.
 *  status — код выхода процесса проверки (null — снята по пределу); tail — последние слова её ошибки.
 *  ctx: t — время записи, мс; place — где шла («коробка linux», «флот test»); commit и run — коммит и прогон CI.
 *  Причина отказа идёт в строку на любом флоте (слово пользователя 4 дек.); секрет пропуска и почты из неё срезаны. */
export function stamp(title, steps, status, tail, ctx) {
  const where = { place: ctx.place, ...(ctx.commit ? { commit: ctx.commit } : {}), ...(ctx.run ? { run: ctx.run } : {}) };
  const lines = steps.map((l) => ({ ...sealedLine(l), ...where }));
  // проверка упала мимо шагов — ошибка до первого шага, ошибка страницы, предел: красная строка о ней самой
  if (status !== 0 && lines.every((l) => l.ok)) {
    const why = status === null ? "предел проверки вышел" : (tail ?? "").slice(0, 300);
    lines.push({ t: ctx.t, part: "check", module: title, ...where, level: "error", msg: "проверка дошла до конца", ok: false, cause: UNKNOWN, ...(why ? { why: sealed(why) } : {}) });
  }
  return lines;
}

/** Счёт красных шагов по словам причины обвязки (поле cause строки шага): «провайдер 2 · утверждение 1»; код ответа провайдера в счёт не идёт. */
export function causes(steps) {
  const n = new Map();
  for (const s of steps) if (!s.ok) { const word = wordOf(s); n.set(word, (n.get(word) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]).map(([word, k]) => `${word} ${k}`).join(" · ");
}

/** Дописать строки в файл журнала шагов. */
export function appendSteps(file, lines) {
  if (lines.length) fs.appendFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

/** Строки из файла журнала шагов; чужая строка (не JSON) пропускается. */
export function readSteps(text) {
  const out = [];
  for (const l of text.split("\n")) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l));
    } catch {
      // не строка журнала
    }
  }
  return out;
}
