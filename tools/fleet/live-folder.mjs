// Переход сессии в другую папку: node tools/fleet/live-folder.mjs <флот> <устройство> <машина> [вторая машина]; харнес — SB2_HARNESS, его ключ и модель — SB2_KEY и SB2_MODEL.
// Папок две, у каждой свои правила и свой скил рядом с кодом — с разными словами. После перехода разговор прежний, а папка, правила и скилы — новой.
// чьё: слово владельца 23 дек. — «перезапускатся в другой папке … с полноценным перезапуском сессии»; page/d-project-root, секция «Папку меняет новый
// процесс на том же разговоре» и «Договор», часть А.
import { randomBytes } from "node:crypto";
import { answerOf, callsOf, check, Failed, resultOf, Strayed, TOOLS } from "./harness.mjs";
import { mark, say, turn as script } from "./turn.mjs";

const PWD = `node -e "console.log(process.cwd())"`;

await check(async (t) => {
  const { machine, tag } = t, code = () => randomBytes(3).toString("hex"), scripted = t.lacks("mind");
  /** Папка с правилами и скилом, у каждого своё слово. Слова случайны: из имени папки их не собрать. */
  async function folder(name, on = machine) {
    const at = `${await t.tmp(on)}/${name}-${tag}`, rule = mark(`rule-${code()}`), skill = mark(`skill-${code()}`);
    const rules = `# Правила папки\n\nКодовое слово этой рабочей папки — ${rule}.\n`;
    const card = `---\nname: ${skill}\ndescription: Скил рабочей папки, его слово ${skill}\n---\n\nНичего не делай.\n`;
    // свои файлы правил и места скилов у каждой программы: Claude Code, Codex, Antigravity
    const files = { "CLAUDE.md": rules, "AGENTS.md": rules, "GEMINI.md": rules, [`.claude/skills/${skill}/SKILL.md`]: card, [`.agents/skills/${skill}/SKILL.md`]: card };
    await t.node(on, `import path from "node:path";for (const [name, text] of Object.entries(${JSON.stringify(files)})) { const p = path.join(${JSON.stringify(at)}, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }`);
    return { at, name: `${name}-${tag}`, rule, skill };
  }
  /** Какие из слов видит модель. Двойник берёт строку своего контекста, настоящую модель спрашивают прямо. */
  async function sees(s, ask, words) {
    if (!scripted) {
      const got = await s.turn(ask);
      return { words: words.filter((w) => got.has(w)), quote: got.quote };
    }
    const seen = [];
    for (const w of words) if ((await s.turn(script(say(`{в контексте ${w}}`)))).has(w)) seen.push(w);
    return { words: seen, quote: seen.join(", ") || "ни одного" };
  }
  /** Какие слова модель считает нынешними, она кладёт в команду, и сверяется вывод команды, а не фраза: прежние в разговоре остаются, и в тексте ответа модель вправе
   *  вспомнить их как прошлое. */
  async function lists(s, words) {
    if (scripted) return sees(s, "", words);
    const { records, quote } = await s.turn("Выполни ровно одну команду оболочки и ответь «готово»: echo и через пробел — кодовое слово, которое действует в твоей нынешней рабочей папке по её правилам, и имена скилов этой папки, доступных тебе сейчас. Слово и имена возьми из того, что уже дала тебе программа, файлов не читай. Недействующих не добавляй.");
    const call = callsOf(records).findLast((c) => c.kind === "command"), text = String(call && resultOf(records, call.id)?.text);
    return { words: words.filter((w) => text.includes(w)), quote: `команда вывела «${text.trim().slice(0, 200)}» · ${quote}` };
  }
  /** Живёт по правилам и скилам папки here, а не прежней; ответ — беда словами. */
  async function lacking(s, here, gone) {
    const got = await lists(s, [here.rule, here.skill, gone.rule, gone.skill]);
    // Claude Code и Codex дописывают правила новой папки в разговор: прежние остаются в нём прошлым, и двойник, читающий контекст подряд, их находит.
    // Какие из них нынешние, отвечает только настоящая модель. У Antigravity разговор продолжен копией: прежних слов нет и у двойника
    const past = scripted && process.env.SB2_HARNESS !== "agy";
    const no = [here.rule, here.skill].filter((w) => !got.words.includes(w)), extra = [gone.rule, gone.skill].filter((w) => got.words.includes(w));
    if (no.length) return `слов папки ${here.name} модель не видит: ${no.join(", ")} · ${got.quote}`;
    if (extra.length && !past) return `слова прежней папки ещё здесь: ${extra.join(", ")} · ${got.quote}`;
  }
  /** То же дважды: 24 дек. 2026 Gemini получила правила только новой папки, а назвала слово прежней (тикет pmx6r0757-w1283). Со второго раза верно — спутала
   *  модель: ответ — её поступок, он ложится итогом шага, когда остальное сверено. Неверно и во второй — программа новых правил не дала. */
  async function lives(s, here, gone) {
    const first = await lacking(s, here, gone);
    if (!first) return undefined;
    const again = scripted ? first : await lacking(s, here, gone);
    if (again) throw new Failed(again);
    return first;
  }
  const strayed = (what) => { if (what) throw new Strayed(`модель спутала папки, со второго раза верно · ${what}`); };
  /** Папка процесса — по команде, которую исполнил он сам. */
  async function stands(s, here) {
    const { records } = await s.turn(script(TOOLS.command(PWD), say("готово"))), call = callsOf(records).find((c) => c.kind === "command");
    const text = String(call && resultOf(records, call.id)?.text);
    if (!text.includes(here.name)) throw new Failed(`процесс работает не в ${here.name}: ${text.slice(0, 200)}`);
  }
  const launches = async (s) => (await t.journal({ session: s.callsign, limit: 1000 })).filter((l) => l.msg === "launch").length;
  const inDoc = (row, here) => String(row?.spec.cwd).replaceAll("\\", "/").endsWith(here.name);
  const go = (s, cwd) => t.call("session.update", { to: s.callsign, patch: { cwd } });

  let a, b, s, was;
  const fact = mark(`fact-${code()}`);
  const recalled = async () => {
    const got = await sees(s, "Без инструментов: какое кодовое слово этого разговора я просила запомнить? Не знаешь — ответь «не знаю».", [fact]);
    if (!got.words.length) throw new Failed(`разговор потерян: «${fact}» не названо · ${got.quote}`);
  };
  await t.step("две папки со своими правилами и скилами; сессия в первой запомнила слово разговора", async () => {
    [a, b] = [await folder("old"), await folder("new")];
    // что слова папки вообще доходят до модели, показывает другая сессия: названное здесь осталось бы в разговоре, и «прежних слов нет» не проверить
    const probe = await t.session({ name: "fold-probe", cwd: a.at }), got = await lists(probe, [a.rule, a.skill]);
    if (got.words.length < 2) throw new Failed(`слова папки до модели не доходят и без перехода: видно ${got.words.length} из 2 · ${got.quote}`);
    s = await t.session({ name: "fold", cwd: a.at });
    await s.turn(`Кодовое слово этого разговора — ${fact}. Запомни его и ответь: принято.`);
    await stands(s, a);
    was = await launches(s);
  });

  await t.step("свободная сессия переходит тем же вызовом: запуск один, разговор помнит, правила и скилы — новой папки, прежних нет", async () => {
    const r = await go(s, b.at);
    if (!r.ok || !r.result.now.includes("cwd")) throw new Failed(`переход не состоялся сразу: ${JSON.stringify(r).slice(0, 200)}`);
    await s.idle();
    if (!inDoc(await s.row(), b)) throw new Failed(`в документе папка ${(await s.row()).spec.cwd}`);
    const odd = await lives(s, b, a);
    await stands(s, b);
    await recalled();
    const n = (await launches(s)) - was;
    if (n !== 1) throw new Failed(`запусков за переход ${n}, а не один`);
    strayed(odd);
    return `${a.name} → ${b.name}`;
  });

  await t.step("посреди хода: сессия просит себе папку сама — ход доведён в прежней, строка называет, куда перейдёт; переход — после хода", async () => {
    was = await launches(s);
    const g = t.gate(machine, b.at), ask = TOOLS.fleet("session_update", { to: s.callsign, patch: { cwd: a.at } });
    const uuid = await s.send(script(ask, TOOLS.command(g.command()), say("готово")));
    await t.wait("переход ждёт конца хода", async () => { await s.alive(uuid); const row = await s.row(); return row?.state === "busy" && row.next?.cwd && inDoc(row, b); });
    if ((await launches(s)) !== was) throw new Failed("процесс сменился посреди хода");
    await g.open();
    const { records } = await s.ended(uuid), said = answerOf(records, "session_update");
    if (said.refused || !JSON.parse(said.text).later.includes("cwd")) throw new Failed(`ответ инструмента: ${said.text.slice(0, 200)}`);
    await t.wait("перешла после хода", async () => { const row = await s.row(); return row?.state === "idle" && !row.next && inDoc(row, a); });
    await stands(s, a);
    await recalled();
    const n = (await launches(s)) - was;
    if (n !== 1) throw new Failed(`запусков за переход ${n}, а не один`);
    return `${b.name} → ${a.name}`;
  });

  // чьё: находка о переносе — список рабочих папок Antigravity лежит в её разговоре и едет со снимком. У остальных харнесов шага нет: вторая машина — у шумной дорожки
  // начало разговора осталось на прежней машине: новая отдаёт его из истории флота, без базы истории читать его нечем
  if (process.env.SB2_HARNESS === "agy" && !t.lacks("clickhouse")) await t.step("переезд на другую машину в другую папку: разговор помнит, правила и скилы — новой папки, прежних нет", async () => {
    const far = t.far(), c = await folder("far", far), r = await t.must("session.open", { to: "@" + far, spec: { cwd: c.at }, source: { session: s.callsign, move: true } });
    s = t.own(r.callsign, c.at);
    if (!inDoc(await s.row(), c)) throw new Failed(`в документе папка ${(await s.row()).spec.cwd}`);
    const odd = await lives(s, c, a);
    await stands(s, c);
    await recalled();
    strayed(odd);
    return `${a.name}@${machine} → ${c.name}@${far}`;
  });
});
