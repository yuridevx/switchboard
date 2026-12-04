// Пределы модуля запуска скриптов: жизнь запуска, уборка итога, пороги файлов $SB_OUT. Время — часы стенда: тест двигает их сам.
// Источник свойств — нынешнее поведение кода: у каждого эталона пометка «чьё: код».
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as shell } from "../src/modules/shell/shell.ts";
import { stand, type Stand } from "../stand/index.ts";

const HOUR = 60 * 60 * 1000;
const KB = 1024;

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const root = () => mkdtempSync(join(tmpdir(), "sb2-shell-"));
const ends = () => st!.journal().filter((l) => l.msg === "run_end") as any[];

describe("shell: пределы", () => {
  // чьё: код — shell.ts, RUN_MS: «предел жизни запуска» 6 часов, итог stopped; TTL_MS: «сутки от конца запуска итог хранится»
  it("запуск живёт 6 часов: по пределу снят с итогом stopped; итог хранится сутки от конца, потом запуска нет и его папка убрана", async () => {
    const dir = root();
    st = await stand({ modules: [shell({ root: dir })] });
    const started = (await st.request("shell.run", { to: "@laptop", shell: "node", script: "setTimeout(() => {}, 3600000)" })).result as { run: string; state: string };
    expect(started.state).toBe("running");
    await st.clock.due(6 * HOUR);
    const stopped = (await st.request("shell.wait", { to: "@laptop", run: started.run, wait: 60 })).result as any;
    expect(stopped).toMatchObject({ state: "stopped", ms: 6 * HOUR });
    expect(stopped.code).toBeUndefined();
    expect(ends().map((l) => [l.run, l.state])).toEqual([[started.run, "stopped"]]);
    expect(readdirSync(dir)).toHaveLength(1);
    // до суток итог на месте
    st.clock.advance(23 * HOUR);
    expect((await st.request("shell.wait", { to: "@laptop", run: started.run })).result).toMatchObject({ state: "stopped" });
    await st.clock.due(HOUR);
    expect(await st.request("shell.wait", { to: "@laptop", run: started.run })).toMatchObject({ ok: false, error: "no_run" });
    expect(readdirSync(dir)).toEqual([]);
  }, 40_000);

  // чьё: код — shell.ts, ended: сутки хранения идут от конца запуска любого итога; предел жизни у кончившегося запуска снят
  it("запуск кончился сам: через 6 часов итог тот же — done, через сутки от конца его нет", async () => {
    const dir = root();
    st = await stand({ modules: [shell({ root: dir })] });
    const done = (await st.request("shell.run", { to: "@laptop", shell: "node", script: "console.log(1)", wait: 30 })).result as { run: string; state: string };
    expect(done.state).toBe("done");
    st.clock.advance(6 * HOUR);
    expect((await st.request("shell.wait", { to: "@laptop", run: done.run })).result).toMatchObject({ state: "done", out: "1\n" });
    expect(ends()).toHaveLength(1);
    await st.clock.due(18 * HOUR);
    expect(await st.request("shell.wait", { to: "@laptop", run: done.run })).toMatchObject({ ok: false, error: "no_run" });
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  }, 40_000);

  // чьё: код — shell.ts, FILE_MAX и FILES_MAX: файл из $SB_OUT идёт в ответ целиком, если он не больше 256 КБ; всего — не больше 2 МБ; больший — только имя и размер
  it("файлы $SB_OUT: ровно 256 КБ — целиком, на байт больше — имя и размер; целиком в ответе не больше 2 МБ", async () => {
    st = await stand({ modules: [shell({ root: root() })] });
    // девять файлов ровно по порогу — 2,25 МБ: в 2 МБ входят восемь
    const script = `import fs from "node:fs";
const out = process.env.SB_OUT;
for (let i = 0; i < 9; i++) fs.writeFileSync(out + "/edge-" + i + ".bin", Buffer.alloc(${256 * KB}, 97));
fs.writeFileSync(out + "/over.bin", Buffer.alloc(${256 * KB + 1}, 98));`;
    const done = (await st.request("shell.run", { to: "@laptop", shell: "node", script, wait: 30 })).result as any;
    expect(done.state).toBe("done");
    const files = done.files as Array<{ name: string; size: number; base64?: string }>;
    expect(files.map((f) => f.name).sort()).toEqual([...Array.from({ length: 9 }, (_, i) => `edge-${i}.bin`), "over.bin"]);
    expect(files.find((f) => f.name === "over.bin")).toEqual({ name: "over.bin", size: 256 * KB + 1 });
    const edge = files.filter((f) => f.name.startsWith("edge-"));
    const whole = edge.filter((f) => f.base64 !== undefined);
    expect(whole).toHaveLength(8);
    expect(whole.every((f) => Buffer.from(f.base64!, "base64").length === 256 * KB)).toBe(true);
    expect(whole.reduce((n, f) => n + f.size, 0)).toBe(2 * KB * KB);
    expect(edge.filter((f) => f.base64 === undefined)).toEqual([{ name: expect.any(String), size: 256 * KB }]);
  }, 40_000);
});
