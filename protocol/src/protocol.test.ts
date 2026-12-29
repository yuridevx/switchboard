import { type AddressInfo, createServer, type Socket } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { httpTransport, PING_MS, socketLink } from "./client.ts";
import { CALL_MS, CLOSE_WORDS, STOP_WORDS } from "./frame.ts";
import { barsOf, Callsign, CHANNELS, channelOf, Device, holds, isResourceName, KeeperAddr, type KeyRow, KINDS, LIMIT_WORD, MachineAddr, type Note, Person, resourceLabel, resourceMail, resourceName, WINDOWS, standsNow } from "./index.ts";
import { applyFrame, CALL_REPLY, type SdkMethod, type SessionRow, changed, CHANGED, changedKind, changedWhat, CLAUDE, contract, createApi, emptyPicture, fail, findModels, keysFresh, keysList, keysSet, keysValue, kindOf, machineOf, ok, parseFrame, parsePass, personOf, request, serviceOf, fleetList, Kind, notice, sessionOpen, Spec, TOOL_METHODS, toolText, z, type Transport } from "./index.ts";

/** Предел Claude Code на описание инструмента: длиннее — обрезает молча. */
const TOOL_TEXT_MAX = 4096;

describe("protocol", () => {
  it("адреса по форме; голое имя — не адрес", () => {
    expect([".archive", ".keeper@win", "@win", "site@win", "~a@b.c", "pult~a@b.c"].map(kindOf)).toEqual(["service", "keeper", "machine", "session", "person", "device"]);
    for (const bad of ["phone", "", ".", "x@", "~", "a~", ".x@w", 5]) expect(kindOf(bad)).toBeNull();
    expect(machineOf("site@laptop")).toBe("laptop");
    expect(machineOf("~a@b.c")).toBeNull();
    expect(personOf("pult~a@b.c")).toBe("~a@b.c");
  });
  // чьё: карточка «одна грамматика адреса» — схема адреса спрашивает вид у kindOf, своей регулярки у неё нет
  it("схемы адресов и kindOf согласны: строку принимает ровно схема её вида", () => {
    const schemas = { session: Callsign, machine: MachineAddr, keeper: KeeperAddr, person: Person, device: Device };
    const rows = [
      "site@laptop", "Site_2@win-1", "a@b", "@laptop", "@win-1", ".keeper@laptop", ".keeper@w", "~a@b.c", "~yuri@mail.example.com", "pult~a@b.c", "phone-2~a@b.c",
      ".archive", "phone", "", "x@", "@", ".x@w", "~a@b", "pult~a@b", "si te@laptop", "site@lap top", "-site@laptop", "~a b@c.d", "site@" + "m".repeat(64),
    ];
    expect(rows.length).toBeGreaterThanOrEqual(20);
    for (const row of rows)
      for (const [kind, schema] of Object.entries(schemas)) expect(schema.safeParse(row).success, `«${row}» как ${kind}`).toBe(kindOf(row) === kind);
    // в таблице есть строки каждого вида схем и строки, которые не принимает ни одна
    expect(new Set(rows.map(kindOf))).toEqual(new Set([...Object.keys(schemas), "service", null]));
  });
  // дизайн «Ресурсы и план», секция «Ресурс — одна форма у трёх провайдеров»: вид задаёт только набор полос; Kimi четвёртым — слово владельца 24 дек. (pmx6r0757-w1339)
  it("полосы ресурса — из таблиц вида: у Claude окно Fable и неделя, у ChatGPT одна неделя, у Antigravity неделя на канал, у Kimi месяц; у длинного окна — его пять часов и канал рычага", () => {
    expect(KINDS).toEqual(["claude", "chatgpt", "gemini", "kimi"]);
    expect(barsOf("claude")).toEqual([{ name: "seven_day_overage_included", word: "Fable", channel: "fable", every: "week" }, { name: "seven_day", word: "Неделя", channel: "other", five: "five_hour", every: "week" }]);
    expect(barsOf("chatgpt")).toEqual([{ name: "codex-weekly", word: "Неделя", channel: "codex", five: "codex-5h", every: "week" }]);
    expect(barsOf("gemini")).toEqual([{ name: "gemini-weekly", word: "Gemini", channel: "gemini", five: "gemini-5h", every: "week" }, { name: "3p-weekly", word: "Claude и GPT", channel: "3p", five: "3p-5h", every: "week" }]);
    expect(barsOf("kimi")).toEqual([{ name: "kimi-month", word: "Месяц", channel: "kimi", five: "kimi-5h", every: "month" }]);
    // канал сессии ChatGPT — один, какой бы ни была модель
    expect([channelOf("gpt-6.2-astra", "chatgpt"), channelOf(undefined, "chatgpt")]).toEqual(["codex", "codex"]);
  });
  // пункт 2 решения «Ресурсы и план»: имя ресурса — «вид/почта», формат знает одна функция договора; факт: почта владельца — и аккаунт Claude, и плательщик ChatGPT
  it("имя ресурса — «вид/почта»: одна почта у двух видов — два имени; подпись — почта до @, и у имени прежнего вида тоже", () => {
    const [c, g] = [resourceName("claude", "yuri@example.com"), resourceName("chatgpt", "yuri@example.com")];
    expect([c, g]).toEqual(["claude/yuri@example.com", "chatgpt/yuri@example.com"]);
    expect([isResourceName(c, "claude"), isResourceName(c, "chatgpt"), isResourceName("yuri@example.com", "claude"), isResourceName("claude/", "claude")]).toEqual([true, false, false, false]);
    expect([resourceLabel(c), resourceLabel(g), resourceLabel("yuri@example.com"), resourceMail(c), resourceMail("yuri@example.com")]).toEqual(["yuri", "yuri", "yuri", "yuri@example.com", "yuri@example.com"]);
  });
  // чьё: код — слова окон те же, что были записаны второй таблицей
  it("слова окон лимита строятся из таблицы окон каналов: у каждого окна есть слово", () => {
    const names = CHANNELS.flatMap((ch) => [WINDOWS[ch].five, WINDOWS[ch].long, ...(WINDOWS[ch].cap ? [WINDOWS[ch].cap.name] : [])]);
    for (const name of names) expect(LIMIT_WORD[name], name).toBeTruthy();
    expect(LIMIT_WORD).toEqual({
      seven_day: "неделя", seven_day_overage_included: "окно Fable", five_hour: "пять часов",
      "gemini-weekly": "неделя Gemini", "gemini-5h": "пять часов Gemini", "3p-weekly": "неделя Claude и GPT", "3p-5h": "пять часов Claude и GPT", "codex-weekly": "неделя GPT", "codex-5h": "пять часов GPT", "kimi-month": "месяц Kimi", "kimi-5h": "пять часов Kimi",
    });
  });
  it("перечни договора: имя вне перечня не собирается (проверяет tsc)", () => {
    // @ts-expect-error вид ключа — перечень видов API
    const protocol: KeyRow["protocol"] = "claud";
    // @ts-expect-error признак замечания — перечень
    const sign: Note["sign"] = "шум";
    expect([protocol, sign].length).toBe(2);
    expect(fleetList.input.safeParse({ state: "bussy" }).success).toBe(false);
    expect(fleetList.input.safeParse({ state: "busy" }).success).toBe(true);
  });
  it("пропуск: флот, номер, секрет", () => {
    expect(parsePass("home:k8f3a2:0123456789abcdef0123")).toEqual({ fleet: "home", kid: "k8f3a2", secret: "0123456789abcdef0123" });
    for (const bad of ["home:k8f3a2", "home:k:short", 7, "a:b:c:d"]) expect(parsePass(bad)).toBeNull();
  });
  it("кадр: не кадр — null; reply узнаётся", () => {
    expect(parseFrame('{"type":"message","id":"1"}')).toEqual({ type: "message", id: "1" });
    for (const t of ["null", "[]", '{"id":"1"}', '{"type":"a","id":5}']) expect(parseFrame(t)).toBeNull();
    expect(ok("1", { a: 1 })).toEqual({ type: "reply", id: "1", ok: true, result: { a: 1 } });
    expect(fail("1", "offline")).toEqual({ type: "reply", id: "1", ok: false, error: "offline" });
  });
  it("служба по адресу — хозяин её запросов; не служба — null", () => {
    expect(serviceOf(".prefs")).toBe("prefs");
    expect(serviceOf(".fleet")).toBe("fleet");
    for (const a of ["site@laptop", "@laptop", "~a@b.c", "pult~a@b.c", ".keeper@laptop", "prefs", 5]) expect(serviceOf(a)).toBeNull();
  });
  it("кадр changed: хозяин — платформа; what — только объявленный вид, у вида названо, кому он идёт", () => {
    expect(changed.owner).toBe("platform");
    expect(changed.payload.safeParse({}).success).toBe(true);
    // шлют службы: память проекта, ключи, правила переписывания, мастерская проекта
    const sent = { "memory/team/site": { kind: "memory", name: "team/site" }, keys: { kind: "keys" }, rewrite: { kind: "rewrite" }, "workshop/bot": { kind: "workshop", name: "bot" } };
    expect([changedWhat("memory", "team/site"), changedWhat("keys"), changedWhat("rewrite"), changedWhat("workshop", "bot")]).toEqual(Object.keys(sent));
    for (const [what, kind] of Object.entries(sent)) {
      expect(changedKind(what)).toEqual(kind);
      expect(changed.payload.safeParse({ what }).success).toBe(true);
    }
    // вне видов: чужое слово, голый ключ настройки, вид без своего имени и с чужим
    for (const bad of ["names", "repos", "proxy.rules", "plan", "pref/labels", "memory/", "memory", "docs/site", "keys/x", "toString", "", 5, undefined]) expect(changedKind(bad)).toBeNull();
    for (const bad of ["proxy.rules", "keys/x"]) expect(changed.payload.safeParse({ what: bad }).success).toBe(false);
    // машинам — то, что перечитывает Host; присутствие и мастерская — вести открытым страницам
    const sentTo = (to: string) => Object.entries(CHANGED).flatMap(([k, v]) => (v.to === to ? [k] : []));
    expect([sentTo("host"), sentTo("page")]).toEqual([["keys", "rewrite", "limits", "memory", "book"], ["presence", "workshop"]]);
    // хозяин каждого вида — хозяин запросов договора
    const owners = new Set(contract.all().filter((d) => d.kind === "request").map((d) => d.owner));
    for (const k of Object.values(CHANGED)) expect(owners).toContain(k.owner);
  });
  it("uses запроса называет существующих хозяев запросов, не себя", () => {
    const requests = contract.all().filter((d) => d.kind === "request");
    const owners = new Set(requests.map((d) => d.owner));
    const using = requests.filter((d) => d.uses);
    expect(using.map((d) => d.name).sort()).toEqual(["memory.book", "memory.grep", "memory.log", "memory.text", "site.get", "strategy.get", "work.dictionary"]);
    for (const d of using) for (const u of d.uses!) {
      expect(owners, `${d.name}: uses ${u}`).toContain(u);
      expect(u).not.toBe(d.owner);
    }
  });
  it("у имени один хозяин: второе объявление падает", () => {
    expect(() => request("session.open", { owner: "x", target: "machine", input: z.object({}), output: z.object({}) })).toThrow(/session.open уже у host/);
  });
  it("служебные записи флота — у хозяев: чтение без записи, запись — админу; правила и репозитории — с устройства и без инструмента, цены и оповещения — инструментом", () => {
    const owners = { repos: "github", rewrite: "rewrite", alerts: "obs", prices: "analytics" };
    for (const [name, owner] of Object.entries(owners)) {
      expect(contract.request(name + ".get")).toMatchObject({ owner, target: "service", reads: true });
      expect(contract.request(name + ".set")).toMatchObject({ owner, target: "service", admin: true });
      const device = name === "repos" || name === "rewrite";
      expect([contract.request(name + ".set")!.deviceOnly, ...[".get", ".set"].map((x) => !contract.request(name + x)!.tool)]).toEqual([device || undefined, device, device]);
    }
    const set = (name: string, input: unknown) => contract.request(name)!.input.safeParse(input).success;
    expect(set("repos.set", { repos: ["yuridevx/switchboard"] })).toBe(true);
    for (const bad of ["switchboard", "a/b/c", "a/..", "a b/c"]) expect(set("repos.set", { repos: [bad] })).toBe(false);
    expect(set("alerts.set", { min: 1, to: ["~a@b.c"], offline: 0, failed: false })).toBe(true);
    for (const bad of [{ min: 0 }, { offline: -1 }, { to: ["site@laptop"] }]) expect(set("alerts.set", bad)).toBe(false);
    expect(set("prices.set", { prices: { "claude-opus-5-5": { input: 5, cacheRead: 0.5 } } })).toBe(true);
    expect(set("prices.set", { prices: { m: { input: "5" } } })).toBe(false);
    expect(set("rewrite.set", { rules: [{ name: "r", scopes: ["system"], kind: "literal", unit: "match", action: "delete", pattern: "x" }] })).toBe(true);
    expect(set("rewrite.set", { rules: [{ name: "r", scopes: [], kind: "literal", unit: "match", action: "delete", pattern: "x" }] })).toBe(false);
  });
  it("инструменты — запросы с описанием для модели", () => {
    const tools = contract.tools().map((d) => d.name);
    expect(tools).toContain("session.open");
    expect(tools).toContain("message");
    expect(tools).not.toContain("keys.value");
  });
  it("документ сессии: имя и папка обязательны", () => {
    expect(Spec.safeParse({ name: "site", cwd: "~/p" }).success).toBe(true);
    expect(Spec.safeParse({ name: "site" }).success).toBe(false);
  });
  it("вызов: кадр несёт имя, id и trace; отказ — исключение со словом", async () => {
    const seen: unknown[] = [];
    const t: Transport = {
      call: async (f) => (seen.push(f), f.to === "@gone" ? fail(f.id!, "offline", "машина не на связи") : ok(f.id!, { callsign: "site@laptop" })),
      open: () => ({ send: () => true, close() {} }),
    };
    const api = createApi(t);
    await expect(api.call(sessionOpen, { to: "@laptop", spec: { name: "site", cwd: "~/p" } })).resolves.toEqual({ callsign: "site@laptop" });
    expect(seen[0]).toMatchObject({ type: "session.open", to: "@laptop" });
    expect((seen[0] as any).trace).toMatch(/^t/);
    await expect(api.call(sessionOpen, { to: "@gone", spec: { name: "site", cwd: "~/p" } })).rejects.toMatchObject({ word: "offline" });
  });
});

