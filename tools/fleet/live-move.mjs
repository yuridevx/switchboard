// Перевод разговора между харнесами: node tools/fleet/live-move.mjs <флот> <устройство> <машина>
// Сессия на Claude Code получает кодовое слово, переводится на agy (session.update с провайдером gemini) и обратно: каждый новый харнес
// начинает свой разговор и знает прошлое только из истории, вложенной в первый ход. Разговор флота один, в нём по отметке на перевод.
// Провайдер и модель второго харнеса — SB2_MOVE_KEY и SB2_MOVE_MODEL (в коробке — аккаунты Antigravity на двойнике модели).
import { check, Failed, LIVE_PROJECT } from "./harness.mjs";
import { said as has, say, turn as script } from "./turn.mjs";

const other = { key: process.env.SB2_MOVE_KEY || "gemini", model: process.env.SB2_MOVE_MODEL || "gemini-4-hydrogen-high" };
const short = (v, n = 120) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, n);

await check(async (t) => {
  const { tag } = t;
  const word = "перевод-" + tag;
  let s, home, talk;

  await t.step("сессия на первом харнесе знает кодовое слово", async () => {
    // второй харнес идёт на аккаунтах флота: аккаунт сессия получает только через проект
    s = await t.session({ name: "move", project: LIVE_PROJECT });
    const row = await s.row();
    home = { key: row.spec.key, model: row.spec.model };
    const reply = await s.turn(script(say("кодовое слово: " + word)));
    if (!reply.has()) throw new Failed(`в ответе нет метки проверки ${tag}`);
    talk = (await s.records())[0].talk;
    return `${home.key} · ${home.model} · разговор ${talk}`;
  });

  /** Перевод: провайдер другого харнеса в документе; ждём отметку «открыт историей» в том же разговоре и свободную сессию. */
  const move = async (to) => {
    const before = (await s.records()).length;
    const r = await t.must("session.update", { to: s.callsign, patch: to });
    const mark = await t.wait("отметка перевода в разговоре", async () => (await s.records()).slice(before).find((x) => x.kind === "mark" && x.what === "open" && x.way === "history"));
    await s.idle();
    return { r, mark };
  };
  /** Ход нового харнеса после перевода: принят и кончен — ответ его последней записью. Слово из вложенной истории (своей памяти о нём у харнеса нет)
   *  называет двойник модели; слов настоящей модели проверка не читает. */
  const recall = async () => {
    const reply = await s.turn(script(say("помню: {в контексте кодовое слово}")));
    const { records } = reply;
    if (reply.end.stop !== "done") throw new Failed(`ход после перевода: ${short(reply.end)}`);
    if (t.lacks("mind") && !has(reply.scripted, tag)) throw new Failed(`слово из истории не названо: ${short(reply.scripted)}`);
    // вложение записью не становится: входящие разговора — слова проверки, без истории
    const said = (await s.records()).filter((x) => x.kind === "in").find((x) => x.text.includes("История этого разговора"));
    if (said) throw new Failed(`история попала в запись входящего: ${short(said.text)}`);
    return records.findLast((x) => x.kind === "out");
  };

  await t.step("перевод на второй харнес: отметка в том же разговоре называет оба харнеса; ход нового харнеса принят и кончен в том же разговоре", async () => {
    const { mark } = await move(other);
    if (mark.talk !== talk) throw new Failed(`отметка в разговоре ${mark.talk}, разговор сессии — ${talk}`);
    if (!mark.harness || !mark.was || mark.harness === mark.was) throw new Failed(`отметка: ${short(mark)}`);
    const out = await recall();
    if (out.harness !== mark.harness || out.talk !== talk) throw new Failed(`ответ после перевода: харнес ${out.harness}, разговор ${out.talk}`);
    return `${mark.was} → ${mark.harness} · место отметки ${mark.seq} · ответ на месте ${out.seq}`;
  });

  await t.step("перевод обратно: вторая отметка; ход первого харнеса принят и кончен, места записей идут подряд", async () => {
    const { mark } = await move(home);
    const out = await recall();
    const all = await s.records();
    const marks = all.filter((x) => x.kind === "mark" && x.what === "open" && x.way === "history");
    if (marks.length !== 2 || marks[1].harness !== marks[0].was || marks[1].was !== marks[0].harness) throw new Failed(`отметки перевода: ${short(marks.map((m) => `${m.was}→${m.harness}`))}`);
    if (all.some((x, i) => x.seq !== i + 1 || x.talk !== talk)) throw new Failed("места записей разговора не подряд или разговор не один");
    if (out.harness !== mark.harness) throw new Failed(`ответ после возврата: харнес ${out.harness}`);
    return `${marks.map((m) => `${m.was} → ${m.harness}`).join(" · ")} · записей ${all.length}`;
  });
});
