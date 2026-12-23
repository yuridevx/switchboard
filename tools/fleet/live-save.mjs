// Живая проверка срока сохранения: node tools/fleet/live-save.mjs [флот] [устройство] [машина]
// Дизайн «Машины и места», шаг 2: разговор, о сохранении которого никто не просил, уходит в архив не позже двух минут от первой перемены.
// Срок здесь и есть свойство: проверка стоит на нём, а не работает, — поэтому она своя, на ждущей дорожке, а не хвост чужой.
import { check, Failed } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

await check(async (t) => {
  const s = await t.session({ name: "saved" });
  await t.step("разговор сохранился сам", async () => {
    await s.turn(script(say("тут")));
    const { machine, callsign: session } = s, talk = (await s.records()).at(-1).talk;
    // минутный обход мог застать сессию между открытием и первой записью: такая точка верна, но разговора в ней ещё нет — ждём точку с записями
    let p, at;
    await t.wait("точка разговора по сроку: строка в журнале машины и запись в архиве", async () => {
      const { lines } = await t.must("machine.journal", { to: `@${machine}`, session, limit: 200 }), { points } = await t.must("points.list", { talk });
      at = points.find((x) => x.seq && lines.some((l) => l.msg === "point" && l.waited > 0 && l.point === x.point));
      return at && (p = lines.find((l) => l.msg === "point" && l.point === at.point));
    });
    // сколько она ждала сверх срока, решает очередь снимков всей машины — соседи по коробке, а не эта сессия
    if (p.level !== "info") throw new Failed(`точка: ${p.why ?? ""}`);
    return `точка ${p.point} — запись ${at.seq}; ждала ${p.waited} мс, снималась ${p.ms} мс`;
  });
});
