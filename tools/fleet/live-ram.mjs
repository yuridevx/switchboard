// Живая проверка «предел памяти сессии»: node tools/fleet/live-ram.mjs [флот] [устройство] [машина]
// Память кончилась — ядро ОС убивает жадную программу своей сессии; процесс самой сессии и соседняя сессия живы. Предел поднимается на ходу.
import { answerOf, check, Failed } from "./harness.mjs";
import { say, tool, turn } from "./turn.mjs";

const RAM = 1, MORE = 3, TAKE = 1_600; // ГБ, ГБ, МБ
/** Программа, которая берёт память кусками по 50 МБ и держит её: пустые страницы ОС не считает, поэтому куски заполнены. */
const eat = tool("Bash", { command: `node -e "const a=[];for(let i=0;i<${TAKE / 50};i++)a.push(Buffer.alloc(50<<20,1));console.log('took',a.length*50)"` });

await check(async (t) => {
  const near = await t.session({ name: "near" }), greedy = await t.session({ name: "greedy", ram: RAM });
  const launches = async (s) => (await t.must("machine.journal", { to: "@" + t.machine, session: s.callsign, limit: 200 })).lines.filter((l) => l.msg === "launch").length;
  const eaten = async () => {
    const { end, records } = await greedy.turn(turn(eat, say("готово")));
    if (end.stop !== "done") throw new Failed(`ход кончился — ${end.stop} ${end.why ?? ""}`);
    return answerOf(records, "Bash");
  };

  await t.step(`программа берёт ${TAKE} МБ при пределе ${RAM} ГБ: убита она одна, процессы своей и соседней сессии те же`, async () => {
    const got = await eaten();
    // 137 — «убита сигналом KILL»: так ядро ОС снимает программу сверх предела
    if (got.text.includes(`took ${TAKE}`) || !/\b137\b/.test(got.text)) throw new Failed(`программа не убита: ${got.text.slice(0, 160)}`);
    const next = await near.turn(turn(say("жива")));
    if (next.end.stop !== "done") throw new Failed(`соседняя сессия: ход кончился — ${next.end.stop}`);
    const born = [await launches(greedy), await launches(near)];
    if (born.join() !== "1,1") throw new Failed(`запусков процесса у жадной и соседней: ${born.join(" и ")}`);
    return `итог программы: ${got.text.split("\n")[0].slice(0, 80)}`;
  });

  await t.step(`предел поднят до ${MORE} ГБ на ходу: та же программа дошла до конца, процесс тот же`, async () => {
    const r = await t.must("session.update", { to: greedy.callsign, patch: { ram: MORE } });
    if (r.now.join() !== "ram" || r.later.length) throw new Failed(`ответ на правку: ${JSON.stringify(r)}`);
    const got = await eaten();
    if (!got.text.includes(`took ${TAKE}`)) throw new Failed(`итог программы: ${got.text.slice(0, 160)}`);
    if ((await launches(greedy)) !== 1) throw new Failed("процесс сессии сменился");
    return got.text.trim();
  });
});
