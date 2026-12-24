// Живая проверка входа ChatGPT: node tools/fleet/live-login.ts box cli m1 m2 — только во флоте в коробке: настоящему аккаунту вход не меняют.
// Единственный аккаунт проекта получает вход с одноразовым долгим токеном (заказ двойника «rotating»), и первый токен доступа провайдер не принимает.
// Две машины зовут модель разом: обмен один, оба хода доходят, аккаунт остаётся в выборе.
// чьё: рабочий флот, 17–18 и 20 дек. 2026 — отвергнут токен доступа, а сессии стояли 13,6 и 10,6 ч (pmx6r0757-w1210); слово code-chief 24 дек. — «две
// машины, которые просят обмен разом».
import { CHATGPT } from "@sb/protocol";
import { check, Failed } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

await check(async (t: any) => {
  await t.step("провайдер отверг токен доступа единственного аккаунта ChatGPT: две машины зовут модель разом — обмен один, оба хода дошли, аккаунт в выборе", async () => {
    const list = async (): Promise<any[]> => (await t.must("keys.list", {})).keys.filter((k: any) => k.protocol === CHATGPT);
    const [mine, ...others] = await list();
    if (!mine || !/^http:\/\/127\.0\.0\.1[:/]/.test(mine.base ?? "")) throw new Failed("аккаунта ChatGPT у двойника нет: проверка идёт только во флоте в коробке");
    const set = (go: any, name: string, more: object) => go("keys.set", { name, protocol: CHATGPT, base: mine.base, ...more });
    /** Правка ключей дошла до посредников обеих машин: каждый перечитал лестницу. */
    const reread = async (act: () => Promise<unknown>) => {
      const last = async (machine: string) => Math.max(0, ...(await t.journal({ machine })).filter((l: any) => l.msg === "ladder.read").map((l: any): number => l.t));
      const machines = [t.machine, t.second], was = await Promise.all(machines.map(last));
      await act();
      await t.wait("посредники обеих машин перечитали лестницу", async () => (await Promise.all(machines.map(last))).every((x, i) => x > (was[i] ?? 0)));
    };
    // сессии открыты раньше: проверяется вызов посреди работы, а не запуск программы
    const both = await Promise.all([t.machine, t.second].map((machine) => t.session({ name: "login", machine })));
    for (const s of both) await s.turn(turn(say(`before-${t.tag}`)));
    for (const k of others) {
      t.defer(`канал ${k.name}`, (go: any) => set(go, k.name, { channels: { codex: { mode: "auto" } } }));
      await t.must("keys.set", { name: k.name, protocol: CHATGPT, channels: { codex: { mode: "off" } } });
    }
    const family = `rotating-${t.tag}`;
    t.defer(`вход ${mine.name}`, (go: any) => set(go, mine.name, { value: `box-gpt-back-${t.tag}` }));
    await reread(() => t.must("keys.set", { name: mine.name, protocol: CHATGPT, base: mine.base, value: `${family}~0` }));

    const word = `after-${t.tag}`, replies = await Promise.all(both.map((s) => s.turn(turn(say(word)))));
    for (const [i, r] of replies.entries()) if (r.end.stop !== "done" || !r.has(word)) throw new Failed(`ход ${both[i].callsign}: ${JSON.stringify(r.end).slice(0, 200)}`);
    const calls = (await Promise.all(both.map((s) => t.journal({ session: s.callsign })))).map((lines) => lines.filter((l: any) => l.msg === "call" && l.account === mine.name).map((l: any): number => l.status));
    if (!calls.flat().includes(401)) throw new Failed(`отказа 401 не было — проверять нечего: ${JSON.stringify(calls)}`);
    const spent = (await (await fetch(`${new URL(mine.base).origin}/oauth/spent?family=${family}`)).json()) as number[];
    if (JSON.stringify(spent) !== "[0,1]") throw new Failed(`обменов входа: ${JSON.stringify(spent)}, ждали по одному на токен — [0,1]`);
    const now = (await list()).find((k) => k.name === mine.name);
    if (!now?.ok) throw new Failed(`аккаунт выбыл: ${JSON.stringify(now).slice(0, 200)}`);
    return `401 услышали ${calls.filter((c) => c.includes(401)).length} из 2 машин, обменов ${spent.length - 1}, оба хода дошли, ${mine.name} в выборе`;
  });
});
