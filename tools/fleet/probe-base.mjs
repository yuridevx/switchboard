// Проба (не в репо): флот при лежащей базе истории. node tools/fleet/probe-base.mjs box cli m1 m2
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { killHolders, killTree } from "../box/holders.mjs";
import { PROJECT as DOCS, FOLDER, KEEPER, KIND, TAG, EVENTS } from "../box/docs.mjs";
import { place } from "../box/programs.mjs";
import { dev, fleetEnv } from "../dev.mjs";
import { answerOf, check, HARNESS, TOOLS } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

const MODE = process.env.CH_MODE, NAME = process.env.CH_NAME, CH = process.env.CH_ADDR, DOWN = Number(process.env.DOWN_MIN ?? 1) * 60_000;
const sh = (c) => execSync(c, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const down = () => MODE === "pause" ? sh(`docker pause ${NAME}`) : MODE === "full" ? sh(`docker run --rm -v ch-full:/d ubuntu:24.04 sh -c 'dd if=/dev/zero of=/d/fill bs=1M 2>&1 | tail -1; df -h /d | tail -1'`) : sh(`docker stop -t 5 ${NAME}`);
const up = () => MODE === "pause" ? sh(`docker unpause ${NAME}`) : MODE === "full" ? sh(`docker run --rm -v ch-full:/d ubuntu:24.04 rm /d/fill`) : sh(`docker start ${NAME}`);
const ask = async (sql) => { const r = await fetch(CH + "/?query=" + encodeURIComponent(sql), { headers: { authorization: "Basic " + btoa("default:box") }, signal: AbortSignal.timeout(20_000) }); const x = await r.text(); if (!r.ok) throw new Error(x.slice(0, 200)); return x.trim(); };
const short = (v, n = 260) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, n);
const state = path.dirname(dev), nap = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().slice(11, 19);

