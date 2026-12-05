import { describe, expect, it } from "vitest";
import type { LedgerEvent } from "@sb/protocol";
import { stand } from "../../test/stand.ts";

const FILES = [
  { name: "host.tgz", sha256: "a".repeat(64), size: 10 },
  { name: "keeper-linux-amd64", sha256: "b".repeat(64), size: 20 },
  { name: "keeper-windows-amd64.exe", sha256: "c".repeat(64), size: 30 },
];

describe("выпуски", () => {
  it("загрузка сборки: ссылки PUT на каждый файл в папке своего флота; каталог показывает сборку", async () => {
    const s = stand();
    const up = (await s.ask("builds.upload", { build: 412, commit: "abc", files: FILES })).result as { links: Record<string, string> };
    expect(Object.keys(up.links)).toEqual(FILES.map((f) => f.name));
    expect(up.links["host.tgz"]).toContain(`/sb2-files/builds/${s.fleet}/412/host.tgz?`);
    expect(up.links["host.tgz"]).toContain("X-Amz-Signature=");
    expect((await s.ask("builds.list")).result).toMatchObject({ stable: null, pins: {}, builds: [{ build: 412, commit: "abc", files: FILES.map((f) => f.name) }] });
    expect(await s.ask("builds.upload", { build: 413, files: FILES }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("выкладка: сборки нет — not_found; есть — запись, кадр «план изменился» всем Keeper и событие журнала", async () => {
    const s = stand();
    expect(await s.ask("builds.deploy", { build: 412 })).toMatchObject({ ok: false, error: "not_found" });
    expect(s.seen.broadcasts).toHaveLength(0);
    await s.ask("builds.upload", { build: 412, files: FILES });
    const r = await s.ask("builds.deploy", { build: 412 });
    // ответ называет машины, чья служба получила весть: шаг выкладки ждёт на новой сборке только их
    expect(r).toMatchObject({ ok: true, result: { told: ["laptop", "server", "anya-pc", "oleg-mac"], rev: 1 } });
    expect(s.sent("keeper")).toMatchObject([{ to: ["keeper"], frame: { type: "plan.changed", trace: r.trace } }]);
    expect((await s.ask("builds.list")).result).toMatchObject({ stable: 412 });
    const events = ((await s.ask("ledger.read", { what: "builds." })).result as { events: LedgerEvent[] }).events;
    expect(events).toMatchObject([{ what: "builds.deploy", who: "pult~yuri@example.com", text: "сборка 412", trace: r.trace }]);
  });

  it("план машины: её закрепление важнее сборки флота; снятие закрепления возвращает сборку флота; ссылки GET по ОС", async () => {
    const s = stand();
    expect((await s.ask("builds.plan", { os: "linux" }, "klaptop")).result).toBeNull();
    await s.ask("builds.upload", { build: 412, files: FILES });
    await s.ask("builds.upload", { build: 409, files: FILES });
    await s.ask("builds.deploy", { build: 412 });
    await s.ask("builds.deploy", { build: 409, machine: "laptop" });
    const plan = (await s.ask("builds.plan", { os: "windows" }, "klaptop")).result as { build: number; host: { url: string; sha256: string }; keeper: { url: string; sha256: string } };
    expect(plan.build).toBe(409);
    expect(plan.host.sha256).toBe("a".repeat(64));
    expect(plan.keeper.sha256).toBe("c".repeat(64));
    expect(plan.keeper.url).toContain(`/builds/${s.fleet}/409/keeper-windows-amd64.exe?`);
    expect(((await s.ask("builds.plan", { os: "linux" }, "kolegm")).result as { build: number }).build).toBe(412);
    await s.ask("builds.deploy", { build: null, machine: "laptop" });
    expect(((await s.ask("builds.plan", { os: "linux" }, "klaptop")).result as { build: number }).build).toBe(412);
    // план спрашивает только машина
    expect(await s.ask("builds.plan", { os: "linux" }, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
    // файла под эту ОС в сборке нет — отказ словом
    expect(await s.ask("builds.plan", { os: "linux", arch: "arm64" }, "klaptop")).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("выпуски: человек ставит машину", () => {
  it("builds.keeper отдаёт файл Keeper стоящей сборки и ссылку; сборка не назначена — not_found", async () => {
    const s = stand();
    expect(await s.ask("builds.keeper", { os: "linux" }, "kanya1")).toMatchObject({ ok: false, error: "not_found" });
    await s.ask("builds.upload", { build: 412, files: FILES });
    await s.ask("builds.deploy", { build: 412 });
    const r = (await s.ask("builds.keeper", { os: "linux" }, "kanya1")).result as { build: number; file: string; url: string; sha256: string };
    expect(r).toMatchObject({ build: 412, file: "keeper-linux-amd64", sha256: "b".repeat(64) });
    expect(r.url).toContain(`/builds/${s.fleet}/412/keeper-linux-amd64?`);
    expect((await s.ask("builds.keeper", { os: "windows" }, "kanya1")).result).toMatchObject({ file: "keeper-windows-amd64.exe", sha256: "c".repeat(64) });
  });
});

describe("выпуски: отпечаток кода", () => {
  it("отпечаток, названный при загрузке, виден в каталоге у своей сборки", async () => {
    const s = stand();
    await s.ask("builds.upload", { build: 412, digest: "d".repeat(64), files: FILES });
    await s.ask("builds.upload", { build: 413, files: FILES });
    const list = (await s.ask("builds.list")).result as { builds: { build: number; digest?: string }[] };
    expect(list.builds.map((b) => [b.build, b.digest])).toEqual([[413, undefined], [412, "d".repeat(64)]]);
    await s.ask("builds.deploy", { build: 413 });
    await s.ask("builds.deploy", { build: 412, machine: "laptop" });
    expect((await s.ask("builds.list")).result).toMatchObject({ stable: 413, pins: { laptop: 412 } });
  });
});

// устав: «система ловит» — отказ словом с причиной, ничего не изменено
describe("выпуски: отказы словом", () => {
  it("флоту без номера сборки — bad_input: сборка флота прежняя, Keeper никто не звал", async () => {
    const s = stand();
    await s.ask("builds.upload", { build: 412, files: FILES });
    await s.ask("builds.deploy", { build: 412 });
    s.seen.broadcasts.length = 0;
    expect(await s.ask("builds.deploy", { build: null })).toMatchObject({ ok: false, error: "bad_input" });
    expect((await s.ask("builds.list")).result).toMatchObject({ stable: 412 });
    expect(s.seen.broadcasts).toHaveLength(0);
  });

  it("в стоящей сборке нет Keeper под эту ОС — not_found с номером сборки и именем файла", async () => {
    const s = stand();
    await s.ask("builds.upload", { build: 412, files: FILES });
    await s.ask("builds.deploy", { build: 412 });
    const r = await s.ask("builds.keeper", { os: "linux", arch: "arm64" }, "kanya1");
    expect(r).toMatchObject({ ok: false, error: "not_found" });
    expect(String(r.why)).toContain("412");
    expect(String(r.why)).toContain("keeper-linux-arm64");
  });
});

const sha = (c: string) => c.repeat(64);
const NEEDS = [{ name: "node", version: "24.1.0" }, { name: "claude", version: "0.3.1" }];
/** Файлы сборки с частями: build — сборка, где собран Keeper (отпечаток не менялся — прежний номер и файл). */
const parts = (host: { print: string; build: number; c: string }, keeper: { print: string; build: number; c: string }) => [
  { name: "host.tgz", sha256: sha(host.c), size: 10, print: host.print, build: host.build, needs: NEEDS },
  { name: "keeper-linux-amd64", sha256: sha(keeper.c), size: 20, print: keeper.print, build: keeper.build },
  { name: "keeper-windows-amd64.exe", sha256: sha(keeper.c === "2" ? "3" : "9"), size: 30, print: keeper.print, build: keeper.build },
];
const PROGRAMS = [
  { name: "node", version: "24.1.0", os: "linux", arch: "amd64", sha256: sha("4"), size: 40 },
  { name: "node", version: "24.1.0", os: "windows", arch: "amd64", sha256: sha("5"), size: 50 },
  { name: "claude", version: "0.3.1", os: "linux", arch: "amd64", sha256: sha("6"), size: 60 },
  { name: "claude", version: "0.3.1", os: "windows", arch: "amd64", sha256: sha("7"), size: 70 },
];
type Links = { links: Record<string, string> };
/** Сборка с частями в каталоге: файлы, на которые каталог дал ссылки, легли в хранилище флота, и запрос повторён — как делает сборщик. */
async function put(s: ReturnType<typeof stand>, input: { build: number; files: unknown[]; programs?: unknown[] }): Promise<void> {
  const { links } = (await s.ask("builds.upload", input)).result as Links;
  for (const sha256 of Object.keys(links)) await s.env.FILES.put(`builds/${s.fleet}/sha256/${sha256}`, "файл");
  expect(((await s.ask("builds.upload", input)).result as Links).links).toEqual({});
}
type PlanView = { build: number; rev?: number; host: { url: string; sha256: string }; parts?: { name: string; print: string; build: number; sha256: string; needs: unknown[] }[]; programs?: { name: string; version: string; sha256: string; file: string }[] };

describe("выпуски: части и программы", () => {
  it("загрузка: ссылки — по отпечатку содержимого и только на то, чего в хранилище нет; сборка записана, когда её файлы лежат", async () => {
    const s = stand();
    await s.env.FILES.put(`builds/${s.fleet}/sha256/${sha("4")}`, "уже лежит");
    const input = { build: 500, files: parts({ print: "h1", build: 500, c: "1" }, { print: "k1", build: 500, c: "2" }), programs: PROGRAMS };
    const up = (await s.ask("builds.upload", input)).result as Links;
    expect(Object.keys(up.links).sort()).toEqual(["1", "2", "3", "5", "6", "7"].map(sha));
    expect(up.links[sha("1")]).toContain(`/builds/${s.fleet}/sha256/${sha("1")}?`);
    // загрузка оборвалась на последнем файле: каталог не знает ни сборки, ни её программ — следующая сборка на них не сошлётся
    for (const c of ["1", "2", "3", "5", "6"]) await s.env.FILES.put(`builds/${s.fleet}/sha256/${sha(c)}`, "файл");
    expect(Object.keys(((await s.ask("builds.upload", input)).result as Links).links)).toEqual([sha("7")]);
    expect((await s.ask("builds.list")).result).toMatchObject({ builds: [], programs: [] });
    expect(await s.ask("builds.deploy", { build: 500 })).toMatchObject({ ok: false, error: "not_found" });
    await s.env.FILES.put(`builds/${s.fleet}/sha256/${sha("7")}`, "файл");
    expect(((await s.ask("builds.upload", input)).result as Links).links).toEqual({});
    const list = (await s.ask("builds.list")).result as { builds: { build: number; parts?: { name: string; print: string; build: number }[] }[]; programs: unknown[] };
    expect(list.programs).toHaveLength(4);
    expect(list.builds[0]!.parts!.map((p) => [p.name, p.print, p.build])).toEqual([["host.tgz", "h1", 500], ["keeper-linux-amd64", "k1", 500], ["keeper-windows-amd64.exe", "k1", 500]]);
  });

  it("загрузка: файла прежней части или программы, которую каталог знает, в хранилище нет — ссылка на него, сборка не записана; файлы разного вида в одной сборке — отказ", async () => {
    const s = stand();
    await put(s, { build: 500, files: parts({ print: "h1", build: 500, c: "1" }, { print: "k1", build: 500, c: "2" }), programs: PROGRAMS });
    await s.env.FILES.delete(`builds/${s.fleet}/sha256/${sha("2")}`);
    await s.env.FILES.delete(`builds/${s.fleet}/sha256/${sha("6")}`);
    // сборка 501 называет прежний Keeper и программы, которых сама не несёт
    const next = { build: 501, files: parts({ print: "h2", build: 501, c: "8" }, { print: "k1", build: 500, c: "2" }) };
    await s.env.FILES.put(`builds/${s.fleet}/sha256/${sha("8")}`, "файл");
    expect(Object.keys(((await s.ask("builds.upload", next)).result as Links).links).sort()).toEqual([sha("2"), sha("6")]);
    expect(((await s.ask("builds.list")).result as { builds: { build: number }[] }).builds.map((b) => b.build)).toEqual([500]);
    expect(await s.ask("builds.upload", { build: 502, files: [FILES[0]!, ...next.files.slice(1)] })).toMatchObject({ ok: false, error: "bad_input" });
  });

  it("частями плана называется всё, что собрал сборщик: архив посредника со своими программами — третья часть; архив без программ — не часть", async () => {
    const s = stand();
    const proxy = { name: "proxy.tgz", sha256: sha("b"), size: 15, print: "p1", build: 500 };
    const base = parts({ print: "h1", build: 500, c: "1" }, { print: "k1", build: 500, c: "2" });
    // сборка до того, как каталог стал класть посредника в план: его архив программ не называет — запустить не на чем
    await put(s, { build: 500, files: [...base, proxy], programs: PROGRAMS });
    await s.ask("builds.deploy", { build: 500 });
    const before = (await s.ask("builds.plan", { os: "linux", parts: true }, "klaptop")).result as PlanView;
    expect(before.parts!.map((p) => p.name)).toEqual(["keeper", "host"]);
    // посредник называет программы — часть плана: в порядке сборщика, со своими программами; программы плана — всех частей, без повторов
    await put(s, { build: 501, files: [...base, { ...proxy, needs: [NEEDS[0]] }] });
    await s.ask("builds.deploy", { build: 501 });
    const plan = (await s.ask("builds.plan", { os: "linux", parts: true }, "klaptop")).result as PlanView;
    expect(plan.parts!.map((p) => [p.name, p.print, p.build, p.sha256, p.needs])).toEqual([["keeper", "k1", 500, sha("2"), []], ["host", "h1", 500, sha("1"), NEEDS], ["proxy", "p1", 500, sha("b"), [NEEDS[0]]]]);
    expect(plan.programs!.map((p) => p.name)).toEqual(["node", "claude"]);
  });

  // источник: дизайн «Машина для скриптов», слово владельца 5 дек. — вид машины хранит флот, каталог спрашивает его при каждом вопросе о плане
  it("машина для скриптов: в плане один Keeper её системы, программ нет — на любой ОС; вид снят у флота — следующий план несёт все части", async () => {
    const s = stand();
    const mac = { name: "keeper-darwin-arm64", sha256: sha("d"), size: 25, print: "k1", build: 500 };
    await put(s, { build: 500, files: [...parts({ print: "h1", build: 500, c: "1" }, { print: "k1", build: 500, c: "2" }), mac], programs: PROGRAMS });
    await s.ask("builds.deploy", { build: 500 });
    expect((await s.ask("builds.keeper", { os: "darwin" }, "kanya1")).result).toMatchObject({ build: 500, file: "keeper-darwin-arm64", sha256: sha("d") });
    const laptop = s.machines.find((m) => m.name === "laptop")!;
    laptop.kind = "scripts";
    const plan = async (os: string, arch: string) => (await s.ask("builds.plan", { os, arch, parts: true }, "klaptop")).result as PlanView;
    const darwin = await plan("darwin", "arm64");
    expect(darwin.parts!.map((p) => [p.name, p.sha256])).toEqual([["keeper", sha("d")]]);
    expect(darwin.programs).toEqual([]);
    const linux = await plan("linux", "amd64");
    expect(linux.parts!.map((p) => [p.name, p.sha256])).toEqual([["keeper", sha("2")]]);
    expect(linux.programs).toEqual([]);
    // Keeper, который частей не читает, получил бы план прежних полей — с Host: машине для скриптов он не отдаётся
    expect(await s.ask("builds.plan", { os: "linux" }, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
    // вида у флота больше нет: копии каталог не держит — тот же вопрос получает части обычной машины
    delete laptop.kind;
    expect((await plan("linux", "amd64")).parts!.map((p) => p.name)).toEqual(["keeper", "host"]);
  });

  it("обычная машина на macOS: программ Host под неё нет — отказ словом, а не план без Host", async () => {
    const s = stand();
    const mac = { name: "keeper-darwin-arm64", sha256: sha("d"), size: 25, print: "k1", build: 500 };
    await put(s, { build: 500, files: [...parts({ print: "h1", build: 500, c: "1" }, { print: "k1", build: 500, c: "2" }), mac], programs: PROGRAMS });
    await s.ask("builds.deploy", { build: 500 });
    expect(await s.ask("builds.plan", { os: "darwin", arch: "arm64", parts: true }, "klaptop")).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("под darwin arm64 нет в каталоге") });
  });

  it("план Keeper, который читает части: части по отпечатку, программы под его ОС, ревизия растёт с каждым назначением", async () => {
    const s = stand();
    await put(s, { build: 500, files: parts({ print: "h1", build: 500, c: "1" }, { print: "k1", build: 500, c: "2" }), programs: PROGRAMS });
    await s.ask("builds.deploy", { build: 500 });
    const plan = (await s.ask("builds.plan", { os: "windows", parts: true }, "klaptop")).result as PlanView;
    expect(plan).toMatchObject({ build: 500, rev: 1, host: { sha256: sha("1") } });
    expect(plan.host.url).toContain(`/builds/${s.fleet}/sha256/${sha("1")}?`);
    expect(plan.parts).toEqual([
      { name: "keeper", print: "k1", build: 500, file: "keeper-windows-amd64.exe", sha256: sha("3"), size: 30, needs: [] },
      { name: "host", print: "h1", build: 500, file: "host.tgz", sha256: sha("1"), size: 10, needs: NEEDS },
    ]);
    expect(plan.programs!.map((p) => [p.name, p.version, p.sha256])).toEqual([["node", "24.1.0", sha("5")], ["claude", "0.3.1", sha("7")]]);
    // тот же отпечаток Keeper в следующей сборке — прежний файл и прежний номер; Host — новый
    await put(s, { build: 501, files: parts({ print: "h2", build: 501, c: "8" }, { print: "k1", build: 500, c: "2" }) });
    await s.ask("builds.deploy", { build: 501 });
    const next = (await s.ask("builds.plan", { os: "linux", parts: true }, "klaptop")).result as PlanView;
    expect(next).toMatchObject({ build: 501, rev: 2 });
    expect(next.parts!.map((p) => [p.name, p.print, p.build, p.sha256])).toEqual([["keeper", "k1", 500, sha("2")], ["host", "h2", 501, sha("8")]]);
    // закрепление машины — тоже назначение
    await s.ask("builds.deploy", { build: 500, machine: "laptop" });
    expect((await s.ask("builds.plan", { os: "linux", parts: true }, "klaptop")).result).toMatchObject({ build: 500, rev: 3 });
    // программы части под эту систему в каталоге нет — отказ словом
    await put(s, { build: 502, files: parts({ print: "h3", build: 502, c: "a" }, { print: "k1", build: 500, c: "2" }).map((f) => (f.needs ? { ...f, needs: [{ name: "agy", version: "1.0.0" }] } : f)) });
    await s.ask("builds.deploy", { build: 502, machine: "laptop" });
    expect(await s.ask("builds.plan", { os: "linux", parts: true }, "klaptop")).toMatchObject({ ok: false, error: "not_found" });
  });

  it("переход: вопрос без поля parts получает мост — ту же сборку прежними полями под номером сборки её файла Keeper; закрепление на сборке без частей — её план при любом вопросе", async () => {
    const s = stand();
    await put(s, { build: 500, files: parts({ print: "h1", build: 500, c: "1" }, { print: "k1", build: 500, c: "2" }), programs: PROGRAMS });
    // сборка 501: Host новый, файл Keeper прежний — собран в сборке 500
    await put(s, { build: 501, files: parts({ print: "h2", build: 501, c: "8" }, { print: "k1", build: 500, c: "2" }) });
    await s.ask("builds.deploy", { build: 501 });
    const bridge = (await s.ask("builds.plan", { os: "linux" }, "klaptop")).result as PlanView & { keeper: { url: string; sha256: string } };
    // номер — тот, что назовёт сам файл Keeper: им прежний Keeper сверяет подмену себя; Host — назначенной сборки; новых полей нет
    expect([bridge.build, bridge.host.sha256, bridge.keeper.sha256, bridge.rev, bridge.parts, bridge.programs]).toEqual([500, sha("8"), sha("2"), undefined, undefined, undefined]);
    expect(bridge.host.url).toContain(`/builds/${s.fleet}/sha256/${sha("8")}?`);
    expect(bridge.keeper.url).toContain(`/builds/${s.fleet}/sha256/${sha("2")}?`);
    expect((await s.ask("builds.plan", { os: "linux", parts: true }, "klaptop")).result).toMatchObject({ build: 501, rev: 1, parts: [{ name: "keeper", build: 500 }, { name: "host", build: 501 }] });
    // след перехода — в журнале флота: по строке на вопрос без поля, вопрос с полем следа не оставляет
    const trail = ((await s.ask("ledger.read", { what: "builds.plan" })).result as { events: LedgerEvent[] }).events;
    expect(trail).toMatchObject([{ machine: "laptop", text: "Keeper машины не читает части: по сборке 501 отдан мост на Keeper сборки 500", data: { build: 501, keeper: 500 } }]);
    await s.ask("builds.upload", { build: 411, files: FILES });
    await s.ask("builds.deploy", { build: 411, machine: "laptop" });
    for (const q of [{}, { parts: true }]) {
      const pinned = (await s.ask("builds.plan", { os: "linux", ...q }, "klaptop")).result as PlanView;
      expect([pinned.build, pinned.parts]).toEqual([411, undefined]);
      expect(pinned.host.url).toContain(`/builds/${s.fleet}/411/host.tgz?`);
    }
  });

  it("ссылка по отпечатку: файл лежит в хранилище флота — ссылка GET; не лежит — not_found; спрашивает только машина", async () => {
    const s = stand();
    await s.env.FILES.put(`builds/${s.fleet}/sha256/${sha("1")}`, "файл");
    const r = (await s.ask("builds.link", { sha256: sha("1") }, "klaptop")).result as { url: string };
    expect(r.url).toContain(`/builds/${s.fleet}/sha256/${sha("1")}?`);
    expect(r.url).toContain("X-Amz-Signature=");
    expect(await s.ask("builds.link", { sha256: sha("2") }, "klaptop")).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("builds.link", { sha256: sha("1") }, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
  });
});

describe("выпуски: закрепление и отпечаток", () => {
  it("закрепление — только за машиной флота: чужое имя — not_found; снятие проходит и для ушедшей; каталог показывает закрепления машин флота", async () => {
    const s = stand();
    await s.ask("builds.upload", { build: 412, files: FILES });
    expect(await s.ask("builds.deploy", { build: 412, machine: "ghost" })).toMatchObject({ ok: false, error: "not_found" });
    expect((await s.ask("builds.list")).result).toMatchObject({ pins: {} });
    await s.ask("builds.deploy", { build: 412, machine: "laptop" });
    // машина ушла из флота: её закрепление каталог не показывает, снять его можно
    const laptop = s.machines.splice(s.machines.findIndex((m) => m.name === "laptop"), 1);
    expect((await s.ask("builds.list")).result).toMatchObject({ pins: {} });
    expect(await s.ask("builds.deploy", { build: null, machine: "laptop" })).toMatchObject({ ok: true });
    s.machines.push(...laptop);
    expect((await s.ask("builds.list")).result).toMatchObject({ pins: {} });
  });

  it("сборка загружена с отпечатком, затем снова без него — в каталоге отпечатка нет", async () => {
    const s = stand();
    await s.ask("builds.upload", { build: 412, digest: "d".repeat(64), files: FILES });
    await s.ask("builds.upload", { build: 412, files: FILES });
    const list = (await s.ask("builds.list")).result as { builds: { build: number; digest?: string }[] };
    expect(list.builds.map((b) => [b.build, b.digest])).toEqual([[412, undefined]]);
  });
});
