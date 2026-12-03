// Живая проверка плана подписок: node tools/fleet/live-strategy.ts <флот> <устройство>
// Свойство потока между частями: аккаунт, поставленный в план, получает отметку в списке ключей — её читают машины; план читается инструментом MCP,
// как его читает сессия из чата; режимы каналов аккаунта ставит человек — план их не трогает; вне плана аккаунт остаётся в ответе плана.
// Подписка аккаунта в плане — $200 весь месяц: счетов и шагов в биллинге у плана нет, окна — недели лимита от часа сброса, который называет Claude.
import { CLAUDE } from "@sb/protocol";
import { check } from "./harness.mjs";

const WEEK = 7 * 24 * 3_600_000;

await check(async (t) => {
  /** Вызов инструмента сервера MCP флота: ответ — объект из текста ответа; отказ — исключение с его текстом. */
  const tool = async (name: string, args: unknown): Promise<any> => {
    const r = await t.mcp("tools/call", { name, arguments: args });
    if (r.isError) throw new Error(`${name}: ${JSON.stringify(r).slice(0, 300)}`);
    return JSON.parse(r.content[0]!.text);
  };
  const keyOf = async (name: string) => (await t.must("keys.list", {})).keys.find((k: any) => k.name === name);
  const planOf = async (name: string) => (await tool("strategy_get", {})).accounts.find((a: any) => a.account === name);
  /** Окна плана — недели подряд; есть окна — одно из них идёт сейчас. Часа сброса у аккаунта коробки может не быть: тогда окон нет. */
  const weeks = (p: any): string => {
    if (!p.windows.length) return "час сброса недели Claude ещё не назвал — окон нет";
    const now = Date.now();
    for (const [i, w] of p.windows.entries()) if (w.to - w.from !== WEEK || (i && w.from !== p.windows[i - 1].to)) throw new Error("окна не недели подряд: " + JSON.stringify(p.windows));
    const cur = p.windows.find((w: any) => w.from <= now && w.to > now);
    if (!cur) throw new Error("идущего окна нет: " + JSON.stringify(p.windows));
    return `окон ${p.windows.length}, сброс ${new Date(cur.to).toISOString().slice(0, 16)}`;
  };
  let account = "";

  await t.step("аккаунт поставлен в план: в ответе плана on, в списке ключей — отметка плана; окна — недели лимита", async () => {
    account = (await t.must("keys.list", {})).keys.find((k: any) => k.protocol === CLAUDE)?.name ?? "";
    if (!account) throw new Error("у флота нет аккаунта Claude");
    // после проверки аккаунт снова вне плана
    t.defer(`аккаунт ${account} вне плана`, (go: any) => go("strategy.set", { account, on: false }));
    await t.must("strategy.set", { account, on: true });
    const p = await planOf(account), k = await keyOf(account);
    if (!p.on || k.strategy !== true) throw new Error("аккаунт не в плане: " + JSON.stringify({ on: p.on, strategy: k.strategy }));
    if ("steps" in p || "bill" in p) throw new Error("в ответе плана шаги или счёт: " + JSON.stringify(Object.keys(p)));
    return weeks(p);
  });

  await t.step("режим канала аккаунту в плане ставит человек: «первым» записан, отметка плана на месте", async () => {
    const before = (await keyOf(account)).channels?.other?.mode ?? "auto";
    t.defer(`режим канала ${account}`, (go: any) => go("keys.set", { name: account, protocol: CLAUDE, channels: { other: { mode: before } } }));
    await t.must("keys.set", { name: account, protocol: CLAUDE, channels: { other: { mode: "first" } } });
    let seen = "";
    await t.wait("режим «первым» в списке ключей", async () => {
      const k = await keyOf(account);
      seen = JSON.stringify(k.channels);
      return k.channels?.other?.mode === "first";
    }, () => seen);
    if ((await keyOf(account)).strategy !== true) throw new Error("отметка плана пропала");
    return `было «${before}», стало «first»`;
  });

  await t.step("аккаунт убран из плана: отметки в списке ключей нет, в ответе плана он остался со своими окнами", async () => {
    await t.must("strategy.set", { account, on: false });
    const k = await keyOf(account), p = await planOf(account);
    if (k.strategy || p.on) throw new Error("аккаунт всё ещё в плане: " + JSON.stringify({ strategy: k.strategy, on: p.on }));
    return `отметка снята; ${weeks(p)}`;
  });
});