await check(async (t) => {
  const { tag } = t;
  let phase = "есть";
  /** Действие со временем и исходом; пробу не останавливает. */
  const go = async (name, fn, limit = 150_000) => {
    const at = Date.now();
    let word;
    try {
      const v = await Promise.race([fn(), nap(limit).then(() => { throw new Error(`НЕ ДОЖДАЛАСЬ за ${limit / 1000} с`); })]);
      word = "✓ " + short(v ?? "");
      return v ?? true;
    } catch (e) { word = "✗ " + short(e?.message ?? e, 420); } finally { console.log(`[${stamp()}] ${phase} · ${name} · ${Date.now() - at} мс · ${word}`); }
  };
  const call = async (type, f = {}) => { const r = await t.call(type, f); if (!r.ok) throw new Error(`${r.error}: ${r.why ?? ""}${r.hint ? " · " + r.hint : ""}`); return r.result; };
  const journal = async (m, f) => (await call("machine.journal", { to: "@" + m, limit: 1000, ...f })).lines;
  const CODEX = { key: "chatgpt", model: process.env.SB2_CODEX_MODEL }, AGY = { key: "gemini", model: process.env.SB2_AGY_MODEL };

  /* машины «новый компьютер» */
  const keeper = Buffer.from(await (await fetch((await call("builds.keeper", { os: "linux", arch: "amd64" })).url)).arrayBuffer());
  const box = (machine) => {
    const home = path.join(state, machine), work = path.join(os.tmpdir(), `sb2-${machine}`);
    let child, gone = true;
    return {
      machine, work,
      async install(again) {
        const { invite } = await call("invite", { addr: "@" + machine, ...(again ? { again: true } : {}) });
        fs.mkdirSync(home, { recursive: true });
        place(process.env.SB2_BOX_PROGRAMS, home);
        fs.writeFileSync(path.join(home, "machine.key"), (await call("redeem", { invite })).key + "\n");
        fs.writeFileSync(path.join(home, "keeper.json"), JSON.stringify({ base: fleetEnv.SB2_BASE, machine }));
        const bin = path.join(home, "keeper"); fs.writeFileSync(bin, keeper); fs.chmodSync(bin, 0o755);
        const run = () => { const p = (child = spawn(bin, ["run"], { cwd: home, detached: true, stdio: "ignore", env: { ...process.env, SB_HOME: home } })); p.on("exit", (c) => { if (c === 3 && !gone && p === child) run(); }); };
        gone = false; run();
      },
      kill() { gone = true; if (child) killTree(child.pid); killHolders(home); if (child) killTree(child.pid); fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); },
      log() { try { return fs.readdirSync(path.join(home, "journal")).filter((f) => /^(host|keeper)-/.test(f)).flatMap((f) => fs.readFileSync(path.join(home, "journal", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((l) => l.level !== "info").sort((a, b) => a.t - b.t); } catch (e) { return [{ msg: "журнала нет", why: e.message }]; } },
    };
  };
  const online = async (m, ms = 90_000) => { for (const end = Date.now() + ms; Date.now() < end; await nap(500)) if ((await call("fleet.list", { machine: m })).machines[0]?.online) return `${m} на связи`; throw new Error(`${m} не на связи за ${ms / 1000} с`); };

  const open = (name, more) => t.session({ name, ...more });
  const echo = (s, w, T = TOOLS) => s.turn(script(T.command(`echo ${w}`), say(`${w}: {прошлый итог}`)));
  const S = {};
  const everything = async (n) => {
    const d = `${n}${tag}`;
    await go("ход сессии с командой", async () => (await echo(S.main, "one" + n)).quote);
    await go("открыть новую сессию и её первый ход", async () => { const s = (S["new" + n] = await open("new" + n)); return (await echo(s, "new" + n)).quote; });
    await go("открыть новую сессию на Codex", async () => { const s = await open("ncx" + n, CODEX); return (await s.turn(script(say("codex " + n)))).quote; });
    for (const [to, doc] of [["Codex", CODEX], ["Antigravity", AGY]]) await go(`смена Claude → ${to} у недавнего разговора, ход помнит слово`, async () => {
      const s = S[`sw${to}${n}`], had = (await s.records()).length;
      const u = await call("session.update", { to: s.callsign, patch: doc });
      const r = await s.turn(script(say(`{в контексте fact-${to}${n}}`)));
      const bad = (await journal("m1", { session: s.callsign, limit: 200 })).filter((l) => l.level !== "info").map((l) => `${l.msg}: ${l.why}`);
      return { помнит: r.scripted.includes(`fact-${to}${n}`), row: (await s.row()).spec.model, предупреждения: bad.slice(0, 3), had, u: u.later };
    });
    await go("смена Claude → Codex у давнего разговора (на машине записей уже нет)", async () => {
      const s = S["old" + n];
      const u = await call("session.update", { to: s.callsign, patch: CODEX });
      const id = await s.send(script(say(`{в контексте fact-old${n}}`)));
      let last; for (const end = Date.now() + 100_000; Date.now() < end; await nap(700)) {
        const w = await call("session.watch", { to: s.callsign, after: S["oldseq" + n] }); await call("session.unwatch", { to: s.callsign });
        const rec = (w.events ?? []).filter((e) => "kind" in e), i = rec.findIndex((x) => x.kind === "in" && x.id === id), e = i >= 0 && rec.slice(i).find((x) => x.kind === "end");
        last = rec.slice(-3).map((r) => `${r.kind} ${short(r.text ?? r.parts ?? r.what ?? "", 80)}`);
        if (e) { const txt = JSON.stringify(rec.slice(i)); return { помнит: txt.replace(/"kind":"in".*?\}/, "").split(`fact-old${n}-word`).length > 1, конец: e.stop, модель: (await s.row()).spec.model, u: u.later, last }; }
      }
      throw new Error(`хода нет · ${JSON.stringify(last)} · ${short((await journal("m1", { session: s.callsign, limit: 100 })).filter((l) => l.level !== "info").map((l) => `${l.msg}: ${l.why}`))}`);
    });
    await go("форк недавнего разговора (Claude, та же машина)", async () => { const r = await call("session.open", { to: "@m1", spec: { name: `fork${d}` }, source: { session: S.src.callsign } }); const s = t.own(r.callsign, S.src.cwd); await s.idle(); return (await s.turn(script(say(`{в контексте fact-src}`)))).quote; });
    await go("форк давнего разговора (та же программа)", async () => { const r = await call("session.open", { to: "@m1", spec: { name: `fold${d}` }, source: { session: S["oldf"].callsign } }); const s = t.own(r.callsign, S.oldf.cwd); await s.idle(); return (await s.turn(script(say(`{в контексте fact-oldf}`)))).quote; });
    await go("форк на другую программу (Claude → Codex)", async () => { const r = await call("session.open", { to: "@m1", spec: { name: `fcx${d}`, ...CODEX }, source: { session: S.src.callsign } }); const s = t.own(r.callsign, S.src.cwd); await s.idle(); return (await s.turn(script(say(`{в контексте fact-src}`)))).quote; });
    await go("точка архива сохранена", async () => call("points.save", { to: S.src.callsign, label: "проба" + n }));
    await go("подъём копии из архива на другой машине", async () => { const cwd = `${await t.tmp("m2")}/raised-${d}`; const r = await call("session.open", { to: "@m2", spec: { name: `raised${d}`, cwd }, source: { session: S.src.callsign } }); const s = t.own(r.callsign, cwd); await s.idle(); return (await s.turn(script(say(`{в контексте fact-src}`)))).quote; });
    await go("перенос сессии на другую машину", async () => { const m = S["mv" + n], cwd = `${await t.tmp("m2")}/moved-${d}`; const r = await call("session.open", { to: "@m2", spec: { cwd }, source: { session: m.callsign, move: true } }); const s = t.own(r.callsign, cwd); await s.idle(); return r.callsign; });
    await go("откат разговора на сообщение назад", async () => { const s = S["rw" + n]; const first = (await s.records()).filter((r) => r.kind === "in").at(-1); await call("session.rewind", { to: s.callsign, upto: first.id }); await s.idle(); return (await s.turn(script(say("после отката")))).quote; });
    await go("убрать сессию", async () => { await call("session.remove", { to: S["rm" + n].callsign }); await nap(3000); return (await journal("m1", { session: S["rm" + n].callsign, limit: 20 })).map((l) => `${l.msg} ${l.why ?? ""}`).slice(0, 4); });
    await go("чтение истории разговора", async () => `записей ${(await call("session.history", { to: S.main.callsign, limit: 50 })).records.length}`);
    await go("лента с машины (как открывает страница)", async () => { const w = await call("session.watch", { to: S.main.callsign, after: 0 }); await call("session.unwatch", { to: S.main.callsign }); return `событий ${w.events?.length} разрыв ${!!w.gap}`; });
    await go("лента давнего разговора с машины", async () => { const w = await call("session.watch", { to: S["oldf"].callsign, after: 0 }); await call("session.unwatch", { to: S["oldf"].callsign }); return `событий ${w.events?.length ?? 0} разрыв ${!!w.gap}`; });
    await go("поиск по разговорам", async () => `найдено ${(await call("talk.find", { q: "fact-src" })).talks.length}`);
    await go("«Расход»", async () => `строк ${(await call("analytics.query", { by: "day", since: "2026-12-01", until: "2026-12-31" })).rows.length}`);
    await go("состояние базы", async () => call("analytics.state"));
    await go("журнал флота log.query", async () => `строк ${(await call("log.query", { limit: 20 })).lines.length}`);
    await go("журнал машины", async () => `строк ${(await journal("m1", { limit: 20 })).length}`);
    /* доски */
    const lead = S.lead, kid = S.kid, tool = (f) => TOOLS.fleet("board_do", f);
    const post = await go("доска: завести тикет (сессия, инструментом)", async () => { const r = await lead.turn(script(tool({ do: "post", board: EVENTS, title: `Тикет ${d}`, gist: "проба", ready: "когда надо", in: "1h", or: "сниму" }), say("ок"))); return JSON.parse(answerOf(r.records, "board_do").text); });
    const id = post?.id;
    await go("доска: взять", async () => answerOf((await lead.turn(script(tool({ do: "take", ticket: id }), say("ок")))).records, "board_do").text);
    await go("доска: дописать строку", async () => answerOf((await lead.turn(script(tool({ do: "add", ticket: id, line: "строка " + d }), say("ок")))).records, "board_do").text);
    const words = await go("слово человека: сообщение сессии", async () => { const u = await lead.send(script(say("слышу " + d))); await lead.ended(u); S["word" + n] = u; return u; });
    await go("доска: дописать со словом человека, сказанным сейчас", async () => answerOf((await lead.turn(script(tool({ do: "add", ticket: id, line: "со словом", word: { session: lead.callsign, id: words } }), say("ок")))).records, "board_do").text);
    await go("доска: дописать со словом человека, сказанным до отказа базы", async () => answerOf((await lead.turn(script(tool({ do: "add", ticket: id, line: "со словом", word: { session: lead.callsign, id: S.early } }), say("ок")))).records, "board_do").text);
    await go("доска: закрыть снятым", async () => answerOf((await lead.turn(script(tool({ do: "close", ticket: id, outcome: "dropped", line: "проба" }), say("ок")))).records, "board_do").text);
    await go("доска: прочитать", async () => `тикет ${(await call("board.get", { ticket: id })).ticket.state}, досок ${(await call("board.get", { project: DOCS })).boards.length}`);
    await go("поручение: дать, получить ответ, принять", async () => {
      const r = JSON.parse(answerOf((await lead.turn(script(tool({ do: "post", to: kid.callsign, title: `Поручение ${d}`, gist: script(tool({ do: "give", ticket: "{поручение}", line: "готово-" + d }), say("вернула")), ready: "ответ" }), say("дала")))).records, "board_do").text);
      for (const end = Date.now() + 60_000; Date.now() < end; await nap(500)) { const x = (await call("board.get", { ticket: r.id })).ticket; if (x.holder === lead.callsign) { await lead.idle(); return { id: r.id, принято: answerOf((await lead.turn(script(tool({ do: "close", ticket: r.id, outcome: "done", line: "ок" }), say("ок")))).records, "board_do").text }; } }
      throw new Error("не вернулось: " + short((await call("board.get", { ticket: r.id })).ticket.lines.at(-1)));
    });
    await go("побудка роли стуком", async () => { const w = "knock-" + d, r = await call("role.knock", { project: DOCS, role: KEEPER, text: w }); for (const end = Date.now() + 60_000; Date.now() < end; await nap(500)) { const x = await call("session.watch", { to: r.to, after: 0 }); await call("session.unwatch", { to: r.to }); if (JSON.stringify(x.events ?? []).includes(w)) return r.to + " получила"; } throw new Error("стук не дошёл"); });
    await go("запись памяти: файл → ветка", async () => {
      const mem = async (s) => (await journal(s.machine, { session: s.callsign, limit: 200 })).filter((l) => l.msg === "memory");
      const dir = String((await mem(S.writer)).find((l) => l.why === "start").dir), text = Buffer.from(`---\nname: probe-${d}\ndescription: проба ${d}\ntype: ${KIND}\ntags: [${TAG}]\n---\nПроба.\n`).toString("base64");
      const before = (await mem(S.writer)).filter((l) => l.why === "write").length;
      await S.writer.turn(script(HARNESS.claude.command(`node -e "const fs=require('fs');fs.mkdirSync('${dir}/${FOLDER}/memory',{recursive:true});fs.writeFileSync('${dir}/${FOLDER}/memory/probe-${d}.md',Buffer.from('${text}','base64'))"`), say("записано")));
      for (const end = Date.now() + 60_000; Date.now() < end; await nap(500)) { const w = (await mem(S.writer)).filter((l) => l.why === "write"); if (w.length > before) { const l = w.sort((a, b) => b.t - a.t)[0]; const c = l.commit; for (const e2 = Date.now() + 60_000; Date.now() < e2; await nap(500)) if ((await mem(S.reader)).some((x) => x.why === "changed" && x.at === c)) return `${l.state}, вторая машина увидела`; return `${l.state} ${l.word ?? ""}, вторая машина не увидела`; } }
      throw new Error("строки записи нет");
    });
    await go("перезапуск процесса сессии по просьбе", async () => { await call("session.call", { to: S.main.callsign, method: "restart" }); await nap(1500); await S.main.idle(); return (await echo(S.main, "re" + n)).quote; });
    await go("перезапуск Host на m1, ход после", async () => {
      const k = ".keeper@m1", pid = (await call("keeper.state", { to: k })).host.pid;
      await call("part.restart", { to: k, part: "host" });
      for (const end = Date.now() + 90_000; ; await nap(300)) { if (Date.now() > end) throw new Error("Host не встал: " + short((await call("keeper.state", { to: k })).host)); const x = await call("keeper.state", { to: k }); if (x.host.state === "running" && x.host.pid !== pid) break; }
      const on = await online("m1"); await S.main.idle(); return `${on} · ${(await echo(S.main, "host" + n)).quote}`;
    });
    await go("книга метрик", async () => short(await call("book.get", { project: DOCS }).catch((e) => e.message)));
  };

  /** Разговор сессии пропадает с машины так, как после уборки файла: её строки забиты пробелами, индекс их не читает. */
  const forget = (talk) => { const f = path.join(state, "m1", "journal", `talk-${new Date().toISOString().slice(0, 10)}.jsonl`), b = fs.readFileSync(f); let n = 0; for (let i = 0; i < b.length;) { let e = b.indexOf(10, i); if (e < 0) e = b.length; if (b.subarray(i, e).includes(`"talk":"${talk}"`)) { b.fill(32, i, e); n++; } i = e + 1; } const fd = fs.openSync(f, "r+"); fs.writeSync(fd, b, 0, b.length, 0); fs.closeSync(fd); return n; };
  const lines = (m) => { const dir = path.join(state, m, "journal"), out = { talk: new Set(), log: 0 }; for (const f of fs.readdirSync(dir)) { if (!f.endsWith(".jsonl")) continue; for (const l of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) { if (!l.trim()) continue; if (f.startsWith("talk-")) { const r = JSON.parse(l); out.talk.add(r.talk + ":" + r.seq); } else out.log++; } } return out; };
  const bytes = (m) => { const dir = path.join(state, m, "journal"); return fs.readdirSync(dir, { recursive: true }).reduce((n, f) => { const s = fs.statSync(path.join(dir, String(f))); return n + (s.isFile() ? s.size : 0); }, 0); };

  await t.step("подготовка", async () => {
    await call("project.set", { project: "live", name: "Живые проверки", members: ["~owner@fleet.test"] }); await call("keys.route", { project: "live", all: true });
    await call("workshop.apply", { project: DOCS });
    const fact = async (name, word) => { const s = await open(name); await s.turn(`Запомни: ${word}-word`); return s; };
    S.main = await open("main");
    S.src = await fact("src", "fact-src"); S.oldf = await fact("oldf", "fact-oldf");
    for (const n of ["A", "B", "C"]) {
      S["swCodex" + n] = await fact("swc" + n.toLowerCase(), "fact-Codex" + n); S["swAntigravity" + n] = await fact("swa" + n.toLowerCase(), "fact-Antigravity" + n);
      S["old" + n] = await fact("old" + n.toLowerCase(), "fact-old" + n);
      for (const k of ["mv", "rw", "rm"]) { S[k + n] = await fact(k + n.toLowerCase(), "fact-" + k); }
      await S["rw" + n].turn(script(say("второй ход")));
    }
    S.lead = await open("lead", { project: DOCS }); S.kid = await open("kid", { project: DOCS });
    const W = { key: "claude", model: "claude-opus-5-5" };
    S.writer = await open("writer", { project: DOCS, tags: [TAG], ...W }); S.reader = await open("reader", { project: DOCS, tags: [TAG], machine: "m2" });
    S.early = await S.lead.send(script(say("раннее слово"))); await S.lead.ended(S.early);
    S.pc = box("pc" + tag); await S.pc.install(false); await online(S.pc.machine);
    S.onpc = await open("onpc", { machine: S.pc.machine, cwd: S.pc.work }); await echo(S.onpc, "pc");
    await call("points.save", { to: S.onpc.callsign }).catch(() => {});
    // история догнала всё; затем «давние» пропадают с машины
    for (const s of [S.oldf, S.oldA, S.oldB, S.oldC, S.lead, S.onpc]) { const seq = (await s.records()).at(-1).seq; await s.history(seq); if (s !== S.lead && s !== S.onpc) { const { talk } = (await s.records())[0]; S["n" + s.callsign] = forget(talk); for (const n of ["A", "B", "C"]) if (s === S["old" + n]) S["oldseq" + n] = seq; } }
    return `сессий ${Object.keys(S).length}`;
  });

  let was0, at0, at1;
  await t.step("база работает", async () => (await everything("A"), "конец"));
  await t.step("база лежит", async () => {
    was0 = { m1: bytes("m1"), m2: bytes("m2") }; at0 = Date.now();
    console.log("ВЫКЛЮЧЕНА", stamp(), down()); phase = "НЕТ";
    await everything("B");
    S.pc.kill(); await go("новый компьютер под прежним именем (Host забирает сессии)", async () => { await S.pc.install(true); return online(S.pc.machine, 60_000); });
    console.log("журнал нового компьютера:", S.pc.log().slice(-6).map((l) => `${l.part ?? ""} ${l.msg}: ${short(l.why ?? "", 220)}`).join("\n   "));
    await go("совсем новый компьютер", async () => { S.fresh = box("fr" + tag); await S.fresh.install(false); return online(S.fresh.machine, 60_000); });
    for (let k = 0; Date.now() - at0 < DOWN; k++) { if (k % 5 === 0) { await go("ход в простое", async () => (await echo(S.main, "tick" + k)).quote); await go("сессия на m2", async () => (await echo(S.reader, "tock" + k)).quote); } await nap(12_000); }
    await go("второй перезапуск Host на m1 в конце простоя", async () => { const k = ".keeper@m1", pid = (await call("keeper.state", { to: k })).host.pid; await call("part.restart", { to: k, part: "host" }); for (const end = Date.now() + 90_000; Date.now() < end; await nap(300)) { const x = await call("keeper.state", { to: k }); if (x.host.state === "running" && x.host.pid !== pid) return online("m1"); } throw new Error("не встал"); });
    console.log("новый компьютер к концу:", await online(S.pc.machine, 1500).catch((e) => e.message), "\n  ", S.pc.log().slice(-3).map((l) => `${l.msg}: ${short(l.why ?? "", 200)}`).join("\n   "));
    for (const m of ["m1", "m2"]) console.log(`журнал ${m}:`, (await journal(m, { since: at0, level: "warn" })).slice(-12).map((l) => `${l.msg} ${l.callsign ?? ""} ${short(l.why ?? "", 170)}`).join("\n   "));
    console.log("папка журнала выросла за простой:", bytes("m1") - was0.m1, bytes("m2") - was0.m2);
    return `лежала ${Math.round((Date.now() - at0) / 1000)} с`;
  });
  await t.step("база вернулась", async () => {
    at1 = Date.now(); console.log("ВКЛЮЧЕНА", stamp(), up()); phase = "ВЕРНУЛАСЬ";
    await go("база отвечает", async () => { for (;;) { if (await ask("SELECT 1").catch(() => "")) return "да"; await nap(300); } });
    await go("машины дослали всё накопленное", async () => {
      for (const end = Date.now() + 240_000; Date.now() < end; await nap(2000)) {
        const want = [...lines("m1").talk, ...lines("m2").talk], got = new Set((await ask("SELECT DISTINCT concat(talk, ':', toString(seq)) FROM sb2_talk")).split("\n")), miss = want.filter((x) => !got.has(x));
        const behind = (await call("machine.journal", { to: "@m1", limit: 5 })).lines.length;
        if (!miss.length) return `записей разговоров на машинах ${want.length}, в базе все; ждали ${Date.now() - at1} мс после включения`;
        S.miss = miss;
      }
      throw new Error(`не дошло ${S.miss.length}: ${S.miss.slice(0, 5)}`);
    }, 250_000);
    await nap(65_000);
    for (const m of ["m1", "m2"]) await go(`строки журнала ${m}`, async () => `в файлах ${lines(m).log}, в базе ${await ask(`SELECT uniqExact(file, pos, n) FROM sb2_log WHERE machine = '${m}' AND part != 'services'`)}`);
    await go("строки служб по минутам простоя (part = services)", async () => (await ask(`SELECT file, msg, countIf(at < fromUnixTimestamp64Milli(${at0})) AS do, countIf(at >= fromUnixTimestamp64Milli(${at0}) AND at < fromUnixTimestamp64Milli(${at1})) AS vo_vremya, countIf(at >= fromUnixTimestamp64Milli(${at1})) AS posle FROM sb2_log WHERE part IN ('services','platform') GROUP BY file, msg ORDER BY file, msg`)).split("\n").join(" | ").replaceAll("\t", " "));
    await go("повторов и дыр в разговорах", async () => ask("SELECT concat('разговоров ', toString(count()), ', с дырами ', toString(countIf(n != mx))) FROM (SELECT talk, uniqExact(seq) AS n, max(seq) AS mx FROM sb2_talk GROUP BY talk)"));
    await go("новый компьютер встал сам", () => online(S.pc.machine, 60_000));
    if (!(await online(S.pc.machine, 1000).catch(() => 0))) await go("новый компьютер: перезапустить Host просьбой part.restart", async () => { await call("part.restart", { to: `.keeper@${S.pc.machine}`, part: "host" }); return online(S.pc.machine, 60_000); });
    await go("сессия нового компьютера помнит", async () => { const row = (await call("fleet.list", { full: true })).sessions.find((x) => x.callsign === S.onpc.callsign); if (!row) throw new Error("сессии нет"); await S.onpc.idle(); return (await S.onpc.turn(script(say("{в контексте echo pc}")))).quote; });
    await go("слово человека, сказанное в простой, теперь принимается", async () => { const r = await S.lead.turn(script(TOOLS.fleet("board_do", { do: "post", board: EVENTS, title: "После " + tag, gist: "x", ready: "x", in: "1h", or: "сниму" }), say("ок"))); const id = JSON.parse(answerOf(r.records, "board_do").text).id; return answerOf((await S.lead.turn(script(TOOLS.fleet("board_do", { do: "add", ticket: id, line: "x", word: { session: S.lead.callsign, id: S.wordB } }), say("ок")))).records, "board_do").text; });
    await everything("C");
    await go("память убранной сессии", async () => (await journal("m1", { limit: 1000, since: at0 })).filter((l) => l.msg === "memory_drop").map((l) => `${l.callsign}: ${short(l.why, 160)}`));
    return "конец";
  });
  t.defer("свои машины", async (go2) => { for (const b of [S.pc, S.fresh]) b?.kill(); return { ok: true }; });
}, { budgetMs: DOWN + 40 * 60_000, lane: "одна" });
