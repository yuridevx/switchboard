// Живая проверка плана подписок: node tools/fleet/live-strategy.ts <флот> <устройство> <машина>
// Счёт подписки приходит текстом через инструмент MCP, как из чата: поля распознаны и записаны, срок оплаты аккаунта — из счёта.
// Свойство потока между частями: аккаунт, поставленный в план, получает отметку в списке ключей — её читают машины; план читается инструментом MCP,
// как его читает сессия из чата; режимы каналов аккаунта ставит человек — план их не трогает; вне плана аккаунт остаётся в ответе плана.
// Цикл аккаунта в плане — «платёж и сразу кенсел»: записанный платёж даёт «оплачено до» в списке ключей и в ответе плана; машина тратит лимит
// аккаунта к концу оплаты, а после него аккаунт не берёт. Окна — недели лимита от часа сброса, который называет Claude.
import { CLAUDE, resourceMail, WINDOWS } from "@sb/protocol";
import { check, Failed } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;

await check(async (t) => {
  /** Вызов инструмента сервера MCP флота: ответ — объект из текста ответа; отказ — исключение с его текстом. */
  const tool = async (name: string, args: unknown): Promise<any> => {
    const r = await t.mcp("tools/call", { name, arguments: args });
    if (r.isError) throw new Failed(`${name}: ${JSON.stringify(r).slice(0, 300)}`);
    return JSON.parse(r.content[0]!.text);
  };
  const keyOf = async (name: string) => (await t.must("keys.list", {})).keys.find((k: any) => k.name === name);
  /** План на отрезке: две недели назад, восемь вперёд. */
  const planOf = async (name: string) => (await tool("strategy_get", { from: Date.now() - 2 * WEEK, to: Date.now() + 8 * WEEK })).accounts.find((a: any) => a.account === name);
  /** Недели лимита аккаунта Claude — полоса недели его плана. */
  const week = (p: any): any[] => p.lanes.find((l: any) => l.name === WINDOWS.other.week)?.windows ?? [];
  /** Окна плана — недели подряд; есть окна — одно из них идёт сейчас. Часа сброса у аккаунта коробки может не быть: тогда окон нет. */
  const weeks = (p: any): string => {
    if (!week(p).length) return "час сброса недели Claude ещё не назвал — окон нет";
    const now = Date.now();
    for (const [i, w] of week(p).entries()) if (w.to - w.from !== WEEK || (i && w.from !== week(p)[i - 1].to)) throw new Failed("окна не недели подряд: " + JSON.stringify(week(p)));
    const cur = week(p).find((w: any) => w.from <= now && w.to > now);
    if (!cur) throw new Failed("идущего окна нет: " + JSON.stringify(week(p)));
    return `окон ${week(p).length}, сброс ${new Date(cur.to).toISOString().slice(0, 16)}`;
  };
  let account = "";
  const machine = "@" + t.machine;
  /** Срок траты недели аккаунта, как его называет служба ключей. */
  const dueOf = async (name: string): Promise<number | undefined> => (await t.must("account.list", {})).accounts.find((a: any) => a.name === name)?.limits.find((l: any) => l.name === "seven_day")?.due;

  await t.step("аккаунт поставлен в план: в ответе плана on, в списке ключей — отметка плана; окна — недели лимита", async () => {
    account = (await t.must("keys.list", {})).keys.find((k: any) => k.protocol === CLAUDE)?.name ?? "";
    if (!account) throw new Failed("у флота нет аккаунта Claude");
    // после проверки аккаунт снова вне плана
    t.defer(`аккаунт ${account} вне плана`, (go: any) => go("strategy.set", { account, on: false }));
    await t.must("strategy.set", { account, on: true });
    const p = await planOf(account), k = await keyOf(account);
    if (!p.on || k.strategy !== true) throw new Failed("аккаунт не в плане: " + JSON.stringify({ on: p.on, strategy: k.strategy }));
    if ("steps" in p || "bill" in p) throw new Failed("в ответе плана шаги или счёт: " + JSON.stringify(Object.keys(p)));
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
    if ((await keyOf(account)).strategy !== true) throw new Failed("отметка плана пропала");
    return `было «${before}», стало «first»`;
  });

  await t.step("счёт из чата: инструмент MCP распознаёт текст счёта целиком; «оплачено до» — конец дня, которым кончается период, в списке ключей и в плане; счёт виден в плане", async () => {
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const start = new Date(Date.now() - 10 * DAY), end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, Math.min(start.getUTCDate(), 28)));
    const long = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`, brief = (d: Date) => `${MONTHS[d.getUTCMonth()]!.slice(0, 3)} ${d.getUTCDate()}`;
    const invoice = `LIVE${t.tag.toUpperCase()}-0001`;
    const text = [`Invoice number ${invoice}`, `Date of issue ${long(start)}`, "Anthropic, PBC", "support@anthropic.com", "Bill to", resourceMail(account), "Max plan - 20x", `${brief(start)} - ${brief(end)}, ${end.getUTCFullYear()}`, "Amount due $200.00 USD"].join("\n");
    const r = await tool("strategy_bill", { text });
    const day = (d: Date) => d.toISOString().slice(0, 10), want = Date.parse(`${day(end)}T00:00:00Z`) + DAY;
    const { by, ...fields } = r.bill;
    const got = JSON.stringify(fields), must = JSON.stringify({ account, invoice, tier: "10x", start: day(start), end: day(end), amount: 200, currency: "USD", issued: day(start) });
    if (!by) throw new Failed("в записи подписки не названо, кто записал: " + JSON.stringify(r.bill));
    if (got !== must) throw new Failed(`поля счёта: ${got}, ждали ${must}`);
    const k = await keyOf(account), p = await planOf(account);
    if (r.paid !== want || k.paid !== want || p.paid !== want) throw new Failed("срок по счёту: " + JSON.stringify({ reply: r.paid, key: k.paid, plan: p.paid, want }));
    if (p.bill?.invoice !== invoice) throw new Failed("счёта в плане нет: " + JSON.stringify(p.bill));
    return `счёт ${invoice}: ${day(start)} — ${day(end)}; оплачено до ${new Date(want).toISOString().slice(0, 16)}`;
  });

  await t.step("платёж записан: «оплачено до» — в списке ключей и в ответе плана; час платежа — после конца оплаты, в днях между ними окон нет", async () => {
    // платёж был 29 дней назад: оплачено ещё день-два
    const since = Date.now() - 29 * DAY;
    await t.must("strategy.set", { account, on: true, since });
    const k = await keyOf(account), p = await planOf(account);
    if (!k.paid || k.paid !== p.paid) throw new Failed("срок оплаты расходится: " + JSON.stringify({ key: k.paid, plan: p.paid }));
    if (k.paid <= Date.now() || k.paid - since < 28 * DAY || k.paid - since > 31 * DAY) throw new Failed("оплачено не на месяц от платежа: " + new Date(k.paid).toISOString());
    if (!week(p).length) return `оплачено до ${new Date(p.paid).toISOString().slice(0, 16)}; час сброса недели Claude ещё не назвал — часа платежа нет`;
    if (!(p.pay >= p.paid)) throw new Failed("час платежа раньше конца оплаты: " + JSON.stringify({ paid: p.paid, pay: p.pay }));
    if (week(p).some((w: any) => w.from < p.pay && w.to > p.paid)) throw new Failed("окно в днях без подписки: " + JSON.stringify(week(p)));
    return `оплачено до ${new Date(p.paid).toISOString().slice(0, 16)}, платёж ${new Date(p.pay).toISOString().slice(0, 16)}`;
  });

  await t.step("машина тратит лимит аккаунта к концу оплаты: срок его недели — «оплачено до», если сброс не раньше", async () => {
    const paid = (await keyOf(account)).paid;
    let seen = "";
    await t.wait("срок недели у машины — не позже конца оплаты", async () => {
      const due = await dueOf(account);
      seen = `срок ${due ? new Date(due).toISOString() : "—"}, оплачено до ${new Date(paid).toISOString()}`;
      return !!due && due <= paid;
    }, () => seen);
    const due = (await dueOf(account))!;
    return due === paid ? "срок — конец оплаты" : `сброс недели раньше конца оплаты: срок ${new Date(due).toISOString().slice(0, 16)}`;
  });

  await t.step("оплата кончилась: новая сессия этот аккаунт не берёт — в строке выбора его нет среди кандидатов", async () => {
    const others = (await t.must("keys.list", {})).keys.filter((k: any) => k.protocol === CLAUDE && k.name !== account).map((k: any) => k.name);
    if (!others.length) throw new Failed("у флота один аккаунт Claude: сессии некуда идти");
    // платёж был сорок дней назад: оплата кончилась
    await t.must("strategy.set", { account, on: true, since: Date.now() - 40 * DAY });
    const paid = (await keyOf(account)).paid;
    if (!(paid < Date.now())) throw new Failed("оплата не в прошлом: " + new Date(paid).toISOString());
    const models = (await t.must("keys.models", { name: CLAUDE })).models;
    const model = process.env.SB2_CLAUDE_MODEL ?? models.find((m: any) => /haiku/i.test(m.id))?.id;
    if (!model) throw new Failed("в каталоге нет Haiku: назовите модель в SB2_CLAUDE_MODEL");
    const s = await t.session({ name: "paid", key: CLAUDE, model, prompt: turn(say("ok")) });
    let seen = "строки нет";
    const row = await t.wait(`строка ${s.callsign}: аккаунт`, async () => {
      const r = await s.row();
      seen = r ? `${r.state}, аккаунт ${r.account ?? "—"}` : "строки нет";
      return r?.state === "idle" && r.account && r;
    }, () => seen);
    if (row.account === account) throw new Failed(`сессия пошла на ${account}, чья оплата кончилась`);
    // строку выбора машина пишет отдельно от строки сессии: ждём её
    const route = await t.wait(`строка выбора у ${s.callsign}`, async () => (await t.must("machine.journal", { to: machine, session: s.callsign, limit: 200 })).lines.find((l: any) => l.msg === "route" && Array.isArray(l.candidates)), () => "строки выбора нет");
    if (route.candidates.some((c: any) => c.account === account)) throw new Failed("аккаунт без оплаты среди кандидатов: " + JSON.stringify(route.candidates.map((c: any) => c.account)));
    return `сессия на ${row.account}; кандидатов ${route.candidates.length}, ${account} среди них нет`;
  });

  await t.step("аккаунт убран из плана: отметки и срока оплаты в списке ключей нет, в ответе плана он остался со своими окнами", async () => {
    await t.must("strategy.set", { account, on: false });
    const k = await keyOf(account), p = await planOf(account);
    if (k.strategy || k.paid || p.on || p.paid) throw new Failed("аккаунт всё ещё в плане: " + JSON.stringify({ strategy: k.strategy, paid: k.paid, on: p.on }));
    return `отметка снята; ${weeks(p)}`;
  });
});
