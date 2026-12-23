// Живая проверка «предел памяти сессии»: node tools/fleet/live-ram.mjs [флот] [устройство] [машина]
// Память кончилась — ядро ОС убивает жадную программу своей сессии; процесс самой сессии и соседняя сессия живы. Предел поднимается на ходу.
// Изредка ядро следом снимает и сессию: память убитой программы ещё 1–4 мс числится занятой, и попросившему её в этот миг ядро ищет новую
// жертву (тикет pmx6r0757-w1132: 1 раз из 1560 на ядре 6.8, до 81 из 100 на 7.0). Это поступок ядра, а не флота: шаг «не проверен» —
// но только когда ядро записало не меньше двух снятий, а сессия поднялась сама и отвечает.
import { answerOf, check, Failed, Unproven } from "./harness.mjs";
import { say, tool, turn } from "./turn.mjs";

const RAM = 1, MORE = 3, TAKE = 1_600; // ГБ, ГБ, МБ
/** Программа, которая берёт память кусками по 50 МБ и держит её: пустые страницы ОС не считает, поэтому куски заполнены. */
const eat = tool("Bash", { command: `node -e "const a=[];for(let i=0;i<${TAKE / 50};i++)a.push(Buffer.alloc(50<<20,1));console.log('took',a.length*50)"` });
/** Сколько процессов ядро сняло за нехватку памяти в группах программ машины: группа самой сессии уходит вместе с её процессом, счёт остаётся у общей. */
const KILLS = `const own=fs.readFileSync("/proc/self/cgroup","utf8").trim().split("::")[1];console.log(/^oom_kill (\\d+)/m.exec(fs.readFileSync("/sys/fs/cgroup"+own.slice(0,own.lastIndexOf("/p/")+2)+"/memory.events","utf8"))[1])`;

await check(async (t) => {
  const near = await t.session({ name: "near" }), greedy = await t.session({ name: "greedy", ram: RAM });
  const launches = async (s) => (await t.journal({ session: s.callsign })).filter((l) => l.msg === "launch").length;
  const kills = async () => Number(await t.node(greedy.machine, KILLS));
  const eaten = async () => {
    const { end, records } = await greedy.turn(turn(eat, say("готово")));
    return { end, got: end.stop === "done" ? answerOf(records, "Bash") : undefined };
  };
  const alive = async (s) => {
    const { end } = await s.turn(turn(say("жива")));
    if (end.stop !== "done") throw new Failed(`${s.callsign}: ход кончился — ${end.stop} ${end.why ?? ""}`);
  };
  let born = 1;

  await t.step(`программа берёт ${TAKE} МБ при пределе ${RAM} ГБ: убита она одна, процессы своей и соседней сессии те же`, async () => {
    const before = await kills();
    const { end, got } = await eaten();
    const killed = (await kills()) - before;
    await alive(near);
    if ((await launches(near)) !== 1) throw new Failed("процесс соседней сессии сменился");
    if (!got) {
      const gone = (await t.journal({ session: greedy.callsign })).filter((l) => l.msg === "session_exited");
      if (gone.length !== 1 || !/SIGKILL/.test(gone[0].exit) || killed < 2) throw new Failed(`ход кончился — ${end.stop} ${end.why ?? ""}; ядро сняло за память: ${killed}; ${gone.map((l) => `${l.why} · ${l.exit}`).join(" | ") || "процесс сессии не выходил"}`);
      await greedy.idle();
      await alive(greedy);
      if ((born = await launches(greedy)) !== 2) throw new Failed(`запусков процесса у жадной: ${born}`);
      throw new Unproven("следом за программой ядро сняло и процесс сессии; она поднялась сама и отвечает", "ядро: сняло и сессию", { real: true });
    }
    // 137 — «убита сигналом KILL»: так ядро ОС снимает программу сверх предела
    if (got.text.includes(`took ${TAKE}`) || !/\b137\b/.test(got.text)) throw new Failed(`программа не убита: ${got.text.slice(0, 160)}`);
    if ((await launches(greedy)) !== 1) throw new Failed("процесс сессии сменился");
    return `итог программы: ${got.text.split("\n")[0].slice(0, 80)}`;
  });

  await t.step(`предел поднят до ${MORE} ГБ на ходу: та же программа дошла до конца, процесс тот же`, async () => {
    const r = await t.must("session.update", { to: greedy.callsign, patch: { ram: MORE } });
    if (r.now.join() !== "ram" || r.later.length) throw new Failed(`ответ на правку: ${JSON.stringify(r)}`);
    const { end, got } = await eaten();
    if (!got) throw new Failed(`ход кончился — ${end.stop} ${end.why ?? ""}`);
    if (!got.text.includes(`took ${TAKE}`)) throw new Failed(`итог программы: ${got.text.slice(0, 160)}`);
    if ((await launches(greedy)) !== born) throw new Failed("процесс сессии сменился");
    return got.text.trim();
  });
});
