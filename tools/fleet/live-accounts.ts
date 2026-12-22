// Живая проверка аккаунтов и моделей: node tools/fleet/live-accounts.ts [флот] [устройство] [машина]
// Нужен хотя бы один аккаунт Claude — ключ флота с протоколом claude. Модель сессий — SB2_CLAUDE_MODEL или самая дешёвая из каталога (Haiku).
// Шаги: каталог Claude; ход без входа и час кэша; строки журнала вызова — на машине и в ClickHouse; негодный токен — аккаунт выбыл, сессии идут на годные;
// «/model слова» сообщением; модель провайдера из каталога. Свой негодный аккаунт проверка заводит, обвязка убирает.
// Части (SB2_PART): token — негодный аккаунт, режимы каналов и «все сюда» (меняет общее для флота: идёт одна); rest — остальное;
// provider — ключ провайдера: в список выпуска не входит — выпуск не зависит от чужого ключа и его предела трат. Запуск руками:
// SB2_PART=provider [SB2_PROVIDER_KEY=имя] node tools/fleet/live-accounts.ts [флот] [устройство] [машина]
// Часть token — фича сьюта движка Ф16 «отказ провайдера»: вид аккаунтов — ключ пробных сессий, когда он вид аккаунта (SB2_KEY=gemini — аккаунты
// Antigravity, сессии ведёт agy; иначе — аккаунты Claude), инструмент команды — харнеса (SB2_HARNESS).
// Прокси аккаунта — шаг части token во флоте в коробке: адрес двойника SOCKS5 и файл его строк — SB2_SOCKS и SB2_SOCKS_LOG.
import fs from "node:fs";
import { channelOf, CLAUDE, GEMINI, isAccount, modelFamily, modelFits } from "@sb/protocol";
import { answerOf, check, Failed, TOOLS } from "./harness.mjs";
import { said, say, turn } from "./turn.mjs";

const PROMPT = "Ответь одним словом: ok";
/** Вид аккаунтов проверки. */
const KIND = isAccount(process.env.SB2_KEY) ? process.env.SB2_KEY : CLAUDE;
const WHO = KIND === GEMINI ? "Antigravity" : "Claude";
/** Значение ключа аккаунта с токеном token: у Claude — сам токен, у Antigravity — вход agy, refresh-токен которого двойник отдаёт токеном доступа. */
const value = (token: string) => (KIND === GEMINI ? JSON.stringify({ refresh_token: token, client_id: "box", client_secret: "box" }) : `sk-ant-oat01-${token}`);
/** Слова отказа аккаунту, которых в разговоре сессии быть не должно: лимит Claude и квота Antigravity. */
const REFUSAL_WORDS = /rate.limit|exceed your account|RESOURCE_EXHAUSTED|has been exhausted|invalid authentication/i;

