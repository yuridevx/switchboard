// Движок правил замены текста запроса к модели: где искать, для каких моделей, что искать (литерал или регулярка RE2), что править
// (совпадение, строка, абзац, весь блок) и как (заменить, удалить). Правила идут по порядку, каждое — к выходу предыдущего.
// Движок один на флот: им правит запросы посредник машины и им же проверяется правило на тексте (rules.test). Форма правила — ProxyRule.
// Модель правил — museclaude; регулярки — re2js: линейное время на длинных промптах, без нативной сборки.
// Формы тела запроса движок не знает: тексты по областям ему подаёт диалект посредника.
import { RE2JS } from "re2js";
import type { ProxyRule, RuleScope } from "./contracts/rewrite.ts";

/** Сколько раз сработало правило — по имени. */
export type RuleHits = Record<string, number>;

type Compiled = { rule: ProxyRule; re: RE2JS; models: RegExp[] | null; expand: boolean; rep: string };

// разделители собираются при первом правиле, а не при загрузке договора: страница и Worker'ы, которым движок не нужен, re2js в сборку не берут
let seps: { paragraph: RE2JS; line: RE2JS } | undefined;
const sep = () => (seps ??= { paragraph: RE2JS.compile("\\n(?:[ \\t]*\\n)+"), line: RE2JS.compile("\\n") });

/** Шаблон модели → проверка: * — любые знаки, остальное буквально, без учёта регистра. */
const glob = (m: string) => new RegExp(`^${m.trim().toLowerCase().split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);

function compileOne(rule: ProxyRule): Compiled {
  if (!rule.pattern) throw new Error("нечего искать");
  if (!rule.scopes?.length) throw new Error("не выбрано, где искать");
  const source = rule.kind === "regex" ? rule.pattern : RE2JS.quote(rule.pattern);
  const re = RE2JS.compile(source, RE2JS.MULTILINE | (rule.icase ? RE2JS.CASE_INSENSITIVE : 0));
  const models = (rule.models ?? []).filter((m) => m.trim());
  return { rule, re, models: models.length ? models.map(glob) : null, expand: rule.kind === "regex", rep: rule.action === "replace" ? (rule.replacement ?? "") : "" };
}

/** Куски «единица, разделитель, единица, …» по разделителю re. */
function split(text: string, re: RE2JS): string[] {
  const m = re.matcher(text);
  const out: string[] = [];
  let last = 0;
  while (m.find()) {
    out.push(text.slice(last, m.start()), text.slice(m.start(), m.end()));
    last = m.end();
  }
  out.push(text.slice(last));
  return out;
}

/** Подстановка групп совпадения: $1, ${имя}, $$. */
function expand(rep: string, m: ReturnType<RE2JS["matcher"]>): string {
  return rep.replace(/\$(\$|\{(\w+)\}|(\d+))/g, (all, _x, name: string | undefined, num: string | undefined) => {
    if (all === "$$") return "$";
    try {
      const g = name ?? num!;
      return m.group(/^\d+$/.test(g) ? Number(g) : g) ?? "";
    } catch {
      return "";
    }
  });
}

/** Все совпадения в тексте заменены; число совпадений. Пустое совпадение двигает поиск на знак вперёд. */
function replaceMatches(c: Compiled, text: string): [string, number] {
  const m = c.re.matcher(text);
  let out = "";
  let last = 0;
  let n = 0;
  let from = 0;
  while (from <= text.length && m.find(from)) {
    n++;
    out += text.slice(last, m.start()) + (c.expand ? expand(c.rep, m) : c.rep);
    last = m.end();
    from = m.end() > m.start() ? m.end() : m.end() + 1;
  }
  return n ? [out + text.slice(last), n] : [text, 0];
}

/** Замена единицы: у регулярки группы — из первого совпадения в ней. */
function unitReplacement(c: Compiled, unit: string): string {
  if (!c.expand) return c.rep;
  const m = c.re.matcher(unit);
  return m.find() ? expand(c.rep, m) : "";
}

/** Единицы с разделителями: удалённая забирает разделитель после себя, последняя — перед собой. */
function editUnits(c: Compiled, pieces: string[]): [string, number] {
  const out: string[] = [];
  let n = 0;
  for (let i = 0; i < pieces.length; i += 2) {
    const unit = pieces[i]!;
    const sep = pieces[i + 1];
    if (unit && c.re.matcher(unit).find()) {
      n++;
      if (c.rule.action === "replace") out.push(unitReplacement(c, unit), ...(sep === undefined ? [] : [sep]));
      else if (sep === undefined && out.length >= 2) out.pop();
    } else out.push(unit, ...(sep === undefined ? [] : [sep]));
  }
  return [out.join(""), n];
}

function edit(c: Compiled, text: string): [string, number] {
  switch (c.rule.unit) {
    case "match":
      return replaceMatches(c, text);
    case "block":
      return c.re.matcher(text).find() ? [unitReplacement(c, text), 1] : [text, 0];
    case "line":
      return editUnits(c, split(text, sep().line));
    case "paragraph":
      return editUnits(c, split(text, sep().paragraph));
  }
}

/** Набор правил, готовый к работе. Выключенные и неверные правила не применяются; неверные — в flaws по имени. */
export function compileRules(rules: ProxyRule[]) {
  const ready: Compiled[] = [];
  const flaws: Record<string, string> = {};
  for (const rule of rules) {
    try {
      const c = compileOne(rule);
      if (rule.on !== false) ready.push(c);
    } catch (e) {
      flaws[rule.name] = e instanceof Error ? e.message : String(e);
    }
  }
  /** Один текст: правила его места и модели по порядку; hits копит срабатывания. */
  function apply(scope: RuleScope, model: string, text: string, hits: RuleHits): string {
    const id = model.toLowerCase();
    let out = text;
    for (const c of ready) {
      if (!c.rule.scopes.includes(scope) || (c.models && !c.models.some((g) => g.test(id)))) continue;
      const [next, n] = edit(c, out);
      if (n) {
        hits[c.rule.name] = (hits[c.rule.name] ?? 0) + n;
        out = next;
      }
    }
    return out;
  }
  return { apply, flaws, empty: ready.length === 0 };
}