import { fleetTool, toolLine, toolLook, toolWord } from "./index.ts";
describe("инструменты: одна таблица для страницы и Host", () => {
  // чьё: слово пользователя 2 дек. — «единый визуальный язык»: карточку выбирает род действия, а не имя инструмента у харнеса
  it("подпись и суть вызова — по роду действия и общим полям; своя подпись у известного инструмента; сервер MCP — «сервер · инструмент»", () => {
    expect(toolLine({ name: "Bash", kind: "command", input: { command: "npm test\nnpm run build" } })).toBe("Команда npm test");
    expect(toolLine({ name: "run_command", kind: "command", input: { command: "npm test" } })).toBe("Команда npm test");
    expect(toolLine({ name: "Read", kind: "read", input: { path: "src/a.ts", offset: 10, limit: 5 } })).toBe("Чтение src/a.ts · с 10 · 5 строк");
    expect(toolLine({ name: "TodoWrite", kind: "todos", input: { todos: [{ status: "completed" }, { status: "pending" }] } })).toBe("Задачи 1 из 2 готово");
    expect(toolLine({ name: "Grep", kind: "search", input: { query: "TODO", path: "src", glob: "*.ts" } })).toBe("Поиск TODO · src · *.ts");
    expect(toolWord("mcp__fleet__message")).toBe("fleet · message");
    expect(toolWord("mcp_fleet_message")).toBe("fleet · message");
    expect(toolLine({ name: "Unknown", input: { x: "первое строковое" } })).toBe("Unknown первое строковое");
    // адресат назван, где бы ни стоял в вызове, и один раз
    expect(["post", "a@b"].map((x) => toolLine({ name: "mcp__fleet__board_do", input: { do: x, to: "a@b" } }))).toEqual(["fleet · board_do post → a@b", "fleet · board_do a@b"]);
    expect(toolLine({ name: "Bash", kind: "command", input: { command: "x".repeat(300) } }, 40).length).toBe(40);
    // одна карточка у двух харнесов: правка файла
    const edit = { word: "Правка", icon: "file-pen", body: "diff", open: true, sum: "a.ts" };
    expect(toolLook({ name: "Edit", kind: "edit", input: { path: "a.ts" } })).toEqual(edit);
    expect(toolLook({ name: "edit_file", kind: "edit", input: { path: "a.ts" } })).toEqual(edit);
    expect(toolLook({ name: "Write", kind: "edit", input: { path: "a.ts" } })).toEqual({ word: "Запись файла", icon: "file-plus", body: "diff", open: false, sum: "a.ts" });
    // инструмент без общего рода — карточкой с именем и входом
    expect(toolLook({ name: "browser_open", kind: "other", input: { url: "https://example.com" } })).toEqual({ word: "browser_open", icon: "wrench", body: "plain", open: false, sum: "https://example.com" });
    // чьё: разбор договора 29 дек. (w1593) — у сессий Gemini имя сервера пишется иначе, и подпись терялась
    for (const at of ["mcp__fleet__", "mcp_fleet_"]) {
      expect(toolLook({ name: `${at}file_send`, input: { to: "a@b", path: "out/a.png" } })).toEqual({ word: "Отправка файла", icon: "file-text", body: "plain", open: false, sum: "out/a.png" });
      expect(toolLook({ name: `${at}site_publish`, input: { to: "a@b", dir: "out/site", title: "Отчёт" } })).toEqual({ word: "Сайт", icon: "globe", body: "plain", open: false, sum: "Отчёт" });
    }
    expect([fleetTool("mcp__fleet__file_send"), fleetTool("mcp_fleet_site_publish"), fleetTool("Bash")]).toEqual(["file_send", "site_publish", undefined]);
  });
  // чьё: закреплено в дизайне скилов 22 дек. — «лента называет взятый скил» у любой модели; файл скила открывают чтением или командой
  // чьё: page/d-project-map, «Договор» — одно правило странице и мере фич
  it("что держит запись: файл, папка со всем внутри, образцы * и **; соседнее имя и чужая папка — нет", () => {
    const yes = (code: string, ...paths: string[]) => paths.map((p) => holds([code], p));
    expect(yes("web/src/a.ts", "web/src/a.ts", "web/src/a.tsx", "src/a.ts")).toEqual([true, false, false]);
    for (const dir of ["host/src/core", "host/src/core/"]) expect(yes(dir, "host/src/core/x/y.ts", "host/src/core.ts")).toEqual([true, false]);
    expect(yes("tools/fleet/live-*.ts", "tools/fleet/live-a.ts", "tools/fleet/live-a.ts.map", "tools/fleet/x/live-a.ts")).toEqual([true, false, false]);
    expect(yes("services/src/modules/*/contract.ts", "services/src/modules/book/contract.ts", "services/src/modules/a/b/contract.ts")).toEqual([true, false]);
    expect(yes("keeper/hold/**", "keeper/hold/a/b.go", "keeper/holder/a.go")).toEqual([true, false]);
    expect(yes("web/**/*.css", "web/a.css", "web/src/x/a.css", "web/a.ts")).toEqual([true, true, false]);
    expect([holds([], "a.ts"), holds(["b.ts", "a.ts"], "a.ts")]).toEqual([false, true]);
  });

  describe("взятый скил", () => {
    const dir = "/home/me/memory/fleet/skills/owner-word", win = "C:\\Users\\me\\memory\\fleet\\skills\\owner-word", other = "/home/me/memory/fleet/skills/job-lead";
    const look = (text: string) => toolLook({ name: "exec_command", kind: "command", input: { command: text } });
    const named = (text: string) => { const l = look(text); return [text, l.word === "Скил" ? l.sum : l.word]; };
    it("чтение файла скила — строка «Скил» с именем, того же вида, что у инструмента Skill; раскрытая команда видна целиком", () => {
      const skill = { word: "Скил", icon: "sparkles", body: "output", open: false, sum: "owner-word" };
      expect(toolLook({ name: "Skill", input: { skill: "owner-word" } })).toEqual(skill);
      const read = (path: string) => toolLook({ name: "Read", kind: "read", input: { path } });
      for (const path of [`${dir}/SKILL.md`, `${win}\\SKILL.md`]) expect(read(path)).toEqual(skill);
      // соседний файл скила — чтение
      expect(read(`${dir}/references/words.md`).word).toBe("Чтение");
      expect(look(`cat ${dir}/SKILL.md`)).toEqual({ ...skill, body: "command" });
      expect(toolLine({ name: "exec_command", kind: "command", input: { command: `cat ${dir}/SKILL.md` } })).toBe("Скил owner-word");
    });
    // чьё: факт — вызовы живого флота за трое суток до 23 дек. 2026: одной командой из одного файла скил открывали двое из 148 у GPT; образцы — те же
    // приёмы, имена и пути вымышлены
    it("скил назван, как бы его ни прочли: рядом с другими командами, несколько сразу, частью, через переменную и папку", () => {
      for (const text of [
        `cat ${dir}/SKILL.md`, `type ${win}\\SKILL.md`, `Get-Content -Raw "${win}\\SKILL.md"`, `gc -LiteralPath '${win}\\SKILL.md' -Encoding UTF8`,
        // в обёртке оболочки — так команду записывает Codex; кавычки он склеивает
        `/bin/bash -lc 'cat ${dir}/SKILL.md'`, `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command 'Get-Content -Raw ${win}\\SKILL.md'`,
        `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "Get-Content -LiteralPath \\"${win}\\SKILL.md\\""`,
        `/bin/bash -lc 'export M=/home/me/memory; pwd; sed -n '"'24,47p' \\""'$M/fleet/skills/owner-word/SKILL.md"; ls "$M" |grep -E '"'note|word'"`,
        `/bin/bash -lc 'cd "$M" && { date -u; cat "$M"/fleet/skills/owner-word/SKILL.md | head -42; tail -3 run.log\n}'`,
        `cat ${dir}/SKILL.md notes.md`, `cat notes.md ${dir}/SKILL.md`, `cat ${dir}/SKILL.md; ls`, `git status --short; cat ${dir}/SKILL.md`, `cat ${dir}/SKILL.md 2>/dev/null | head -40 | cut -c1-300`,
        `head -40 ${dir}/SKILL.md`, `tail -n +30 ${dir}/SKILL.md`, `sed -n 1,60p ${dir}/SKILL.md 2>&1`, `if test -d x; then cat ${dir}/SKILL.md; fi`,
        `cd ${dir} && cat SKILL.md`, "cd /home/me/memory/fleet/skills; cat owner-word/SKILL.md", `gc a.md,${dir}/SKILL.md`,
        `python3 - <<'E'\nprint("cat")\nE\ncat ${dir}/SKILL.md`,
      ]) expect(named(text)).toEqual([text, "owner-word"]);
      for (const text of [`cat ${dir}/SKILL.md ${other}/SKILL.md`, `cat ${dir}/SKILL.md; ls; sed -n 1,9p ${other}/SKILL.md; tail -2 ${dir}/SKILL.md`, "cat fleet/skills/{owner-word,job-lead}/SKILL.md", "cat $M/{fleet/skills/owner-word,site/skills/job-lead}/SKILL.md",
        // список бывает в списке, а труба и «;» — вплотную к пути
        "cat $M/{fleet/skills/{owner-word,job-lead},site/memory/a}/SKILL.md; ls", "cat $M/{a,fleet}/skills/{owner-word,job-lead}/SKILL.md|head -9", "cat $M/{fleet/skills/owner-word/SKILL.md,site/skills/job-lead/SKILL.md,notes.md}"])
        expect(named(text)).toEqual([text, "owner-word, job-lead"]);
    });
    it("файл скила ищут, пишут, считают, ведут в git или лишь называют — это команда", () => {
      for (const text of [
        `cat ${dir}/references/words.md`, `rg -n "слово" ${dir}/SKILL.md | head -9`, `grep -c x ${dir}/SKILL.md`, `ls -la ${dir}/SKILL.md`, `find /home -name SKILL.md | head`, `wc -l ${dir}/SKILL.md`,
        `cat ${dir}/SKILL.md | grep слово`, `cat ${dir}/SKILL.md | wc -c`, `cat ${dir}/SKILL.md | tee copy.md`, `cat ${dir}/SKILL.md > copy.md`, `cat words.md >> ${dir}/SKILL.md`,
        `cat > ${dir}/SKILL.md <<'E'\nимя\nE`, `sed -i 's/a/b/' ${dir}/SKILL.md`, `sed -ni 1,9p ${dir}/SKILL.md`, `rm ${dir}/SKILL.md`, `git add ${dir}/SKILL.md`, `git show HEAD:fleet/skills/owner-word/SKILL.md`,
        `echo "cat ${dir}/SKILL.md"`, `echo 'готово; cat ${dir}/SKILL.md'`, `cat > notes.md <<'E'\ncat ${dir}/SKILL.md\nE`, 'for s in owner-word job-lead; do cat "fleet/skills/$s/SKILL.md"; done',
      ]) expect(named(text)).toEqual([text, "Команда"]);
    });
  });
  // чьё: факт — приёмка 22 дек.: образцы, чьё время растёт как квадрат длины, на команде в 60 тысяч знаков стоили 2–4 секунды; карточку зовут на каждую строку ленты
  it("длинная команда со словом SKILL.md разбирается сразу", () => {
    const big = (piece: string) => piece.repeat(Math.ceil(400_000 / piece.length)), file = "/home/me/skills/owner-word/SKILL.md";
    for (const [text, word] of [
      [`/bin/bash -lc "cat > notes.md <<'EOF'\n${big(`cat ${file}\nsh -c 'echo' -x \\"y\\" `)}\nEOF"`, "Команда"],
      [`${big("sh -c '")}${file}`, "Команда"], [`bash ${big("-l ")}cat ${file}`, "Команда"], [big("cat skills/") + "SKILL.md", "Команда"], [`cat <<E ${big("<<E ")}${file}`, "Скил"],
      [`cat ${big("-n ")}${file} notes.md`, "Скил"], [`cat ${big("-n 5 ")}${file}; ls`, "Скил"], [`cat ${big('"a" ')}${file}`, "Скил"], [`${big("ls; ")}cat ${file}`, "Скил"], [`cat ${big("{a,b}")}/${file}`, "Скил"],
      // слово, кавычки и строки без пары: поиск заново с каждого знака стоил бы квадрата длины
      [`echo ${big("a")}; cat ${file}`, "Скил"], [`bash -c "${big('\\"')}${file}`, "Команда"], [`cat ${big("'")}${file}`, "Скил"], [`${big("\n")}cat ${file}`, "Скил"], [`cat ${"{a,".repeat(130_000)}/${file}`, "Скил"],
    ]) expect([text!.slice(0, 40), toolLook({ name: "exec_command", kind: "command", input: { command: text } }).word]).toEqual([text!.slice(0, 40), word]);
  });
  // чьё: факт — красный выкладки 10 дек. (шов «страница в браузере»): страница подписалась на ленту по открытию сокета зрителя, ответ модели
  // в ленту не пришёл. Договор провода: соединение принято только после hello.ok — до него вход кадров соединению не шлёт
  it("«на связи» — с первого кадра входа, а не с открытия сокета: вход отклонил hello — «на связи» не было вовсе", () => {
    const made: Array<{ on: Record<string, (e: any) => void> }> = [];
    class WS { on: Record<string, (e: any) => void> = {}; readyState = 1; constructor() { made.push(this); } send() {} close() {} addEventListener(t: string, fn: (e: any) => void) { this.on[t] = fn; } }
    const states: string[] = [], frames: string[] = [];
    const link = socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: (f) => frames.push(`${f.type} при ${states.at(-1)}`), onState: (st, why) => states.push(why ? `${st} ${why}` : st), WebSocket: WS });
    made[0]!.on.open!({});
    // сокет открыт, hello ушёл: вход его ещё не принял
    expect(states).toEqual(["connecting"]);
    made[0]!.on.message!({ data: "pong" });
    expect(states).toEqual(["connecting"]);
    made[0]!.on.message!({ data: JSON.stringify({ type: "hello.ok", addr: "pult~a@b.c" }) });
    made[0]!.on.message!({ data: JSON.stringify({ type: "session.events" }) });
    // «на связи» — один раз и раньше, чем первый кадр дошёл до хозяина соединения
    expect(states).toEqual(["connecting", "open"]);
    expect(frames).toEqual(["hello.ok при open", "session.events при open"]);
    link.close();
    // вход отклонил hello словом остановки: «на связи» не было — подписываться было не на что
    const refused: string[] = [];
    socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onState: (st, why) => refused.push(why ? `${st} ${why}` : st), WebSocket: WS });
    made[1]!.on.open!({});
    made[1]!.on.close!({ reason: "forbidden" });
    expect(refused).toEqual(["connecting", "stopped forbidden"]);
  });
  // чьё: просьба code-chief, 23 дек. 2026 (pmx6r0757-w1004) — двадцать обрывов связи Host за час стояли в журнале без причины
  it("обрыв называет причину: слово закрывшей стороны, без слова — код", () => {
    const made: Array<{ on: Record<string, (e: any) => void> }> = [], why: Array<string | undefined> = [];
    class WS { on: Record<string, (e: any) => void> = {}; readyState = 1; constructor() { made.push(this); } send() {} close() {} addEventListener(t: string, fn: (e: any) => void) { this.on[t] = fn; } }
    for (const e of [{ reason: "going away", code: 1001 }, { reason: "", code: 1006 }]) {
      const link = socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onState: (st, w) => void (st === "closed" && why.push(w)), WebSocket: WS });
      made.at(-1)!.on.close!(e);
      link.close();
    }
    expect(why).toEqual(["going away", "закрыто с той стороны, код 1006"]);
  });
  it("соединение закрыто словом access — переподключение сразу и без «нет связи»; обычный обрыв — closed", () => {
    const made: Array<{ on: Record<string, (e: any) => void> }> = [];
    class WS { on: Record<string, (e: any) => void> = {}; readyState = 1; constructor() { made.push(this); } send() {} close() {} addEventListener(t: string, fn: (e: any) => void) { this.on[t] = fn; } }
    const states: string[] = [];
    const link = socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onState: (st) => states.push(st), WebSocket: WS });
    const accept = (i: number) => (made[i]!.on.open!({}), made[i]!.on.message!({ data: JSON.stringify({ type: "hello.ok" }) }));
    accept(0);
    made[0]!.on.close!({ reason: "access" });
    expect(made.length).toBe(2);
    expect(states).toEqual(["connecting", "open"]);
    accept(1);
    made[1]!.on.close!({});
    expect(states).toEqual(["connecting", "open", "open", "closed"]);
    link.close();
  });
  it("документ сессии называет провайдера и точную модель; очередей, входов и Remote Control в договоре нет", () => {
    const doc = Spec.parse({ name: "site", cwd: "~/p", key: "orca", model: "qwen-3.5-coder", slot: "review", remote: true, account: "a@b.c" });
    expect(doc).toEqual({ name: "site", cwd: "~/p", key: "orca", model: "qwen-3.5-coder" });
    for (const gone of ["account.login", "account.code", "account.remove", "slot.set", "slot.swap"]) expect(contract.request(gone)).toBeUndefined();
    const call = contract.request("session.call")!;
    for (const method of ["models", "usage"]) expect(call.input.safeParse({ to: "a@b", method }).success).toBe(false);
    // аккаунт флота — строка списка ключей: рядом с режимами каналов — годен ли он и его окна из ответов провайдера, у недели — срок и темп траты;
    // срока и темпа на уровне аккаунта нет; машинного «полон» (full) нет; у окна лимита запаса недели (hold) больше нет
    const account = { name: "a@b.c", protocol: "claude", at: 1, tail: "1111", ok: true, limits: [{ name: "seven_day", used: 0.4, resets: 1, due: 2, pace: 0.5 }] };
    expect(keysList.output.parse({ keys: [{ ...account, due: 2, pace: 0.5, full: true, limits: [{ ...account.limits[0], hold: 0.1 }] }] })).toEqual({ keys: [account] });
    // «лимиты сброшены» — свой запрос: чтение списка ничего не пишет
    expect(keysList).toMatchObject({ owner: "keys", target: "service", reads: true });
    expect(keysFresh).toMatchObject({ owner: "keys", target: "service" });
    expect((keysFresh as { reads?: boolean }).reads).toBeUndefined();
    const key = { name: "a@b.c", protocol: "claude", at: 1, tail: "1111", channels: { fable: { mode: "first", pull: 5 }, other: { mode: "auto" } } };
    // признака «в плане», ручного порядка и прежнего маршрута проекта в договоре нет
    expect(keysList.output.parse({ keys: [{ ...key, use: "first", strategy: true }], order: ["a@b.c"], routes: [{ project: "site", accounts: ["a@b.c"], strategy: true, pools: ["main"] }] }))
      .toEqual({ keys: [key], routes: [{ project: "site", pools: ["main"] }] });
    expect(keysSet.input.safeParse({ name: "a@b.c", protocol: "claude", channels: { fable: { mode: "off" } } }).success).toBe(true);
    expect(keysSet.input.safeParse({ name: "a@b.c", protocol: "claude", channels: { other: { pull: true } } }).success).toBe(true);
    expect(keysSet.input.safeParse({ name: "a@b.c", protocol: "claude", channels: { fable: { mode: "last" } } }).success).toBe(false);
    // час «все сюда» ставит служба: страница его не называет
    expect(keysSet.input.safeParse({ name: "a@b.c", protocol: "claude", channels: { other: { pull: 5 } } }).success).toBe(false);
    // ответ с токеном несёт токен, а не вид и настройки аккаунта
    expect(keysValue.output.parse({ value: "v", protocol: "claude", channels: { fable: { mode: "off" } } })).toEqual({ value: "v" });
    expect(contract.tools().map((d) => d.name)).toEqual(expect.arrayContaining(["keys.models", "log.query", "keys.list", "keys.fresh"]));
    expect(contract.request("log.write")!.machineOnly).toBe(true);
  });
  // эталон «/model opus 4.8» и «/model opus — подходят несколько»: одно правило «слова → модели» для страницы и машины
  it("слова → модели: все слова нашлись в имени, семействе или провайдере; точное имя выигрывает", () => {
    const offers = [
      { key: CLAUDE, model: "claude-opus-4-8", name: "Claude Opus 4.8", family: "Opus" }, { key: CLAUDE, model: "claude-opus-5-5", name: "Claude Opus 5.5", family: "Opus" },
      { key: CLAUDE, model: "claude-fable-5-2", family: "Fable" }, { key: "orca", model: "glm-5.3" }, { key: "orca", model: "glm-5.3-air" },
    ];
    const found = (words: string) => findModels(words, offers).map((o) => `${o.key}/${o.model}`);
    expect(found("opus 4.8")).toEqual(["claude/claude-opus-4-8"]);
    expect(found("opus")).toEqual(["claude/claude-opus-4-8", "claude/claude-opus-5-5"]);
    expect(found("orca")).toEqual(["orca/glm-5.3", "orca/glm-5.3-air"]);
    expect(found("glm-5.3")).toEqual(["orca/glm-5.3"]);
    expect(found("qwen")).toEqual([]);
  });
  it("сессия управляет другой инструментами: откат и действия session.call из закрытого списка; отката файлов отдельным методом и запроса сжатия нет", () => {
    const tools = contract.tools().map((d) => d.name);
    expect(tools).toEqual(expect.arrayContaining(["session.rewind", "session.call", "session.open"]));
    expect(contract.request("session.compact")).toBeUndefined();
    const call = contract.request("session.call")!;
    expect(call.input.safeParse({ to: "a@b", method: "rewindFiles" }).success).toBe(false);
    for (const method of TOOL_METHODS) expect(call.input.safeParse({ to: "a@b", method }).success).toBe(true);
  });
  // чьё: тикет «session.call: форма ответа по методу»
  it("session.call: у каждого метода входа — форма ответа; методов 17, сведений о разговоре и заголовка среди них нет", () => {
    const methods = Object.keys(CALL_REPLY) as SdkMethod[];
    const input = contract.request("session.call")!.input;
    expect(methods).toHaveLength(17);
    for (const method of methods) expect(input.safeParse({ to: "a@b", method }).success, method).toBe(true);
    for (const method of TOOL_METHODS) expect(methods).toContain(method);
    for (const method of ["renameSession", "getSessionInfo"]) expect(input.safeParse({ to: "a@b", method }).success, method).toBe(false);
    // семь действий без данных — одна пустая форма; у действия с данными пустой ответ форму не проходит
    expect(methods.filter((m) => CALL_REPLY[m].safeParse({}).success).sort()).toEqual(["compact", "interrupt", "mcpAuthenticate", "mcpReconnect", "mcpToggle", "restart", "sideQuestion", "taskStop", "tasks"]);
  });
  // слово пользователя 16 нояб.: ping раз в 10 с у всех компонентов — молчаливый обрыв (сеть не подтверждает, закрытия нет) виден за 20 с
  it("молчаливый обрыв: ping каждые 10 с, pong держит соединение; без единого сообщения до следующего ping — «нет связи» и новое соединение", () => {
    vi.useFakeTimers();
    try {
      const made: Array<{ on: Record<string, (e: any) => void>; sent: string[]; closedWith?: unknown[] }> = [];
      class WS { on: Record<string, (e: any) => void> = {}; sent: string[] = []; closedWith?: unknown[]; readyState = 1; constructor() { made.push(this); } send(t: string) { this.sent.push(t); } close(...a: unknown[]) { this.closedWith = a; } addEventListener(t: string, fn: (e: any) => void) { this.on[t] = fn; } }
      const states: string[] = [], pauses: number[] = [];
      const link = socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onState: (st) => states.push(st), onPause: (ms) => pauses.push(ms), WebSocket: WS });
      made[0]!.on.open!({});
      made[0]!.on.message!({ data: JSON.stringify({ type: "hello.ok" }) });
      vi.advanceTimersByTime(PING_MS);
      expect(made[0]!.sent.at(-1)).toBe("ping");
      made[0]!.on.message!({ data: "pong" });
      vi.advanceTimersByTime(PING_MS);
      expect(made[0]!.sent.filter((t) => t === "ping").length).toBe(2);
      expect(states).toEqual(["connecting", "open"]);
      // входящий кадр живость не доказывает: в настоящем обрыве кадры relay доходят, а наши пакеты до него — нет
      made[0]!.on.message!({ data: JSON.stringify({ type: "roster.delta" }) });
      vi.advanceTimersByTime(PING_MS);
      expect(states).toEqual(["connecting", "open", "closed"]);
      expect(made[0]!.closedWith).toEqual([4000, "ping"]);
      // запоздалое закрытие мёртвого сокета второго «нет связи» не даёт
      made[0]!.on.close!({});
      expect(states.filter((s) => s === "closed").length).toBe(1);
      vi.advanceTimersByTime(pauses[0]! + 1);
      expect(made.length).toBe(2);
      made[1]!.on.open!({});
      made[1]!.on.message!({ data: JSON.stringify({ type: "hello.ok" }) });
      expect(states.at(-1)).toBe("open");
      link.close();
      vi.advanceTimersByTime(PING_MS * 3);
      expect(made[1]!.sent.includes("ping")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  // чьё: слово code-front 23 дек. (w797) — коробка с молчащей сетью: «подключаюсь» висело, пока человек не нажал «Сейчас»
  it("сокет не открылся за два такта ping — обрыв с причиной open и новое соединение; открылся — предел снят", () => {
    vi.useFakeTimers();
    try {
      const made: Array<{ on: Record<string, (e: any) => void>; readyState: number; closedWith?: unknown[] }> = [];
      class WS { on: Record<string, (e: any) => void> = {}; readyState = 0; closedWith?: unknown[]; constructor() { made.push(this); } send() {} close(...a: unknown[]) { this.closedWith = a; } addEventListener(t: string, fn: (e: any) => void) { this.on[t] = fn; } }
      const states: string[] = [], pauses: number[] = [];
      const link = socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onState: (st, why) => states.push(why ? `${st}:${why}` : st), onPause: (ms) => pauses.push(ms), WebSocket: WS });
      vi.advanceTimersByTime(2 * PING_MS - 1);
      expect(states).toEqual(["connecting"]);
      vi.advanceTimersByTime(1);
      expect([states, made[0]!.closedWith]).toEqual([["connecting", "closed:open"], [4000, "open"]]);
      // запоздалое закрытие отпущенного сокета второго обрыва не даёт
      made[0]!.on.close!({});
      vi.advanceTimersByTime(pauses[0]! + 1);
      expect([made.length, states.length]).toEqual([2, 3]);
      made[1]!.readyState = 1;
      made[1]!.on.open!({});
      made[1]!.on.message!({ data: JSON.stringify({ type: "hello.ok" }) });
      made[1]!.on.message!({ data: "pong" });
      vi.advanceTimersByTime(PING_MS);
      made[1]!.on.message!({ data: "pong" });
      vi.advanceTimersByTime(PING_MS);
      expect(states.at(-1)).toBe("open");
      link.close();
    } finally {
      vi.useRealTimers();
    }
  });
  // чьё: слово code-front и условие code-trim 23 дек. (w797) — о сне и сети клиент не знает, повод называет хозяин соединения
  it("«проверь сейчас»: ждёт паузы — подключается сразу; стоит — ping сейчас, молчит такт — обрыв, ответил — живёт", () => {
    vi.useFakeTimers();
    try {
      const made: Array<{ on: Record<string, (e: any) => void>; sent: string[]; readyState: number }> = [];
      class WS { on: Record<string, (e: any) => void> = {}; sent: string[] = []; readyState = 1; constructor() { made.push(this); } send(t: string) { this.sent.push(t); } close() {} addEventListener(t: string, fn: (e: any) => void) { this.on[t] = fn; } }
      const states: string[] = [], up = (n: number) => (made[n]!.on.open!({}), made[n]!.on.message!({ data: JSON.stringify({ type: "hello.ok" }) })), pings = (n: number) => made[n]!.sent.filter((x) => x === "ping").length;
      const link = socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onState: (st) => states.push(st), WebSocket: WS });
      up(0);
      made[0]!.on.close!({});
      link.wake!();
      expect(made.length).toBe(2);
      // отложенная попытка снята: второго соединения от неё нет
      vi.advanceTimersByTime(2000);
      expect(made.length).toBe(2);
      up(1);
      link.wake!();
      expect(pings(1)).toBe(1);
      made[1]!.on.message!({ data: "pong" });
      vi.advanceTimersByTime(PING_MS);
      expect([states.at(-1), pings(1)]).toEqual(["open", 2]);
      made[1]!.on.message!({ data: "pong" });
      link.wake!();
      vi.advanceTimersByTime(PING_MS);
      expect(states.at(-1)).toBe("closed");
      link.close();
      const was = made.length;
      link.wake!();
      expect(made.length).toBe(was);
    } finally {
      vi.useRealTimers();
    }
  });
  // чьё: факт — красный полного списка 3 дек.: строка консоли страницы «WebSocket is already in CLOSING or CLOSED state» от такта живости
  it("такт живости в закрывающееся соединение ping не шлёт: дальше работает событие close — «нет связи» и новое соединение", () => {
    vi.useFakeTimers();
    try {
      const made: Array<{ on: Record<string, (e: any) => void>; sent: string[]; readyState: number }> = [];
      class WS { on: Record<string, (e: any) => void> = {}; sent: string[] = []; readyState = 1; constructor() { made.push(this); } send(t: string) { this.sent.push(t); } close() {} addEventListener(t: string, fn: (e: any) => void) { this.on[t] = fn; } }
      const states: string[] = [], pauses: number[] = [];
      socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onState: (st) => states.push(st), onPause: (ms) => pauses.push(ms), WebSocket: WS });
      made[0]!.on.open!({});
      made[0]!.on.message!({ data: JSON.stringify({ type: "hello.ok" }) });
      // закрытие началось, события close ещё нет
      made[0]!.readyState = 2;
      vi.advanceTimersByTime(PING_MS);
      expect(made[0]!.sent.filter((t) => t === "ping")).toEqual([]);
      expect(states).toEqual(["connecting", "open"]);
      made[0]!.on.close!({});
      expect(states).toEqual(["connecting", "open", "closed"]);
      vi.advanceTimersByTime(pauses[0]! + 1);
      expect(made.length).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
  // устав: закрытый список ожидаемых веток — «соединение оборвалось → клиенты переподключаются»
  it("соединение оборвалось: «нет связи», после паузы — новое соединение и hello тем же пропуском; слово revoked переподключение останавливает", () => {
    vi.useFakeTimers();
    try {
      const made: Array<{ on: Record<string, (e: any) => void>; sent: string[] }> = [];
      class WS { on: Record<string, (e: any) => void> = {}; sent: string[] = []; readyState = 1; constructor() { made.push(this); } send(t: string) { this.sent.push(t); } close() {} addEventListener(t: string, fn: (e: any) => void) { this.on[t] = fn; } }
      const states: string[] = [], pauses: number[] = [];
      socketLink({ url: "ws://x", hello: { type: "hello", key: "k1", role: "page" }, onFrame: () => {}, onState: (st, why) => states.push(why ? `${st}:${why}` : st), onPause: (ms) => pauses.push(ms), WebSocket: WS });
      made[0]!.on.open!({});
      made[0]!.on.message!({ data: JSON.stringify({ type: "roster" }) });
      made[0]!.on.close!({});
      expect(states).toEqual(["connecting", "open", "closed:закрыто с той стороны, код не назван"]);
      expect(made.length).toBe(1);
      expect(pauses[0]).toBeGreaterThan(0);
      vi.advanceTimersByTime(pauses[0]! + 1);
      expect(made.length).toBe(2);
      made[1]!.on.open!({});
      made[1]!.on.message!({ data: JSON.stringify({ type: "roster" }) });
      expect(JSON.parse(made[1]!.sent[0]!)).toEqual({ type: "hello", key: "k1", role: "page" });
      expect(states.slice(3)).toEqual(["connecting", "open"]);
      made[1]!.on.close!({ reason: "revoked" });
      vi.advanceTimersByTime(60_000);
      expect(made.length).toBe(2);
      expect(states.at(-1)).toBe("stopped:revoked");
    } finally {
      vi.useRealTimers();
    }
  });
  // эталон «каждый инструмент договора»: слово пользователя 15 нояб. — «все доки MCP с примерами»; факт — Claude Code обрезает описание на 4 096 знаках
  it("у каждого инструмента есть пример: он проходит схему входа без потерь, описание с примером не длиннее предела Claude Code", () => {
    const tools = contract.tools();
    expect(tools.length).toBeGreaterThan(50);
    for (const d of tools) {
      expect(d.example, `${d.name}: примера нет`).toBeDefined();
      const got = d.input.safeParse(d.example);
      expect(got.success, `${d.name}: пример не проходит схему входа`).toBe(true);
      // ключ примера, которого нет в схеме, схема молча снимает — это тоже провал: переименованное поле осталось бы в примере
      expect(got.data, `${d.name}: схема изменила пример`).toEqual(d.example);
      expect(toolText(d).length, `${d.name}: описание с примером длиннее ${TOOL_TEXT_MAX}`).toBeLessThanOrEqual(TOOL_TEXT_MAX);
      expect(toolText(d)).toContain("Пример: {");
    }
    // пометку «читает» пишет хозяин запроса: меняющий запрос её не несёт
    for (const name of ["fleet.list", "session.history", "keys.models", "people.list", "site.check"]) expect(contract.request(name)!.reads, name).toBe(true);
    for (const name of ["message", "session.open", "session.remove", "shell.run", "keys.set"]) expect(contract.request(name)!.reads, name).toBeUndefined();
  });
  // эталон «вид ставит машина»: у инструмента message поля вида нет; итог, вопрос и весть — служебный запрос только для машины;
  // побудка работника роли (wake) — от службы «Мастерская»: дизайн мастерской, слово владельца 10 дек.
  it("вид входящего: пять видов; служебный запрос notice — не инструмент и только машине; message вида не принимает", () => {
    expect(Kind.options).toEqual(["task", "message", "result", "news", "wake"]);
    expect(notice.tool).toBeUndefined();
    expect(notice.machineOnly).toBe(true);
    expect(notice.input.safeParse({ to: "a@b", kind: "question", text: "x" }).success).toBe(false);
    // задачу даёт только поручение: без номера тикета вида task нет
    expect([notice.input.safeParse({ to: "a@b", kind: "task", text: "x" }).success, notice.input.safeParse({ to: "a@b", kind: "task", text: "x", ticket: "site-w1" }).success]).toEqual([false, true]);
    expect(contract.request("message")!.input.parse({ to: "a@b", text: "x", kind: "result" })).toEqual({ to: "a@b", text: "x" });
    // картина для модели — короткая строка; полная — по full
    expect(fleetList.input.parse({ full: true })).toEqual({ full: true });
  });
  describe("картина флота: кадр разбирается по схеме договора", () => {
    const you = { addr: "pult~a@b.c", person: "~a@b.c", admin: true };
    const machine = { name: "laptop", owner: "~a@b.c", online: true, since: 1 };
    const session = { callsign: "site@laptop", state: "idle" as const, spec: { name: "site", cwd: "~/site" }, by: "~a@b.c", since: 1 };
    const snap = { type: "roster", you, machines: [machine], sessions: [session] };
    const full = applyFrame(emptyPicture, snap);
    it("годный roster и roster.delta дают картину из строк кадра", () => {
      expect(full).toEqual({ picture: { you, machines: { laptop: machine }, sessions: { "site@laptop": session } } });
      const next = applyFrame(full.picture, { type: "roster.delta", machines: [{ ...machine, name: "server" }], gone: ["laptop"], sessions: [{ callsign: "site@laptop", row: null }, { callsign: "docs@server", row: { ...session, callsign: "docs@server" } }] });
      expect(next).toEqual({ picture: { you, machines: { server: { ...machine, name: "server" } }, sessions: { "docs@server": { ...session, callsign: "docs@server" } } } });
      // пустой список — годный кадр: картина без строк
      expect(applyFrame(full.picture, { ...snap, machines: [], sessions: [] }).picture).toEqual({ you, machines: {}, sessions: {} });
      // чужой кадр картину не трогает и отказом не считается
      expect(applyFrame(full.picture, { type: "message" })).toEqual({ picture: full.picture });
    });
    // чьё: живой проход отдельного места 23 дек. (w664) — место отпущено, а сессия стояла «свободной» до перезагрузки страницы
    it("машина убрана из флота — её сессии уходят с ней, чужие на месте", () => {
      const other = { ...session, callsign: "laptop@server" }, two = applyFrame(full.picture, { type: "roster.delta", machines: [{ ...machine, name: "server" }], sessions: [{ callsign: other.callsign, row: other }] }).picture;
      expect(applyFrame(two, { type: "roster.delta", gone: ["laptop"] }).picture).toEqual({ you, machines: { server: { ...machine, name: "server" } }, sessions: { [other.callsign]: other } });
    });
    it("негодный кадр картину не меняет: отказ bad_frame, исключения нет", () => {
      const { machines: _m, ...noMachines } = snap;
      const { sessions: _s, ...noSessions } = snap;
      const bad = [noMachines, noSessions, { ...snap, you: "~a@b.c" }, { type: "roster.delta", gone: "laptop" }, { type: "roster.delta", sessions: [{ callsign: "site@laptop", row: { state: "idle" } }] }];
      for (const f of bad) {
        const r = applyFrame(full.picture, f);
        expect(r.picture).toBe(full.picture);
        expect(r.error).toBe("bad_frame");
      }
      expect(applyFrame(full.picture, noMachines).why).toMatch(/^roster: machines/);
    });
  });
});