await check(async (t: any) => {
  const stepRest = t.only("rest");
  const stepToken = t.only("token");
  const stepProvider = t.only("provider");
  /** Свой негодный аккаунт проверки: токен не настоящий. */
  const BOGUS = `${KIND}/bogus-${t.tag}@example.com`;
  const machine = "@" + t.machine;
  /** Строки журнала машины о своей сессии. */
  const journal = async (msg: string, session: string): Promise<Array<Record<string, any>>> => (await t.must("machine.journal", { to: machine, session, limit: 200 })).lines.filter((l: any) => l.msg === msg);
  /** Правка ключей флота дошла до посредника машины: после неё он перечитал лестницу — строка ladder.read новее прежней. Без этого барьера
   *  следующий вызов сессии успевает уйти по прежней лестнице. */
  const reread = async <T,>(act: () => Promise<T>): Promise<T> => {
    const last = async (since = 0): Promise<number> => Math.max(0, ...(await t.must("machine.journal", { to: machine, since, limit: 200 })).lines.filter((l: any) => l.msg === "ladder.read").map((l: any) => l.t as number));
    const was = await last();
    const r = await act();
    await t.wait("посредник машины перечитал лестницу", async () => (await last(was + 1)) > was, () => `строки ladder.read новее ${was} нет`);
    return r;
  };
  /** Строки журнала машины о своей сессии, среди которых уже есть нужная: строку машина пишет отдельно от итога хода. */
  const logged = (msg: string, s: any, what: string, fits: (l: Record<string, any>) => unknown): Promise<Array<Record<string, any>>> => {
    let seen = 0;
    return t.wait(`строка ${msg} у ${s.callsign}: ${what}`, async () => {
      const lines = await journal(msg, s.callsign);
      seen = lines.length;
      return lines.some(fits) && lines;
    }, () => `строк ${msg}: ${seen}`);
  };
  /** Своя сессия на Claude с первой задачей: обвязка ждёт итог её первого хода. */
  const open = (name: string, doc: { key: string; model: string }, prompt = PROMPT) => t.session({ name, ...doc, prompt });
  /** Строка сессии, догнавшая ход: в ней ответ, аккаунт и то, что назовёт want. Упавшая сессия — отказ сразу. */
  const settled = (s: any, what: string, want: (r: any) => unknown) => {
    let seen = "строки нет";
    return t.wait(`строка ${s.callsign}: ${what}`, async () => {
      const r = await s.row();
      seen = r ? `${r.state}, аккаунт ${r.account ?? "—"}, ответ «${String(r.result ?? "").slice(0, 40)}»` : "строки нет";
      return r?.state === "idle" && r.result && want(r) && r;
    }, () => seen);
  };

  let models: Array<{ id: string; family?: string; window?: number }> = [];
  let cheap = "";
  let real: string[] = [];
  await t.step(`каталог ${WHO} по токену аккаунта: модели с окном`, async () => {
    real = (await t.must("keys.list", {})).keys.filter((k: any) => k.protocol === KIND).map((k: any) => k.name);
    if (!real.length) throw new Failed(`у флота нет аккаунта ${WHO}: keys.set { name: ${KIND}/почта, protocol: ${KIND}, value: … }`);
    models = (await t.must("keys.models", { name: KIND })).models;
    // у Antigravity модель сессий — модель пробных сессий харнеса (SB2_MODEL)
    cheap = KIND === GEMINI ? (process.env.SB2_MODEL ?? models[0]?.id ?? "") : (process.env.SB2_CLAUDE_MODEL ?? models.find((m) => /haiku/i.test(m.id))?.id ?? "");
    if (!cheap) throw new Failed("в каталоге нет Haiku: назовите модель в SB2_CLAUDE_MODEL");
    if (models.some((m) => !m.window)) throw new Failed("модель без окна: " + JSON.stringify(models.find((m) => !m.window)));
    return `моделей ${models.length}, аккаунтов ${real.length}; сессии сценария — ${cheap}`;
  });

  let first: any;
  await stepRest("ход без входа: сессия ответила на аккаунте, который выбрала машина; кэш разговора часовой", async () => {
    // слова хода свои у каждого прогона: ответ, целиком взятый из кэша соседнего прогона, в кэш ничего не пишет и срока не называет
    first = await open("acc", { key: CLAUDE, model: cheap }, `${PROMPT} Прогон ${t.tag}.`);
    const row = await settled(first, "аккаунт и срок кэша", (r) => r.account && r.cache);
    if (!real.includes(row.account)) throw new Failed("аккаунт в строке: " + row.account);
    if (row.answers) throw new Failed(`ответила ${row.answers}, а в документе ${row.spec.model}`);
    const left = Math.round((row.cache.until - Date.now()) / 60_000);
    if (left < 50 || left > 61) throw new Failed(`час кэша: осталось ${left} мин — ждали около 60`);
    // окна из заголовков ответа посредник сообщает службе ключей: список аккаунтов — её запрос
    let got = "аккаунта в списке нет";
    const list = await t.wait("окна аккаунта из заголовков ответа — у службы ключей", async () => {
      const a = (await t.must("account.list", {})).accounts.find((x: any) => x.name === row.account);
      got = JSON.stringify(a ?? null).slice(0, 240);
      return a?.ok && a.limits.some((l: any) => l.name === "seven_day" && l.at) && a;
    }, () => got);
    return `${row.account}: кэш тёплый ещё ${left} мин; неделя ${Math.round(list.limits.find((l: any) => l.name === "seven_day").used * 100)} %`;
  });

  await stepRest("каждый вызов и решение — строка журнала машины; те же строки читаются из ClickHouse", async () => {
    const calls = await logged("call", first, "статус 200, аккаунт и номер запроса", (l) => l.status === 200 && l.account && l.req);
    const ok = calls.filter((l) => l.status === 200 && l.account && l.req);
    await logged("route", first, "решение с кандидатами", (l) => Array.isArray(l.candidates));
    // истории флота у флота нет (коробка без контейнера ClickHouse) — шаг кончается журналом машины
    if (t.lacks("clickhouse")) return `call на машине ${calls.length}`;
    let seen = 0;
    const stored = await t.wait("строки call сессии в ClickHouse", async () => {
      const r = await t.must("log.query", { msg: "call", session: first.callsign, limit: 50 });
      seen = r.lines.length;
      return r.lines.length >= ok.length && r.lines;
    }, () => `строк ${seen} из ${ok.length}`);
    return `call на машине ${calls.length}, в ClickHouse ${stored.length}`;
  });

  // Отказ по заказу умеет только двойник (флот в коробке): заказ — сам токен аккаунта. Настоящему аккаунту токен не меняем:
  // шаг идёт, только когда адрес аккаунта — этот компьютер.
  const tame = (name: string, keys: Array<{ name: string; base?: string }>) => /^http:\/\/127\.0\.0\.1[:/]/.test(keys.find((k) => k.name === name)?.base ?? "");
  // вход Antigravity служба ключей меняет при записи — у сервера входа по адресу ключа: негодный аккаунт Antigravity заводится только у двойника
  const keysNow: Array<{ name: string; protocol: string; base?: string }> = (await t.must("keys.list", {})).keys;
  const twin = KIND === GEMINI ? keysNow.find((k) => k.protocol === GEMINI && tame(k.name, [k]))?.base : undefined;
  // Прокси аккаунта: настоящему аккаунту прокси не меняем — шаг идёт только у двойников коробки, через её двойник SOCKS5.
  // Прокси остаётся у аккаунтов до уборки: следующие шаги части идут через него же.
  const SOCKS = process.env.SB2_SOCKS, SOCKS_LOG = process.env.SB2_SOCKS_LOG;
  if (KIND === CLAUDE && SOCKS && SOCKS_LOG && real.every((n) => tame(n, keysNow))) await stepToken("прокси аккаунта: вызов сессии идёт через SOCKS5-прокси её аккаунта — соединение видит прокси, ход дошёл", async () => {
    const hops = () => (fs.existsSync(SOCKS_LOG) ? fs.readFileSync(SOCKS_LOG, "utf8").split("\n").filter(Boolean).length : 0);
    const was = hops();
    for (const name of real) {
      await reread(() => t.must("keys.set", { name, protocol: CLAUDE, proxy: SOCKS }));
      t.defer(`прокси аккаунта ${name}`, (go: any) => go("keys.set", { name, protocol: CLAUDE, proxy: null }));
    }
    const shown = (await t.must("keys.list", {})).keys.filter((k: any) => real.includes(k.name)).map((k: any) => k.proxy);
    if (shown.some((p: any) => p !== new URL(SOCKS).host)) throw new Failed("в списке ключей прокси аккаунтов: " + JSON.stringify(shown));
    const s = await open("socks", { key: CLAUDE, model: cheap });
    const row = await settled(s, "аккаунт", (r) => r.account);
    if (!real.includes(row.account)) throw new Failed("сессия на " + row.account);
    await logged("call", s, "статус 200 на аккаунте с прокси", (l) => l.status === 200 && l.account === row.account);
    const got = hops() - was;
    if (!got) throw new Failed("ход дошёл, а прокси соединений не видел: вызов ушёл мимо него");
    return `${row.account}: ход дошёл, соединений через прокси ${got}`;
  });

  // чьё: дизайн «Токен и каталоги — через прокси аккаунта» — запросов с токеном аккаунта мимо его прокси 0: обмен токена и каталог
  // служба ключей ведёт через прокси аккаунта — просьбой машине. Шаг идёт только у двойников коробки: настоящему аккаунту прокси не меняем
  if (KIND === GEMINI && twin && SOCKS && SOCKS_LOG && real.every((n) => tame(n, keysNow))) await stepToken("служба ключей через прокси аккаунта: обмен токена и каталог Antigravity идут через SOCKS5-прокси аккаунта, исполняет машина — в журнале прокси два запроса службы", async () => {
    /** запросы службы ключей в журнале двойника прокси: обмен входа и каталог; запросы машины — другие (вызовы модели, квота) */
    const asks = () => (fs.existsSync(SOCKS_LOG) ? fs.readFileSync(SOCKS_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).ask as string | undefined) : []).filter((a) => a === "POST /token" || a === "POST /v1internal:fetchAvailableModels");
    for (const name of real) {
      await reread(() => t.must("keys.set", { name, protocol: GEMINI, proxy: SOCKS }));
      t.defer(`прокси аккаунта ${name}`, (go: any) => go("keys.set", { name, protocol: GEMINI, proxy: null }));
    }
    const was = asks().length;
    // запись нового аккаунта с прокси меняет его вход сразу — у сервера входа, через прокси из той же записи
    const VIA = `gemini/${t.tag}-via@agy.test`;
    await reread(() => t.must("keys.set", { name: VIA, protocol: GEMINI, base: twin, proxy: SOCKS, value: value(`${t.tag}-via-proxy-0000000000`) }));
    const models = (await t.must("keys.models", { name: GEMINI })).models as Array<{ id: string }>;
    // аккаунт шага уходит сразу: следующие шаги части считают сессии только на своих аккаунтах
    await reread(() => t.must("keys.remove", { name: VIA }));
    if (!models.length) throw new Failed("каталог Antigravity через прокси пуст");
    const got = asks().slice(was);
    if (got.length !== 2 || got[0] !== "POST /token" || got[1] !== "POST /v1internal:fetchAvailableModels") throw new Failed("запросы службы ключей в журнале прокси: " + JSON.stringify(got));
    return `обмен принят, каталог — моделей ${models.length}; запросов службы через прокси ${got.length}: ${got.join(", ")}`;
  });

  if (KIND === CLAUDE || twin) await stepToken("токен аккаунта не годен: вызов ушёл на следующий аккаунт, ход не оборван; аккаунт выбыл с причиной; происшествие", async () => {
    // посредник машины прочитал лестницу с новым аккаунтом — значит, его канал с Host открыт: слово «обновить лимиты», пришедшее Host до
    // открытия канала, посреднику не уходит (шаг первым идёт на только что поднятом флоте), и пробовать аккаунт было бы некому
    await reread(async () => {
      await t.must("keys.set", { name: BOGUS, protocol: KIND, ...(twin ? { base: twin } : {}), value: value(`${t.tag}-not-a-token`) });
      t.defer(`аккаунт ${BOGUS}`, (go: any) => go("keys.remove", { name: BOGUS }));
    });
    // «обновить лимиты»: посредник машины пробует аккаунты, которых флот не слышал, — негодный выбывает с причиной
    await t.must("account.list", { fresh: true });
    let seen = "аккаунта в списке нет";
    const out = await t.wait("машина пробовала новый аккаунт и вывела его", async () => {
      const a = (await t.must("account.list", {})).accounts.find((x: any) => x.name === BOGUS);
      seen = a ? `ok ${a.ok}, причина ${a.why ?? "—"}` : "аккаунта в списке нет";
      return a?.ok === false && a;
    }, () => seen);
    if (!out.why) throw new Failed("аккаунт выбыл без причины");
    // своя метка в имени аккаунта: строка о нём — только своя. Пробуют аккаунт посредники обеих машин: строка уровня error — у той, что успела
    // первой; вторая видит аккаунт уже выбывшим, её строка тише
    let told: any;
    await t.wait(`строка account.token о ${BOGUS} в журнале машины`, async () => {
      for (const m of [t.machine, t.second].filter(Boolean)) told ??= (await t.must("machine.journal", { to: "@" + m, level: "error", limit: 200 })).lines.find((l: any) => l.msg === "account.token" && l.account === BOGUS);
      return told;
    }, () => "строки нет");
    if (told.word !== "bad_token") throw new Failed("строка account.token о негодном аккаунте не та: " + JSON.stringify(told));
    const s = await open("hop", { key: KIND, model: cheap });
    const row = await settled(s, "аккаунт", (r) => r.account);
    if (!real.includes(row.account)) throw new Failed("сессия на " + row.account);
    // вызов, который успел уйти на негодный аккаунт до пробы, кончился отказом 401 — и ход дошёл на годном. Такого вызова может и не быть:
    // ждать нечего — строки вызовов хода машина написала до его итога
    const tried = (await journal("call", s.callsign)).filter((l) => l.account === BOGUS);
    if (tried.some((l) => l.status !== 401)) throw new Failed("вызов на негодном аккаунте: " + JSON.stringify(tried.map((l) => l.status)));
    return `${BOGUS}: ${out.why}; сессия на ${row.account}${tried.length ? `, после 401 на негодном` : ""}`;
  });

  // Режимы каналов и «все сюда» — у аккаунтов Claude. Свойству нужны два годных аккаунта — так устроены двойники коробки. Сессии сценария идут на дешёвой
  // обычной модели: их канал — other.
  /** Строка выбора сессии: её последнее решение с кандидатами. */
  const routeOf = async (s: any): Promise<{ account: string; why?: string; candidates: Array<{ account: string; mode?: string }> }> => {
    const fits = (l: Record<string, any>) => l.account && Array.isArray(l.candidates);
    return (await logged("route", s, "решение с кандидатами", fits)).find(fits) as any;
  };
  /** Причина последнего перехода сессии на аккаунт. */
  const movedTo = async (s: any, account: string) => String((await logged("account.moved", s, `переход на ${account}`, (l) => l.account === account)).find((l) => l.account === account)!.why ?? "");
  const channel = (name: string, set: Record<string, unknown>) => t.must("keys.set", { name, protocol: CLAUDE, channels: { other: set } });
  let firstAt = "", guest: any;
  if (KIND === CLAUDE && real.length > 1 && tame(real[0]!, (await t.must("keys.list", {})).keys)) await stepToken("режим «первым»: тёплая сессия соседнего аккаунта остаётся на своём; новая сессия идёт на «первым»; в строке выбора — режим", async () => {
    guest = await open("mode", { key: CLAUDE, model: cheap });
    const home = (await settled(guest, "аккаунт", (r) => r.account)).account;
    firstAt = real.find((n) => n !== home)!;
    await reread(() => channel(firstAt, { mode: "first" }));
    t.defer(`режим канала ${firstAt}`, (go: any) => go("keys.set", { name: firstAt, protocol: CLAUDE, channels: { other: { mode: "auto" } } }));
    const word = `first-${t.tag}`;
    await guest.turn(turn(say(word)));
    const row = await settled(guest, `ответ «${word}» на своём аккаунте`, (r) => said(r.result, word));
    if (row.account !== home) throw new Failed(`тёплая сессия ушла с открытого ${home} на ${row.account}: «первым» поставили у ${firstAt}`);
    const fresh = await open("mode2", { key: CLAUDE, model: cheap });
    const on = (await settled(fresh, "аккаунт", (r) => r.account)).account;
    if (on !== firstAt) throw new Failed(`новая сессия на ${on}, «первым» стоит у ${firstAt}`);
    const route = await routeOf(fresh);
    if (route.candidates.find((c) => c.account === firstAt)?.mode !== "first") throw new Failed("у кандидата нет режима «первым»: " + JSON.stringify(route.candidates));
    // дальше идёт сессия, что сидит на аккаунте «первым»: его канал выключат
    guest = fresh;
    return `тёплая осталась на ${home}; новая сессия — на ${firstAt}`;
  });

  if (firstAt) await stepToken("канал выключен: следующий вызов сессии идёт другим аккаунтом, причина названа; выключенным каналом вызовов нет; смены режима — в истории флота", async () => {
    const spent = (await journal("call", guest.callsign)).filter((l) => l.account === firstAt).length;
    await reread(() => channel(firstAt, { mode: "off" }));
    const word = `off-${t.tag}`;
    await guest.turn(turn(say(word)));
    const row = await settled(guest, `ответ «${word}» на другом аккаунте`, (r) => said(r.result, word));
    if (row.account === firstAt || !real.includes(row.account)) throw new Failed(`ход кончился на ${row.account}, канал выключен у ${firstAt}`);
    const calls = (await journal("call", guest.callsign)).filter((l) => l.account === firstAt).length;
    if (calls !== spent) throw new Failed(`аккаунтом с выключенным каналом сделано вызовов: ${calls - spent}`);
    const why = await movedTo(guest, row.account);
    if (!why.includes("канал выключен")) throw new Failed("причины перехода «канал выключен» нет: " + why);
    // режим возвращён: следующим шагам нужны оба аккаунта
    await reread(() => channel(firstAt, { mode: "auto" }));
    // истории флота у флота нет (коробка без контейнера ClickHouse) — шаг кончается журналом машины
    if (t.lacks("clickhouse")) return `${firstAt} → ${row.account}: канал выключен`;
    let seen = "строк нет";
    await t.wait("строки о сменах режима в ClickHouse", async () => {
      const kinds = (await t.must("log.query", { msg: "account.use", account: firstAt, limit: 20 })).lines.map((l: any) => l.kind);
      seen = kinds.join(", ") || "строк нет";
      return kinds.includes("first") && kinds.includes("off");
    }, () => seen);
    return `${firstAt} → ${row.account}: канал выключен; в истории — ${seen}`;
  });

  if (firstAt) await stepToken("«все сюда»: сессия канала переведена на аккаунт сразу, без своего вызова; следующий ход идёт на нём", async () => {
    const from = (await guest.row()).account;
    const to = real.find((n) => n !== from)!;
    await channel(to, { pull: true });
    const row = await t.wait(`${guest.callsign} на ${to}`, async () => { const r = await guest.row(); return r?.account === to && r; });
    const why = await movedTo(guest, to);
    if (!why.includes("все сюда")) throw new Failed("причины перехода «все сюда» нет: " + why);
    const word = `pull-${t.tag}`;
    await guest.turn(turn(say(word)));
    const after = await settled(guest, `ответ «${word}»`, (r) => said(r.result, word));
    if (after.account !== to) throw new Failed(`после «все сюда» ход кончился на ${after.account}, а не на ${to}`);
    return `${from} → ${row.account}: все сюда`;
  });

  /** Аккаунту двойника — свежий токен без заказа, и лимиты спрошены заново: уборка шага, который заказал аккаунту отказ. */
  const restore = (name: string, base: string, n = 0) => t.defer(`токен ${name}`, async (go: any) => {
    const r = await go("keys.set", { name, protocol: KIND, base, value: value(`${t.tag}-${n}000000000000000`) });
    await go("account.list", { fresh: true });
    return r;
  });
  // окно, которое кончается посреди хода: у Claude — неделя (его называет заголовок отказа), у Antigravity — пять часов (его называет запрос квоты)
  if (real.length > 1 && tame(real[0]!, (await t.must("keys.list", {})).keys)) await stepToken(`лимит ${KIND === GEMINI ? "пяти часов" : "недели"} кончился посреди хода: ход дошёл на другом аккаунте, сессия отказа не видит`, async () => {
    const s = await open("lim", { key: KIND, model: cheap });
    const full = (await settled(s, "аккаунт", (r) => r.account)).account;
    const keys = (await t.must("keys.list", {})).keys;
    if (!tame(full, keys)) throw new Failed(`аккаунт ${full} — не двойник: токен не трогаю`);
    const base = keys.find((k: any) => k.name === full).base;
    // лимит кончится, когда в разговоре будет два ответа модели: после вызова команды, до ответа на её итог
    // посредник перечитал значения ключей: без этого ход успевал уйти на другой аккаунт до отказа
    await reread(() => t.must("keys.set", { name: full, protocol: KIND, base, value: value(`${t.tag}-full-after-2`) }));
    restore(full, base);
    const word = `lim-${t.tag}`;
    const reply = await s.turn(turn(TOOLS.command("echo 77"), say(word)));
    // ход дошёл: команда вернула своё число, ответ после неё дан
    const ran = answerOf(reply.records, TOOLS.command("").tool);
    if (ran.refused || !ran.text.includes("77") || reply.end.stop !== "done" || !reply.has(word)) throw new Failed(`итог хода: команда — ${ran.text.slice(0, 80)}, конец — ${JSON.stringify(reply.end).slice(0, 160)}`);
    const row = await settled(s, `ответ «${word}»`, (r) => said(r.result, word));
    if (row.account === full || !real.includes(row.account)) throw new Failed(`ход кончился на аккаунте ${row.account}, лимит был у ${full}`);
    await logged("call", s, `отказ 429 у ${full}`, (l) => l.account === full && l.status === 429);
    // человеку отказ виден строкой журнала в ленте; в разговоре модели — в репликах — его нет
    const talk = JSON.stringify((await s.records()).filter((r: any) => r.kind === "in" || r.kind === "out" || r.kind === "tool"));
    const leak = REFUSAL_WORDS.exec(talk);
    if (leak) throw new Failed("отказ лимита дошёл до разговора сессии: " + talk.slice(Math.max(0, leak.index - 80), leak.index + 80));
    // аккаунт возвращён в этом же шаге: свежий токен, «обновить лимиты» — посредник пробует его, служба открывает окно. Следующей проверке
    // нужны оба аккаунта, а уборка в конце проверки ответа службы не ждёт
    await reread(() => t.must("keys.set", { name: full, protocol: KIND, base, value: value(`${t.tag}-0000000000000000`) }));
    await t.must("account.list", { fresh: true });
    let seen = "аккаунта в списке нет";
    await t.wait(`окна ${full} открыты у службы ключей`, async () => {
      const a = (await t.must("account.list", {})).accounts.find((x: any) => x.name === full);
      seen = JSON.stringify(a?.limits ?? null).slice(0, 240);
      return a?.ok && a.limits.length && a.limits.every((l: any) => l.used < 1);
    }, () => seen);
    return `${full}: 429 посреди хода → ${row.account}; команда хода: ${ran.text.trim().slice(0, 40)}`;
  });

  // Годных аккаунтов нет: дверь прокси отвечает харнесу своим отказом. agy на него кончает ход «ошибкой» со словами отказа; Claude Code на отказ
  // лимита ждёт сброса (ветка устава «годных нет — сессия ждёт сброса») — у него конец хода «ошибка» со словами провайдера держит «ошибки на виду»
  if (KIND === GEMINI && real.length && real.every((n) => tame(n, keysNow))) await stepToken("годных аккаунтов нет: посреди хода токены всех аккаунтов не годны — вызов прошёл лестницу (401), ход кончился «ошибкой» со словами отказа; запуск в это время — служебным запросам отказ словами, места сессии они не трогают; аккаунты вернулись — следующий ход дошёл", async () => {
    const s = await open("none", { key: KIND, model: cheap });
    const bases = Object.fromEntries(keysNow.filter((k) => real.includes(k.name)).map((k) => [k.name, k.base!]));
    // ход стоит на шаге сценария: аккаунты меняются посреди него, следующий вызов модели — уже без годных. Список аккаунтов машины
    // здесь не спрашивается: он пробует аккаунты сам и выбил бы негодные до вызова сессии; токены машина перечитывает по кадру «ключи изменились»,
    // который служба ключей шлёт до ответа на запись — раньше, чем откроются ворота хода
    const hold = await s.hold();
    for (const [i, name] of real.entries()) {
      await t.must("keys.set", { name, protocol: KIND, base: bases[name], value: value(`${t.tag}-${i}-not-a-token`) });
      restore(name, bases[name]!, i + 1);
    }
    const cut = await hold.release({ fails: true });
    if (cut.end.stop !== "error" || !String(cut.end.why ?? "").includes(`годных аккаунтов ${WHO} нет`)) throw new Failed(`конец хода без годных аккаунтов: ${JSON.stringify(cut.end).slice(0, 240)}`);
    const refused = (await logged("call", s, "отказ 401", (l) => l.status === 401)).filter((l) => l.status === 401).map((l) => l.account);
    // вызов прошёл лестницу: 401 — на аккаунтах, которые ещё не были выбиты пробой
    if (refused.some((n) => !real.includes(n))) throw new Failed(`строк вызова с отказом 401: ${JSON.stringify(refused)}`);
    // служебный запрос без годных аккаунтов: запуск agy начинается ими (loadCodeAssist). Каждому аккаунту провайдер отказал — запрос получает
    // отказ словами, а нового ожидания сессии не записано: ждать сброса её ставит только вызов модели
    const before = (await journal("route", s.callsign)).length;
    await t.must("session.stop", { to: s.callsign });
    const started = await t.call("session.start", { to: s.callsign });
    const service = (await logged("door", s, "отказ служебному запросу", (l) => l.word === "no_account" && !/[gG]enerateContent/.test(l.path))).filter((l) => l.word === "no_account" && !/[gG]enerateContent/.test(l.path));
    const after = (await journal("route", s.callsign)).length;
    if (started.ok) throw new Failed("запуск без годных аккаунтов принят: служебным запросам запуска провайдер должен был отказать");
    if (after !== before) throw new Failed(`служебный запрос без годных аккаунтов записал сессии решение о месте: строк route ${before} → ${after}`);
    // процесс, вышедший до готовности, ядро поднимает один раз само; без годных аккаунтов и второй запуск отказан — сессия встаёт в сбой.
    // Аккаунты возвращаются после этого сигнала, а не наперегонки с повторным запуском (CI 16 дек.: повтор успел раньше возврата).
    // Строку читает запрос картины: чтение строки сессии обвязкой считает её сбой красным, а здесь сбой — ожидаемый исход
    await t.wait("сессия в сбое: повторный запуск без годных аккаунтов тоже отказан", async () => (await t.must("fleet.list", { q: s.callsign.split("@")[0], full: true })).sessions.find((x: any) => x.callsign === s.callsign)?.state === "failed", () => "сессия ещё не в сбое");
    // аккаунты вернулись: свежие токены, окна спрошены заново
    // новое значение ключа — новая версия входа: «вход умер» прежней версии её не закрывает
    await reread(async () => { for (const [i, name] of real.entries()) await t.must("keys.set", { name, protocol: KIND, base: bases[name], value: value(`${t.tag}-${i}-back00000000000`) }); });
    await t.must("account.list", { fresh: true });
    // сессию со сбоем поднимает просьба: теперь аккаунты годны — запуск принят
    await t.must("session.start", { to: s.callsign });
    const word = `back-${t.tag}`;
    const next = await s.turn(turn(say(word)));
    if (next.end.stop !== "done" || !next.has(word)) throw new Failed(`ход после возврата аккаунтов: ${JSON.stringify(next.end).slice(0, 200)}`);
    return `${cut.end.why.replace(/\s+/g, " ").slice(0, 120)} · 401 на ${[...new Set(refused)].join(", ")} · запуск без годных: отказов служебным запросам ${service.length} · после возврата ход дошёл`;
  });

  await stepRest("«/model слова» сообщением ставит модель, в разговор команда не уходит; несколько подходящих — отказ; у каждого семейства Claude модель ответа совпала с каталогом", async () => {
    const many = await t.call("message", { to: first.callsign, text: "/model claude" });
    if (many.ok || many.error !== "many_models") throw new Failed("«/model claude»: " + (many.ok ? "принята" : many.error));
    // по одной модели семейства — первая в каталоге; семейство считает правило договора по имени модели. Fable — последней: у неё своё узкое
    // окно, и закрытое оно не загораживает остальные семейства. SB2_FAMILIES=haiku,sonnet сужает проверку
    const only = process.env.SB2_FAMILIES?.toLowerCase().split(",");
    const firsts = models.filter((m, i) => models.findIndex((x) => modelFamily(x.id) === modelFamily(m.id)) === i && (!only || only.some((w) => modelFits(w, m.id))))
      .sort((a, b) => Number(channelOf(a.id) === "fable") - Number(channelOf(b.id) === "fable"));
    const drift: string[] = [];
    for (const [i, m] of firsts.entries()) {
      const set = await t.must("message", { to: first.callsign, text: `/model ${m.id}` });
      if (!set.model || !set.model.startsWith(m.id)) throw new Failed(`модель ${m.id}: ответ ${set.model}`);
      // картина флота догоняет ответ запроса не сразу: документ сессии — когда в нём встала модель
      await t.wait(`модель ${set.model} в документе ${first.callsign}`, async () => (await first.row())?.spec.model === set.model);
      // слово хода своё у каждой модели: строка, в которой оно есть, догнала именно этот ход
      const word = `model${i}-${t.tag}`;
      await first.turn(turn(say(word)));
      const after = await settled(first, `ответ «${word}»`, (r) => said(r.result, word));
      if (after.answers) drift.push(`${after.spec.model} → ${after.answers}`);
    }
    if (drift.length) throw new Failed("ответила не названная модель: " + drift.join("; "));
    return `совпали ${firsts.length} из ${firsts.length}: ${firsts.map((m) => m.id).join(", ")}`;
  });

  await stepProvider("модель провайдера из каталога: сессия на ключе флота отвечает моделью, названной в документе", async () => {
    const want = process.env.SB2_PROVIDER_KEY;
    const provider = (await t.must("keys.list", {})).keys.find((k: any) => k.protocol !== CLAUDE && (!want || k.name === want));
    if (!provider) throw new Failed(want ? `у флота нет ключа провайдера ${want}` : "у флота нет ключа провайдера");
    const list = (await t.must("keys.models", { name: provider.name })).models;
    if (!list.length) throw new Failed(`каталог ${provider.name} пуст`);
    // модель выбирается сама из бесплатных моделей каталога («…-free», с названным видом API): платная тратит дневной предел ключа,
    // а с исчерпанным пределом провайдер не отдаёт и каталог. Бесплатных нет — первая из каталога. SB2_PROVIDER_MODEL — своя.
    const free = list.filter((m: any) => /-free$/.test(m.id) && m.protocol);
    const model = process.env.SB2_PROVIDER_MODEL ?? (free[0] ?? list[0]).id;
    const s = await open("prov", { key: provider.name, model });
    const row = await settled(s, "ответ", () => true);
    if (row.account) throw new Failed("у сессии провайдера в строке аккаунт Claude: " + row.account);
    return `${provider.name}/${model}: моделей в каталоге ${list.length}, бесплатных ${free.length}`;
  });
});
