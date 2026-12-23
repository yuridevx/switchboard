// Эталоны «Мастерской»: отказы — таблицей. Слово отказа и то, что в нём названо: по нему сессия и человек понимают, что поправить.
// чьё: код — правила определения и действий с тикетом; тикет pmx6r0757-w529: до него эти отказы не держал ни один тест.
import { expect, it } from "vitest";
import { act, apply, as, DEF, NUMBERED, post, ROLE, shop, ticket, wakes, WORKERS } from "../../test/coders.ts";
import { FILE } from "../../test/workshop.ts";

const { coder, "move-owner": owner } = DEF.roles;
const deaths = NUMBERED.numbers.deaths;
const roles = (more: object) => ({ ...DEF, roles: { ...DEF.roles, ...more } });
const numbered = (more: object) => ({ ...DEF, numbers: { deaths: { ...deaths, ...more } } });
const checks = (more: object) => ({ ...DEF, checks: { landed: { title: "код в стволе", at: "@laptop", run: "true", for: "60s", ...more } } });

it("определение не принято: отказ bad_workshop называет место и причину; действует прежнее", async () => {
  const { s, repo } = await shop();
  expect(await apply(s)).toMatchObject({ ok: true });
  const cases: [string, unknown, string[]][] = [
    ["файл не JSON", "{", ["workshop.json"]],
    ["определение другого проекта", { ...DEF, project: "other" }, ["project", "other", "site"]],
    ["роль с именем человека", roles({ human: ROLE }), ["roles.human"]],
    ["ключ, которого в договоре нет", roles({ coder: { ...coder, memory: true } }), ["roles.coder", "memory"]],
    ["один адрес у двух ролей", roles({ "move-owner": { ...owner, wake: { hook: "ci" } } }), ["roles.move-owner.wake.hook", "ci", "coder"]],
    ["тег не из словаря", roles({ coder: { ...coder, tags: ["fight"] } }), ["roles.coder.tags", "fight"]],
    ["роль ждёт числа, которого нет", roles({ coder: { ...coder, wake: { numbers: ["ghost"] } } }), ["roles.coder.wake.numbers", "ghost"]],
    ["хозяин доски — не роль", { ...DEF, boards: { ...DEF.boards, problems: { ...DEF.boards.problems, owner: "ghost" } } }, ["boards.problems.owner", "ghost"]],
    ["хозяин числа — не роль", numbered({ owner: "ghost" }), ["numbers.deaths.owner", "ghost"]],
    ["доски числа нет", numbered({ board: "ghost" }), ["numbers.deaths.board", "ghost"]],
    ["команда меры дольше предела", numbered({ check: { ...deaths.check, for: "2h" } }), ["numbers.deaths.check.for"]],
    ["машины проверки нет", checks({ at: "@nowhere" }), ["checks.landed.at", "nowhere"]],
    ["команда проверки дольше предела", checks({ for: "2h" }), ["checks.landed.for"]],
  ];
  for (const [what, def, named] of cases) {
    repo.files[FILE] = typeof def === "string" ? def : JSON.stringify(def);
    const r = await apply(s);
    expect(r, what).toMatchObject({ ok: false, error: "bad_workshop" });
    for (const word of named) expect((r as { why: string }).why, what).toContain(word);
  }
  // машина есть, но применяющий до неё не достаёт: Аня — участник проекта, машина — Олега
  repo.files[FILE] = JSON.stringify(roles({ coder: { ...coder, at: "@oleg-mac" } }));
  expect(await s.ask("workshop.apply", { project: "site" }, "kanya1")).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("до машины oleg-mac вы не достаёте") });
  // ошибки названы разом, а не по одной
  repo.files[FILE] = JSON.stringify(roles({ human: ROLE, coder: { ...coder, tags: ["fight"] } }));
  expect(await apply(s)).toMatchObject({ why: expect.stringMatching(/roles\.human.*roles\.coder\.tags|roles\.coder\.tags.*roles\.human/) });
  expect((await s.ask("workshop.get", { project: "site" })).result).toMatchObject({ commit: "c1", def: { roles: { coder: { size: 2 } } } });
});

