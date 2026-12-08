// Живая проверка плана подписок: node tools/fleet/live-strategy.ts <флот> <устройство> <машина>
// Счёт подписки приходит текстом через инструмент MCP, как из чата: поля распознаны и записаны, срок оплаты аккаунта — из счёта.
// Свойство потока между частями: план читается инструментом MCP, как его читает сессия из чата; срок оплаты аккаунта Claude пишет план, хранит
// служба ключей, читают машины; режимы каналов аккаунта ставит человек — срока они не трогают.
// Цикл аккаунта Claude — «платёж и сразу кенсел»: записанный час платежа даёт «оплачено до» в списке ключей и в ответе плана; машина тратит лимит
// аккаунта к концу оплаты, а после него аккаунт не берёт. Окна — недели лимита от часа сброса, который называет Claude; шаги цикла — «купить 5x»
// в конец 10x и «повысить до 10x» за 36 часов до сброса недели после той, где 10x кончился; окна между шагами — счётчика 5x.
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
  /** Окна плана — подряд, не длиннее недели (края фаз цикла оплаты режут неделю); есть окна — одно из них идёт сейчас. Часа сброса у аккаунта коробки может не быть: тогда окон нет. */
  const weeks = (p: any): string => {
    if (!week(p).length) return "час сброса недели Claude ещё не назвал — окон нет";
    const now = Date.now();
    for (const [i, w] of week(p).entries()) if (w.to <= w.from || w.to - w.from > WEEK || (i && w.from !== week(p)[i - 1].to)) throw new Failed("окна не недели подряд: " + JSON.stringify(week(p)));
    const cur = week(p).find((w: any) => w.from <= now && w.to > now);
    if (!cur) throw new Failed("идущего окна нет: " + JSON.stringify(week(p)));
    return `окон ${week(p).length}, сброс ${new Date(cur.to).toISOString().slice(0, 16)}`;
  };
  let account = "";
  const machine = "@" + t.machine;
  /** Срок траты недели аккаунта, как его называет служба ключей. */
  const dueOf = async (name: string): Promise<number | undefined> => (await t.must("account.list", {})).accounts.find((a: any) => a.name === name)?.limits.find((l: any) => l.name === "seven_day")?.due;

  await t.step("аккаунт Claude в ответе плана: окна — недели лимита; признака «в плане» в ответе нет", async () => {
    account = (await t.must("keys.list", {})).keys.find((k: any) => k.protocol === CLAUDE)?.name ?? "";
    if (!account) throw new Failed("у флота нет аккаунта Claude");
    // срока «снять» у плана нет: после проверки аккаунт оплачен на месяц от этого часа — его снова берут
    t.defer(`аккаунт ${account} оплачен на месяц вперёд`, (go: any) => go("strategy.set", { account, since: Date.now(), tier: "10x" }));
    const p = await planOf(account);
    if (!p) throw new Failed(`аккаунта ${account} в ответе плана нет`);
    if ("on" in p || "pay" in p) throw new Failed("в ответе плана признак «в плане» или час платежа: " + JSON.stringify(Object.keys(p)));
    return weeks(p);
  });

  await t.step("счёт из чата: инструмент MCP распознаёт текст счёта целиком; счёт с идущим периодом сам ставит «оплачено до» — конец дня, которым кончается период, — если срока нет или он раньше; счёт виден в плане", async () => {
    const was: number | undefined = (await keyOf(account)).paid;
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
    // срок позже конца периода (и час платежа в его последний день) счёт не двигает
    const moved = was === undefined || was <= want - DAY, must2 = moved ? want : was;
    if (r.paid !== must2 || k.paid !== must2 || p.paid !== must2) throw new Failed("срок по счёту: " + JSON.stringify({ was, reply: r.paid, key: k.paid, plan: p.paid, want }));
    if (p.bill?.invoice !== invoice) throw new Failed("счёта в плане нет: " + JSON.stringify(p.bill));
    return `счёт ${invoice}: ${day(start)} — ${day(end)}; оплачено до ${new Date(must2!).toISOString().slice(0, 16)}`;
  });

  await t.step("платёж записан: «оплачено до» — в списке ключей и в ответе плана; шаги цикла по порядку — «5x» в конец оплаты и «10x» после него, окна между ними — с тарифом 5x", async () => {
    // платёж был 29 дней назад: оплачено ещё день-два
    const since = Date.now() - 29 * DAY;
    await t.must("strategy.set", { account, since, tier: "10x" });
    const k = await keyOf(account), p = await planOf(account);
    if (!k.paid || k.paid !== p.paid) throw new Failed("срок оплаты расходится: " + JSON.stringify({ key: k.paid, plan: p.paid }));
    if (k.paid <= Date.now() || k.paid - since < 28 * DAY || k.paid - since > 31 * DAY) throw new Failed("оплачено не на месяц от платежа: " + new Date(k.paid).toISOString());
    if (!week(p).length) return `оплачено до ${new Date(p.paid).toISOString().slice(0, 16)}; час сброса недели Claude ещё не назвал — шагов нет`;
    const [five, ten] = p.steps ?? [];
    if (p.steps?.length !== 2 || five.tier !== "5x" || five.at !== p.paid || ten.tier !== "10x" || !(ten.at > five.at)) throw new Failed("шаги цикла: " + JSON.stringify({ paid: p.paid, steps: p.steps }));
    const between = week(p).filter((w: any) => w.to > five.at && w.from < ten.at);
    if (!between.length || between.some((w: any) => w.tier !== "5x") || between[0].from !== five.at || between.at(-1).to !== ten.at) throw new Failed("окна между шагами не окна 5x встык: " + JSON.stringify(between));
    if (week(p).some((w: any) => w.tier && (w.to <= five.at || w.from >= ten.at))) throw new Failed("окно 5x вне фазы 5x: " + JSON.stringify(week(p)));
    return `оплачено до ${new Date(p.paid).toISOString().slice(0, 16)}, 10x — ${new Date(ten.at).toISOString().slice(0, 16)}, окон 5x ${between.length}`;
  });

  await t.step("режим канала аккаунту ставит человек: «первым» записан, срок оплаты на месте", async () => {
    const k0 = await keyOf(account), before = k0.channels?.other?.mode ?? "auto";
    t.defer(`режим канала ${account}`, (go: any) => go("keys.set", { name: account, protocol: CLAUDE, channels: { other: { mode: before } } }));
    await t.must("keys.set", { name: account, protocol: CLAUDE, channels: { other: { mode: "first" } } });
    let seen = "";
    await t.wait("режим «первым» в списке ключей", async () => {
      const k = await keyOf(account);
      seen = JSON.stringify(k.channels);
      return k.channels?.other?.mode === "first";
    }, () => seen);
    if ((await keyOf(account)).paid !== k0.paid) throw new Failed("срок оплаты сменился от правки режима канала");
    return `было «${before}», стало «first»`;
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
    await t.must("strategy.set", { account, since: Date.now() - 40 * DAY, tier: "10x" });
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
});
