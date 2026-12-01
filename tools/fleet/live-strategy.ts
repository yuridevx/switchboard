// Живая проверка плана подписок: node tools/fleet/live-strategy.ts <флот> <устройство>
// Счёт уходит службе инструментом MCP — так его загружает человек из чата. Свойство потока между частями: счёт меняет даты плана аккаунта,
// аккаунт в плане получает от стратегии срок идущего окна в списке ключей, режимы его каналов ставит человек; вне плана аккаунт остаётся в графике.
// Ход как в жизни: период 10x кончился вчера — аккаунт на 5x и ждёт апгрейда; человек «нажал апгрейд» и загрузил свежий счёт — план перешёл на 10x.
// Счета проверки остаются в записях стратегии: удаления счетов у службы нет — проверка идёт только на флоте в коробке.
import { CLAUDE } from "@sb/protocol";
import { check } from "./harness.mjs";

const DAY = 24 * 3_600_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
/** Тот же день через n месяцев (не позже 28-го — такое число есть в любом месяце). */
const months = (t: number, n: number) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), 28)); };
/** Текст счёта 10x, каким его отдаёт разборщик PDF: на месте тире — нулевой знак. */
function invoice(o: { number: string; account: string; from: number; to: number }): string {
  const a = new Date(o.from), b = new Date(o.to);
  const issued = `${FULL[a.getUTCMonth()]} ${a.getUTCDate()}, ${a.getUTCFullYear()}`;
  return [
    `${o.number} · $200.00 USD due ${issued} Page 1 of 1`, "Invoice", `Invoice number ${o.number.replace("-", "\u0000")}`, `Date of issue ${issued}`, `Date due ${issued}`,
    "Anthropic, PBC", "support@anthropic.com", "Bill to", o.account, `$200.00 USD due ${issued}`, "Description Qty Unit price Amount", "Claude Ultra",
    `${MONTHS[a.getUTCMonth()]} ${a.getUTCDate()}, ${a.getUTCFullYear()}\u0000${MONTHS[b.getUTCMonth()]} ${b.getUTCDate()}, ${b.getUTCFullYear()}`, "1 $200.00 $200.00", "Subtotal $200.00", "Total $200.00", "Amount due $200.00 USD",
  ].join("\n");
}

