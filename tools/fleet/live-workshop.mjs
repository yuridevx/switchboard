// Живая проверка «мастерская: тикет на доске»: node tools/fleet/live-workshop.mjs [флот] [устройство] [машина]
// Поток между частями. Человек кладёт тикет на доску проекта-мастерской; две сессии проекта берут его инструментом флота: первая
// становится держателем, второй — отказ словом с её именем. Действие с тикетом служба пишет строкой в историю флота: событие «взял»
// с номером тикета, доской и держателем читается оттуда — этот шаг идёт, когда у места есть ClickHouse.
// Определение мастерской — в репозитории кусочков коробки.
import { REPO } from "../box/github.mjs";
import { BOARD, FOLDER, PROJECT } from "../box/workshop.mjs";
import { answerOf, check, Failed } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

await check(async (t) => {
  const { tag } = t;
  const since = Date.now();
  let id, first, second;

  await t.step("определение мастерской применено; человек кладёт тикет на доску — он свободен", async () => {
    await t.must("workshop.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    id = (await t.must("board.do", { do: "post", project: PROJECT, board: BOARD, title: `Проверка мастерской ${tag}` })).id;
    t.defer(`тикет ${id}`, async (go) => {
      const r = await go("board.do", { do: "close", ticket: id, outcome: "false", line: "проверка кончилась" });
      return r.ok || r.error === "closed" ? undefined : r;
    });
    const row = (await t.must("board.get", { project: PROJECT, board: BOARD })).boards[0].tickets.find((x) => x.id === id);
    if (row?.state !== "free") throw new Failed(`тикета нет на доске свободным: ${JSON.stringify(row)}`);
    return `${id} на доске ${BOARD}`;
  });

  await t.step("две сессии берут один тикет: первая — держатель, второй — отказ с её именем", async () => {
    [first, second] = await Promise.all([t.session({ name: "shop-a", project: PROJECT }), t.session({ name: "shop-b", project: PROJECT })]);
    const take = tool("mcp__fleet__board_do", { do: "take", ticket: id });
    const took = answerOf((await first.turn(script(take, say("взято")))).records, "board_do");
    if (took.refused) throw new Failed(`первая сессия тикет не взяла: ${took.text.slice(0, 300)}`);
    const refused = await second.refusal(take);
    if (!refused.includes("taken") || !refused.includes(first.callsign)) throw new Failed(`отказ второй сессии не называет держателя ${first.callsign}: ${refused.slice(0, 300)}`);
    const got = (await t.must("board.get", { ticket: id })).ticket;
    if (got.state !== "taken" || got.holder !== first.callsign) throw new Failed(`держатель не первая сессия: ${JSON.stringify({ state: got.state, holder: got.holder })}`);
    return `держит ${first.callsign} · отказ taken у ${second.callsign}`;
  });

  if (!t.lacks("clickhouse")) await t.step("событие «взял» стоит в истории флота: номер тикета, проект, доска и держатель", async () => {
    let seen = 0;
    const line = await t.wait("строка «взял» в истории флота", async () => {
      const { lines } = await t.must("log.query", { msg: "ticket", session: first.callsign, since });
      seen = lines.length;
      return lines.find((l) => l.kind === "take" && l.data?.ticket === id);
    }, () => `строк о тикетах у ${first.callsign}: ${seen}`);
    if (line.data.project !== PROJECT || line.data.board !== BOARD || !line.data.holder) throw new Failed(`строка «взял» без проекта, доски или держателя: ${JSON.stringify(line.data)}`);
    return `${id}: взял · доска ${line.data.board} · держатель ${line.data.holder}`;
  });
});