describe("соединение: пауза, кадр без связи, слова закрытия", () => {
  type Sock = { on: Record<string, (e: any) => void>; sent: string[] };
  const sockets = () => {
    const made: Sock[] = [];
    class WS { on: Record<string, (e: any) => void> = {}; sent: string[] = []; readyState = 1; constructor() { made.push(this); } send(t: string) { this.sent.push(t); } close() {} addEventListener(t: string, fn: (e: any) => void) { this.on[t] = fn; } }
    return { made, WS: WS as never };
  };

  it("вход закрывает каждое соединение сразу за открытием: паузы растут 0,5 → 1 → 2 с; кадр сервера возвращает отсчёт к началу", () => {
    vi.useFakeTimers();
    const half = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const { made, WS } = sockets(), pauses: number[] = [];
      socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onPause: (ms) => pauses.push(ms), WebSocket: WS });
      for (let i = 0; i < 3; i++) {
        made[i]!.on.open!({});
        made[i]!.on.close!({ reason: "bad_frame" });
        vi.advanceTimersByTime(pauses[i]!);
      }
      expect(pauses).toEqual([500, 1000, 2000]);
      made[3]!.on.open!({});
      made[3]!.on.message!({ data: JSON.stringify({ type: "hello.ok" }) });
      made[3]!.on.close!({});
      expect(pauses[3]).toBe(500);
    } finally {
      half.mockRestore();
      vi.useRealTimers();
    }
  });

  it("кадр без связи не уходит: send отвечает false, после переподключения серверу он не приходит", () => {
    vi.useFakeTimers();
    try {
      const { made, WS } = sockets(), pauses: number[] = [];
      const link = socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onPause: (ms) => pauses.push(ms), WebSocket: WS });
      made[0]!.on.open!({});
      expect(link.send({ type: "a" })).toBe(true);
      made[0]!.on.close!({});
      expect(link.send({ type: "lost" })).toBe(false);
      vi.advanceTimersByTime(pauses[0]!);
      made[1]!.on.open!({});
      expect(made[1]!.sent.map((t) => JSON.parse(t).type)).toEqual(["hello"]);
      expect(link.send({ type: "b" })).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("слова закрытия — одна таблица: «не переподключаться» выводится из неё, клиент останавливается ровно на этих словах", () => {
    expect(STOP_WORDS).toEqual(["bad_key", "revoked", "forbidden", "proto", "replaced"]);
    vi.useFakeTimers();
    try {
      for (const word of Object.keys(CLOSE_WORDS) as Array<keyof typeof CLOSE_WORDS>) {
        const { made, WS } = sockets(), states: string[] = [];
        const link = socketLink({ url: "ws://x", hello: { type: "hello" }, onFrame: () => {}, onState: (s) => states.push(s), WebSocket: WS });
        made[0]!.on.open!({});
        made[0]!.on.close!({ reason: word });
        expect(states.includes("stopped"), word).toBe(CLOSE_WORDS[word].stop);
        link.close();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("провод: отказы словом", () => {
  const frame = { type: "x.y", id: "r1", trace: "t1" };
  const call = (net: unknown) => httpTransport({ base: "http://x", key: "f:1:s", fetch: net as never }).call(frame);

  it("вход ответил не кадром — отказ bad_frame с кодом HTTP", async () => {
    expect(await call(async () => ({ status: 502, text: async () => "<html>Bad Gateway</html>" }))).toMatchObject({ type: "reply", id: "r1", ok: false, error: "bad_frame", why: expect.stringContaining("502"), trace: "t1" });
    expect(await call(async () => ({ status: 200, text: async () => JSON.stringify({ type: "roster" }) }))).toMatchObject({ ok: false, error: "bad_frame" });
  });

  it("сеть упала — отказ offline с причиной", async () => {
    expect(await call(async () => { throw new TypeError("fetch failed"); })).toMatchObject({ type: "reply", id: "r1", ok: false, error: "offline", why: "fetch failed", trace: "t1" });
  });

  // чьё: факт — выкладка 23 дек. 2026: три запроса раннера упали со словами «fetch failed», и чем кончилось соединение, никто не узнал
  it("соединение оборвалось — отказ offline называет код обрыва: сброс, закрытие другой стороной, отказ в соединении", async () => {
    let act = (s: Socket) => void s.resetAndDestroy();
    const server = createServer((s) => void s.on("error", () => {}).once("data", () => act(s)));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const at = () => httpTransport({ base: `http://127.0.0.1:${port}`, key: "f:1:s" }).call(frame), port = (server.address() as AddressInfo).port;
    expect(await at()).toMatchObject({ ok: false, error: "offline", why: expect.stringContaining("ECONNRESET") });
    act = (s) => void s.end();
    expect(await at()).toMatchObject({ ok: false, error: "offline", why: expect.stringContaining("other side closed") });
    await new Promise((done) => server.close(done));
    expect(await at()).toMatchObject({ ok: false, error: "offline", why: expect.stringContaining("ECONNREFUSED") });
  });
});

// устав: «у всех операций должен быть лимит» — предел на весь вызов POST /call вместе с чтением тела, по пределу запрос снят
describe("провод: предел на весь вызов с отменой запроса", () => {
  const frame = { type: "x.y", id: "r1", trace: "t1" };
  /** Ход вызова под часами теста: ответ, если вызов кончился к пределу. */
  async function atLimit(net: typeof fetch) {
    let got: unknown;
    void httpTransport({ base: "http://x", key: "f:1:s", fetch: net }).call(frame).then((r) => (got = r));
    await vi.advanceTimersByTimeAsync(CALL_MS);
    return got;
  }

  it("заголовки не пришли к пределу: запрос отменён, отказ timeout", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const got = await atLimit(((_u: string, init: RequestInit) => ((signal = init.signal ?? undefined), new Promise(() => {}))) as never);
      expect(got).toMatchObject({ type: "reply", id: "r1", ok: false, error: "timeout", trace: "t1" });
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("заголовки пришли, тело не кончилось: к пределу чтение отменено, отказ timeout", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const got = await atLimit((async (_u: string, init: RequestInit) => ((signal = init.signal ?? undefined), { status: 200, text: () => new Promise(() => {}) })) as never);
      expect(got).toMatchObject({ ok: false, error: "timeout" });
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

import { isProvider, PROTOCOLS } from "./index.ts";
describe("ключи флота: у кого есть каталог моделей", () => {
  it("провайдер модели — не аккаунт и не пароль базы", () => {
    // чьё: тикет «книга метрик» — пароль базы хранится ключом флота, а моделей у него нет: страница и Host каталог у него не спрашивают
    expect(PROTOCOLS.filter(isProvider)).toEqual(["anthropic", "openai"]);
  });
});

import { copiedFrom, type TalkRecord } from "./index.ts";
describe("копия разговора", () => {
  // чьё: код — отметка открытия копии несёт исходный разговор from и последнюю взятую запись upto; тикет pmx6r0757-w532
  it("чей разговор и до какого места: только у отметки открытия с исходным разговором; без места — взят целиком", () => {
    const open = (o: object) => ({ seq: 1, at: 1, kind: "mark", what: "open", harness: "claude", way: "memory", ...o }) as TalkRecord;
    expect(copiedFrom(open({ from: "t-a", upto: 7 }))).toEqual({ talk: "t-a", before: 8 });
    expect(copiedFrom(open({ from: "t-a", upto: 0 }))).toEqual({ talk: "t-a", before: 1 });
    expect(copiedFrom(open({ from: "t-a" }))).toEqual({ talk: "t-a" });
    // откат и смена харнеса открывают тот же разговор: исходного у них нет
    for (const r of [open({ upto: 7 }), { seq: 1, at: 1, kind: "in", text: "привет" } as TalkRecord, undefined]) expect(copiedFrom(r)).toBeUndefined();
  });
});

import { asks, atWork, inTurn, isReady, isUp, SessionState, takesMessages, works } from "./index.ts";
describe("вопросы к состоянию сессии", () => {
  // чьё: код — ответы Host (host/src/core/sessions.ts: live, midTurn; host/src/modules/chat/chat.ts: down); тикет pmx6r0757-w525
  it("идёт ход, процесс готов, стоит, примет сообщение — по каждому состоянию", () => {
    const of = (f: (s: SessionState) => boolean) => SessionState.options.filter(f);
    expect(of(inTurn)).toEqual(["starting", "busy", "waiting"]);
    expect(of(isReady)).toEqual(["idle", "busy", "waiting"]);
    expect(of(isUp)).toEqual(["starting", "idle", "busy", "waiting", "stopping"]);
    expect(of(takesMessages)).toEqual(["starting", "idle", "busy", "waiting"]);
  });
  // чьё: стык дизайнов 22 дек. — «работает ли сессия» решает одна функция
  it("работает — ход или фоновая работа; в деле — ещё и не ждёт ни ответа, ни сброса лимита", () => {
    const ask = { ask: "q1", kind: "question" as const, text: "Какую ветку?", at: 1 };
    const rows = [{ state: "idle" }, { state: "idle", background: true }, { state: "busy" }, { state: "waiting", ask }, { state: "busy", wait: 5 }] as Parameters<typeof atWork>[0][];
    expect(rows.map((r) => [works(r), atWork(r)])).toEqual([[false, false], [true, true], [true, true], [true, false], [true, false]]);
  });
  it("вопрос ждёт того, кому адресован: человеку или его устройству; родителю, другому человеку и без адресата — нет", () => {
    const ask = (to?: string) => ({ ask: { id: "q", kind: "question" as const, text: "?", at: 1, ...(to ? { to } : {}) } });
    expect(["~a@b.c", "pult~a@b.c", "~x@b.c", "lead@laptop", undefined].map((to) => asks(ask(to), "~a@b.c"))).toEqual([true, true, false, false, false]);
    expect([asks({ ask: null }, "~a@b.c"), asks(ask("~a@b.c"), "")]).toEqual([false, false]);
  });
});

// чьё: закреплённая секция «Три стопки: видно, чего ждёт каждый тикет» (слово владельца 12 дек.); деление «в работе» — решение code-trim 22 дек.
describe("ход тикета", () => {
  it("стоит с часа, который назвала служба, пока держатель не взялся за дело; ждёт ответа или лимита, строки его нет — верим службе", () => {
    const at = (row?: Pick<SessionRow, "state" | "background" | "ask" | "wait">) => standsNow({ stands: 5 }, row);
    expect([at(), at({ state: "idle" }), at({ state: "waiting", ask: { id: "q", kind: "question", text: "?", at: 1 } }), at({ state: "busy", wait: 9 }), at({ state: "idle", background: true, wait: 9 })]).toEqual([5, 5, 5, 5, 5]);
    expect([at({ state: "busy" }), at({ state: "starting" }), at({ state: "idle", background: true }), standsNow({}, { state: "idle" })]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

import { splitFolder } from "./index.ts";
describe("адрес папки репозитория", () => {
  it("репозиторий и папка в нём; вложенная папка — целиком", () => {
    expect(splitFolder("team/profiles/ops")).toEqual({ repo: "team/profiles", folder: "ops" });
    expect(splitFolder("team/profiles/ops/night")).toEqual({ repo: "team/profiles", folder: "ops/night" });
  });
  it("короткий адрес — не папка", () => {
    for (const id of ["", "team", "team/profiles", "team/profiles/", "team//ops"]) expect(splitFolder(id)).toBeNull();
  });
  it("выход из папки — не адрес", () => {
    for (const id of ["team/profiles/..", "team/profiles/../other", "team/profiles/ops/../..", "../profiles/ops", "team/profiles/."]) expect(splitFolder(id)).toBeNull();
  });
});