await check(async (t) => {
  /** Вызов инструмента сервера MCP флота: ответ — объект из текста ответа; отказ — исключение с его текстом. */
  const tool = async (name: string, args: unknown): Promise<any> => {
    const res = await t.fetch(t.base + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + t.key }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    const j = (await res.json()) as { result?: { content: { text: string }[]; isError?: boolean } };
    if (!j.result || j.result.isError) throw new Error(`${name}: ${JSON.stringify(j).slice(0, 300)}`);
    return JSON.parse(j.result.content[0]!.text);
  };
  const keyOf = async (name: string) => (await t.must("keys.list", {})).keys.find((k: any) => k.name === name);
  const planOf = async (name: string) => (await tool("strategy_get", {})).accounts.find((a: any) => a.account === name);
  /** В списке ключей у аккаунта — срок идущего окна плана: его конец. Режимы каналов стратегия не трогает. */
  const led = async (name: string, p: any): Promise<string> => {
    const now = Date.now(), cur = p.windows.find((w: any) => w.from <= now && w.to > now);
    if (!p.on || !cur) throw new Error("плана нет: " + JSON.stringify(p).slice(0, 300));
    const k = await keyOf(name);
    if (k.strategy?.to !== cur.to) throw new Error(`срок в списке ключей ${JSON.stringify(k.strategy)}, идущее окно плана ${JSON.stringify(cur)}`);
    return `${cur.tier}, срок ${new Date(cur.to).toISOString().slice(0, 16)}`;
  };
  const number = (n: number) => `LIVE${t.tag.toUpperCase().replace(/[^A-Z0-9]/g, "")}-000${n}`;
  // дни с полуночи UTC: период счёта — дни. Прошлый период 10x кончился вчера; свежий начинается сегодня
  const today = Math.floor(Date.now() / DAY) * DAY, ended = today - DAY, paid = months(today, 1);
  let account = "";

  await t.step("счёт, загруженный инструментом MCP, распознан: поля счёта в ответе; его период кончился — у аккаунта «нужен свежий счёт»", async () => {
    account = (await t.must("keys.list", {})).keys.find((k: any) => k.protocol === CLAUDE)?.name ?? "";
    if (!account) throw new Error("у флота нет аккаунта Claude");
    // после проверки аккаунт снова вне плана
    t.defer(`аккаунт ${account} вне плана`, (go: any) => go("strategy.set", { account, on: false }));
    const { bill } = await tool("strategy_bill", { text: invoice({ number: number(1), account, from: months(ended, -1), to: ended }) });
    if (bill.account !== account || bill.tier !== "10x" || bill.start !== iso(months(ended, -1)) || bill.end !== iso(ended) || bill.amount !== 200) throw new Error("поля счёта: " + JSON.stringify(bill));
    const p = await planOf(account);
    if (p.bill !== "stale") throw new Error("счёт аккаунта: " + p.bill);
    return `${bill.invoice}: ${bill.tier}, ${bill.start} — ${bill.end}`;
  });

  let down = 0;
  await t.step("аккаунт в плане на 5x: первый шаг — апгрейд, за ним откат; в списке ключей — срок идущего окна от стратегии", async () => {
    await t.must("strategy.set", { account, on: true });
    const p = await planOf(account);
    if (p.steps[0]?.kind !== "up" || p.steps[1]?.kind !== "down") throw new Error("шаги: " + JSON.stringify(p.steps.slice(0, 3)));
    down = p.steps[1].at;
    return `${await led(account, p)}; апгрейд ${new Date(p.steps[0].at).toISOString().slice(0, 16)}, откат ${iso(down)}`;
  });

  await t.step("режим канала аккаунту в плане ставит человек: «первым» записан, срок плана на месте", async () => {
    const before = (await keyOf(account)).channels?.other?.mode ?? "auto";
    t.defer(`режим канала ${account}`, (go: any) => go("keys.set", { name: account, protocol: CLAUDE, channels: { other: { mode: before } } }));
    await t.must("keys.set", { name: account, protocol: CLAUDE, channels: { other: { mode: "first" } } });
    let seen = "";
    await t.wait("режим «первым» в списке ключей", async () => {
      const k = await keyOf(account);
      seen = JSON.stringify(k.channels);
      return k.channels?.other?.mode === "first";
    }, () => seen);
    return `было «${before}», стало «first»; ${await led(account, await planOf(account))}`;
  });

  await t.step("счёт апгрейда меняет даты плана: аккаунт на 10x, откат — в конце дня оплаты из счёта, срок в списке ключей — новый", async () => {
    await tool("strategy_bill", { text: invoice({ number: number(2), account, from: today, to: paid }) });
    const p = await planOf(account);
    // в счёте назван день, часа нет: откат — конец дня оплаты
    if (p.bill !== "ok" || p.steps[0]?.kind !== "down" || p.steps[0].at !== paid + DAY) throw new Error(`счёт ${p.bill}, первый шаг ${JSON.stringify(p.steps[0])}, день оплаты — ${iso(paid)}`);
    return `${await led(account, p)}; первый шаг был — апгрейд, стал — откат ${iso(paid)} (до счёта откат стоял на ${iso(down)})`;
  });

  await t.step("аккаунт убран из плана: срока стратегии в списке ключей нет, в графике окна и шаги остались", async () => {
    await t.must("strategy.set", { account, on: false });
    const k = await keyOf(account), p = await planOf(account);
    if (k.strategy || p.on) throw new Error("аккаунт всё ещё под стратегией: " + JSON.stringify({ strategy: k.strategy, on: p.on }));
    if (!p.windows.length || !p.steps.length) throw new Error(`вне плана график пуст: окон ${p.windows.length}, шагов ${p.steps.length}`);
    return `срок снят; в графике окон ${p.windows.length}, шагов ${p.steps.length}`;
  });
});