// чьё: замер 16–23 дек. — 94 отказа короткому номеру и 159 правке без title, gist и ready; тикет pmx6r0757-w1075
it("короткий номер — тикет своего проекта: читать, брать, слить, сослаться, постучать; в ответах и записи номер полный", async () => {
  const { s } = await shop(DEF, WORKERS);
  await apply(s);
  const a = await post(s, "move-owner@laptop", "Бот стоит у двери арены"), b = await post(s, "move-owner@laptop", "Выстрелы в стену"), c = await post(s, "move-owner@laptop", "Дверь арены закрыта");
  const short = (id: string) => id.replace("site-", ""), links = async () => ((await as(s, "coder@laptop", "board.get", { ticket: short(a) })).result as { ticket: { id: string; links: string[] } }).ticket;
  expect(await links()).toMatchObject({ id: a });
  expect(await act(s, "coder@laptop", { do: "take", ticket: short(a), links: [short(b)] })).toMatchObject({ ok: true, result: { id: a } });
  expect((await links()).links).toEqual([b]);
  expect((await act(s, "coder@laptop", { do: "add", ticket: short(a), unlink: [short(b)] })).ok).toBe(true);
  expect((await links()).links).toEqual([]);
  expect((await act(s, "move-owner@laptop", { do: "merge", ticket: short(c), into: short(b), line: "одна дверь" })).ok).toBe(true);
  expect(await ticket(s, c)).toMatchObject({ outcome: "dup", lines: expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining(b) })]) });
  s.seen.delivered.length = 0;
  expect((await as(s, "move-owner@laptop", "role.knock", { role: "coder", ticket: short(a), text: "посмотри" })).ok).toBe(true);
  expect(wakes(s)[0]!.lines.join()).toContain(a);
  // человеку со страницы проект назвать надо: своего у него нет
  expect(await s.ask("board.get", { ticket: short(a), project: "site" })).toMatchObject({ ok: true });
  expect(await s.ask("board.get", { ticket: short(a) })).toMatchObject({ ok: false, error: "no_project" });
});
it("«переписать» с одними ссылками — правка ссылок, с правами «дописать»: чужому взятому ссылку дают, но не снимают", async () => {
  const { s } = await shop(DEF, WORKERS);
  await apply(s);
  const id = await post(s, "move-owner@laptop", "Бот стоит у двери арены"), other = await post(s, "move-owner@laptop", "Выстрелы в стену");
  await act(s, "coder@laptop", { do: "take", ticket: id });
  expect((await act(s, "coder-2@laptop", { do: "edit", ticket: id, links: [other] })).ok).toBe(true);
  expect(await act(s, "coder-2@laptop", { do: "edit", ticket: id, unlink: [other] })).toMatchObject({ ok: false, error: "not_yours" });
  expect((await act(s, "coder@laptop", { do: "edit", ticket: id, unlink: [other] })).ok).toBe(true);
  expect(await ticket(s, id)).toMatchObject({ title: "Бот стоит у двери арены", links: [] });
});

it("действие с тикетом не принято: слово отказа и чего не хватило; тикет не тронут", async () => {
  const { s } = await shop(DEF, WORKERS);
  await apply(s);
  const free = await post(s, "move-owner@laptop", "Бот стоит у двери арены"), other = await post(s, "move-owner@laptop", "Выстрелы в стену");
  const before = await s.ask("board.get", { ticket: free });
  const cases: [string, Record<string, unknown>, string, string][] = [
    ["пост без доски", { do: "post", title: "Беда" }, "bad_input", "board"],
    ["пост без заголовка", { do: "post", board: "problems" }, "bad_input", "title"],
    ["действие без тикета", { do: "take", project: "site" }, "bad_input", "ticket"],
    ["дописать нечего", { do: "add", ticket: free }, "bad_input", "line"],
    ["переписать нечего", { do: "edit", ticket: free, title: "Бот стоит у двери арены" }, "bad_input", "title"],
    ["отдать свободный", { do: "give", ticket: free, line: "не моё" }, "bad_input", free],
    ["перенести без доски", { do: "move", ticket: free }, "bad_input", "board"],
    ["перенести туда же", { do: "move", ticket: free, board: "problems" }, "bad_input", "problems"],
    ["слить без приёмника", { do: "merge", ticket: free, line: "дубль" }, "bad_input", "into"],
    ["слить с собой", { do: "merge", ticket: free, into: free, line: "дубль" }, "bad_input", "site"],
    ["слить с тикетом чужого проекта", { do: "merge", ticket: free, into: "other-w1", line: "дубль" }, "bad_input", "site"],
    ["слить без причины", { do: "merge", ticket: free, into: other }, "bad_input", "line"],
    ["закрыть без исхода", { do: "close", ticket: free }, "bad_input", "outcome"],
    ["тикета нет", { do: "take", ticket: "site-w99" }, "no_ticket", "site-w99"],
  ];
  for (const [what, fields, word, named] of cases) {
    const r = await act(s, "coder@laptop", fields);
    expect(r, what).toMatchObject({ ok: false, error: word });
    expect((r as { why: string }).why, what).toContain(named);
  }
  // сессию, которой нет в картине флота, держателем не записать
  expect(await as(s, "ghost@laptop", "board.do", { do: "take", ticket: free })).toMatchObject({ ok: false, error: "bad_input" });
  expect((await s.ask("board.get", { ticket: free })).result).toEqual(before.result);
});
