// Живая проверка длинного ответа инструмента: node tools/fleet/live-long.ts <флот> <устройство> <машина>
// Чтение длинного разговора приходит модели текстом хода, а не файлом: предел ответа у каждого харнеса свой, сервер инструментов укладывается в общий.
import { ANSWER_MAX, type TalkRecord } from "@sb/protocol";
import { check, Failed, HARNESS, TOOLS } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

const short = (v: string, n = 60) => v.replace(/\s+/g, " ").slice(0, n);

await check(async (t: any) => {
  // чьё: page/d-one-api, «Ответ влезает» — 45 из 100 чтений разговора модель получала файлом. Что дошло до модели, говорит она сама: двойник
  // коробки отвечает итогом вызова слово в слово
  await t.step("разговор в 200 длинных записей приходит модели текстом хода с cut, а чтение с before доходит до его начала без пропусков; запросу отдаются все 200", async () => {
    const lines = 100, long = "node -e \"console.log('длинная строка '.repeat(100))\"";
    const source = await t.session({ name: "cm-long", key: "box", model: "box-1" }), reader = await t.session({ name: "cm-read" });
    await source.turn(script(...Array.from({ length: lines }, () => HARNESS.claude.command(long)), say("готово")));
    const last = ((await source.records()) as TalkRecord[]).at(-1)!.seq, whole = await source.history(last, 200);
    if (whole.records.length !== 200) throw new Failed(`запросу отдано записей ${whole.records.length}, нужно 200`);
    const got = await reader.turn(script(TOOLS.fleet("session_history", { to: source.callsign, limit: 200 }), say("{итог 1}"))), text = got.scripted as string;
    /** Ответ инструмента из текста, который видела модель: Codex показывает его вложенным в свой вывод строкой JSON. */
    const read = (what: string): { cut: boolean; records: TalkRecord[] } => {
      const from = (mark: string) => JSON.parse(what.slice(what.indexOf(mark), what.lastIndexOf("}") + 1));
      try { return what.includes('{"content"') ? JSON.parse(from('{"content"').content[0].text) : from('{"talk"'); } catch { throw new Failed(`до модели дошёл не ответ, ${what.length} знаков: ${short(what, 160)} … ${short(what.slice(-160), 160)}`); }
    };
    let part = read(text);
    if (!part.cut || part.records.at(-1)!.seq !== last || text.length > ANSWER_MAX) throw new Failed(`cut ${part.cut}, последняя запись ${part.records.at(-1)!.seq} из ${last}, знаков ${text.length}`);
    const seen = part.records.map((r) => r.seq);
    let reads = 1;
    while (part.cut) {
      part = read((await t.mcp("tools/call", { name: "session_history", arguments: { to: source.callsign, limit: 200, before: seen[0] } })).content[0].text as string);
      seen.unshift(...part.records.map((r) => r.seq));
      reads++;
    }
    const all = ((await source.records()) as TalkRecord[]).map((r) => r.seq);
    if (String(seen) !== String(all)) throw new Failed(`прочитано ${seen.length} записей из ${all.length}: ${seen.slice(0, 5)} … ${seen.slice(-5)}`);
    return `модели — ${text.length} знаков, ${read(text).records.length} записей; до начала — ${reads} чтений, ${seen.length} записей`;
  });
});
