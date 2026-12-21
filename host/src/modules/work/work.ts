// «Дать работу»: служба «Фабрика» отдаёт сессии тикет. Сессии с таким именем нет — открыть по документу; остановлена — поднять;
// ввод — тегом вида ticket. Граница тикетов: служба сказала «заново» — перед тикетом разговор очищается командой Claude Code; не сказала,
// а разговор большой — сжимается; последний ход начал человек — разговор не трогаем.
// «В работе» значит, что сессия работает: любой её ход, который кончился, пока тикет у неё, — ни вердикта, ни сна, ни передачи, —
// возвращается один раз точкой ядра «конец хода»; кончился снова — тикету «стоп» с последними словами сессии. Ход не трогаем,
// пока жива фоновая работа, стоит побудка или его начал человек: это машина знает сама и служб не спрашивает.
// Проверка поста — скрипт из определения: машина запускает его перед вердиктом «сдал» точкой ядра «перед вызовом инструмента»;
// код не 0 — вердикт не уходит, тикету — возврат с выводом скрипта; скрипт не запустился — вердикт не уходит, сессии — причина.
// Что проверять, знает тикет: машина спрашивает его в момент вердикта.
// Сессия с тикетом в работе себя не убирает: вызов «убрать себя» получает отказ той же точкой — тикет, выданный за миг до вызова,
// иначе встал бы «сессия остановлена» (слово ведущей 9 дек.: 4 таких тикета за ночь у поста одного проекта).
// Сессия вне ролей проекта-мастерской себя не убирает и пока за ней числятся взятые дела досок, живые дочерние сессии или сайты, чьи
// комментарии идут ей: тот же отказ называет остаток поимённо (слово владельца 12 дек.: «за сессией не остаётся ничего»). Снять сессию
// со стороны можно всегда. Сам модуль за неё ничего не сдаёт. Сессия с человеком (отметка human) себя не убирает вовсе, пока он её не отпустил.
// «Убрать после хода» сверяется дважды: на вызове и на конце хода; службы не назвали тикеты — отказ, сессия остаётся.
// Побудка работника роли — от службы «Мастерская»: сессия открывается или поднимается так же, ввод — тегом вида wake после хода.
// Побудка, которая ещё ждёт в очереди ввода, получает строки новой: сколько бы событий ни пришло за ход, сводка после него одна.
// Записей о тикетах модуль не держит: что тикет у сессии и чем он кончился, записано в тикете; какой тикет дан и ходом ещё не взят,
// говорит очередь ввода ядра — она переживает подмену Host. Своей памяти у модуля нет.
import { randomUUID } from "node:crypto";
import { checkOutcome, checkRun, FACTORY, type FileIn, fleetTool, NO_REPLY, panelGet, Refusal, RUN_LIFE_MS, sessionUpdate, shellRun, siteList, type Spec, TICKET_SET_TOOL, ticketList, ticketSet, within, WORKSHOP } from "@sb/protocol";
import type { Ctx, HostApi, Module, ModulePoints, SessionApi } from "../../core/contract.ts";
import { MODEL_MODULE, type ModelApi } from "../model/contract.ts";
import { type ChatApi, envelope } from "../chat/contract.ts";
import type { FilesApi } from "../files/contract.ts";

/** Работу сессии даёт только служба «Фабрика». */
const FROM = FACTORY;
/** Инструмент вердикта сервера fleet: у любого харнеса — по имени инструмента флота. */
const SET_TOOL = fleetTool(TICKET_SET_TOOL);
/** Инструмент «убрать сессию» сервера fleet. */
const REMOVE_TOOL = "session_remove";
/** Предел проверки поста, секунды: сама проверка ограничена сроком из определения, он не больше предела запуска скрипта машины. */
const CHECK_S = RUN_LIFE_MS / 1000;
/** Предел конца хода, секунды. Его держит харнес: вышел — ход кончается без ответа точки, и отложенное самоудаление сработало бы без
 *  сверки тикетов. Поэтому точка отвечает раньше него при любом числе тикетов: на конце хода два шага к службам — вопрос «какие тикеты
 *  в работе у сессии» и «стоп» всем названным разом, — и срок у них общий, WAIT_MS от начала точки; молчат службы — шаг кончается отказом. */
const END_S = 30;
/** Срок шагов точки конца хода к службам, от её начала: предел точки без запаса на ответ харнесу. Срок общий, а не на шаг: медленный
 *  ответ на вопрос (дольше доли шага, но в пределах точки) не оставляет ход без напоминания; «стопу» достаётся остаток. */
const WAIT_MS = (END_S - 5) * 1000;
/** Службы не ответили за срок точки. Ожидание кончилось, запрос — нет: он мог дойти и исполниться. */
class Late extends Error {
  readonly word = "no_answer";
}
/** Ответа служб нет: кончился срок точки или отказал сам провод (обрыв, не кадр) — запрос мог дойти и исполниться.
 *  Ошибка без слова отказа — не молчание служб: провод называет свой отказ словом, без слова — ошибка кода. */
const silent = (e: unknown) => e instanceof Late || NO_REPLY.has((e as Refusal).word);
/** Сколько знаков последних слов сессии идёт в причину «стопа». */
const SAID = 300;

export function make(): Module {
  let host: HostApi;
  const word = (ticket: string) => `тикет ${ticket}`;
  const failed = (callsign: string, kind: string, what: string) => (e: unknown) =>
    host.log.warn("work", { callsign, kind, word: (e as Refusal).word ?? "module_failed", why: `${what} — ${(e as Error).message}` });

  /** Тикет, если он всё ещё у этой сессии: в работе и ведёт его она. Сдан, отложен, передан, встал или тикета нет — null.
   *  Службы не ответили — отказ тому, кто спросил. */
  async function own(callsign: string, ticket: string) {
    try {
      const t = (await host.call(ticketList, { ticket })).tickets?.[0];
      return t?.state === "work" && t.session === callsign ? t : null;
    } catch (e) {
      if ((e as Refusal).word === "no_ticket") return null;
      throw e;
    }
  }

  /** Тикеты в работе у сессии — так говорят службы; машина их не помнит. Сессия без проекта тикетов проекта не ведёт. */
  async function held(s: SessionApi): Promise<string[]> {
    const project = s.spec.project;
    if (!project) return [];
    return (await host.call(ticketList, { project, session: s.callsign, state: "work" })).tickets.map((t) => t.id);
  }

  /** Отказ сессии, которая убирает себя с тикетом в работе: причина — тикет, чей бы он ни был — поста или выданный на позывной. */
  function kept(callsign: string, open: string[]): string {
    const ids = open.map(word).join(", ");
    host.log.info("work", { callsign, kind: "kept", why: ids });
    return `Сессия не убрана: у тебя в работе ${ids}. Сессия с тикетом в работе себя не убирает: он встал бы вместе с ней. Сдай его — ticket_set; только что выданный придёт следующим вводом.`;
  }

  /** Что числится за сессией вне ролей проекта-мастерской, которая убирает себя: взятые дела досок (говорит мастерская), живые дочерние
   *  сессии этой машины (ядро; ведомый пары уходит вместе с ведущим и в счёт не идёт) и сайты, чьи комментарии идут на её позывной
   *  (говорит служба сайтов). Работник роли и сессия проекта-фабрики или без проекта — пусто: их уход ведут прежние правила. Оба ответа
   *  служб — под одним сроком; не ответили — отказ вызвавшему. */
  async function left(s: SessionApi): Promise<string[]> {
    const project = s.spec.project;
    if (!project) return [];
    const step = steps();
    let rows;
    try {
      rows = (await step(host.call(panelGet, { project }))).workers;
    } catch (e) {
      // проект ведёт фабрика или определение мастерской не применено — досок у проекта нет
      if (["factory", "no_workshop"].includes((e as Refusal).word)) return [];
      throw e;
    }
    const mine = rows.find((r) => r.callsign === s.callsign);
    if (mine?.role) return [];
    const { sites } = await step(host.call(siteList, { to: s.callsign }));
    const kids = host.sessions().filter((x) => x.spec.parent === s.callsign && x.callsign !== s.spec.wing);
    return [
      ...(mine?.tickets ?? []).map((t) => `дело «${t.title}» (${t.id}) — отдай со строкой, что сделано и что мешает: board_do give`),
      ...kids.map((x) => `сессия ${x.callsign} — убери (session_remove) или отпусти жить без родителя (session_update, parent: null)`),
      ...sites.map((x) => `сайт ${x.name} — переведи комментарии на роль проекта: site_publish с feedback`),
    ];
  }

  /** Отказ сессии, которая убирает себя, пока с ней работает человек: отпускает он словом, отметку снимает она сама. */
  function withHuman(callsign: string, human: string): string {
    host.log.info("work", { callsign, kind: "human", why: human });
    return `Сессия не убрана: с тобой работает человек ${human}. Сессия с человеком себя не убирает: спроси его «дальше сама?»; отпустит — сними отметку (session_update, patch: {human: null}) и вызови session_remove ещё раз.`;
  }

  /** Отказ сессии, которая убирает себя, пока за ней что-то числится: остаток назван поимённо, чинит его она сама. */
  function owes(callsign: string, rest: string[]): string {
    host.log.info("work", { callsign, kind: "owes", why: rest.join("; ") });
    return `Сессия не убрана — за тобой: ${rest.join("; ")}. Сдай названное и вызови session_remove ещё раз.`;
  }

  /** Отказ сессии, которая убирает себя, когда службы не назвали её тикеты. */
  function unsure(callsign: string, e: unknown): string {
    failed(callsign, "unsure", "тикеты в работе не названы — сессия не убрана")(e);
    return `Сессия не убрана: не удалось узнать, есть ли у тебя тикеты в работе, — ${(e as Error).message}. Вызови session_remove ещё раз.`;
  }

  /** Шаги точки конца хода к службам — с общим сроком от её начала: точка отвечает раньше, чем харнес её бросит. */
  const steps = () => {
    const till = host.clock.now() + WAIT_MS;
    return <T>(asked: Promise<T>): Promise<T> => within(asked, Math.max(0, till - host.clock.now()), () => new Late(`службы не ответили за срок точки ${WAIT_MS / 1000} с`), host.clock);
  };

  /** Тикеты, чей ввод ход ещё не взял: они стоят в очереди ввода ядра сообщениями с тегом тикета и придут следующим ходом. */
  const waits = (s: SessionApi) => new Set(s.queue().flatMap((q) => (q.t === "queue" && q.tag?.kind === "ticket" && q.tag.ticket ? [q.tag.ticket] : [])));

  /** Процесса сессии больше нет, а тикеты у неё — взятые ходом и ждавшие во вводе: каждому — «стоп» с причиной. Служба не ответила —
   *  строка журнала: тикет закроет его срок. */
  function lost(s: SessionApi, why: string): void {
    const cs = s.callsign;
    void (async () => {
      for (const id of await held(s)) await host.call(ticketSet, { ticket: id, verdict: "stop", note: why }).catch(failed(cs, "lost", `${word(id)}: «стоп» не записан`));
    })().catch(failed(cs, "lost", "тикеты сессии не названы"));
  }

  /** Сессия имени name на этой машине, готовая принять ввод: нет — открыть по документу; остановлена — поднять. opened — только что открыта. */
  async function ready(name: string, spec: Spec | undefined, by: string): Promise<{ s: SessionApi; opened: boolean }> {
    const callsign = `${name}@${host.machine}`;
    let s = host.session(callsign);
    const opened = !s;
    if (!s) {
      if (!spec) throw new Refusal("no_session", `сессии ${callsign} нет`);
      // папку сессии называет определение: её нет — создаётся
      s = await host.open(spec, { by, mkdir: true });
    } else if (s.state === "failed") throw new Refusal("failed", `${callsign}: ${s.info.error ?? "сессия остановилась со сбоем"}`);
    else if (s.state === "stopping") throw new Refusal("stopped", `${callsign} останавливается`);
    else if (s.state === "stopped") await s.start();
    return { s, opened };
  }

  return {
    name: "host-work",
    start(h) {
      host = h;
    },
    requests: {
      async "work.give"(i: { name: string; spec?: Spec; ticket: string; on?: string; key?: string; text: string; files?: FileIn[]; asker?: string; clear?: boolean }, ctx: Ctx) {
        if (ctx.from !== FROM) throw new Refusal("forbidden", "работу сессии даёт служба «Фабрика»: создайте тикет — ticket.new");
        const callsign = `${i.name}@${host.machine}`;
        // у только что открытой сессии разговора ещё нет: на границе делать нечего
        const { s, opened } = await ready(i.name, i.spec, FROM);
        // сессия попросила убрать себя после хода, а ей выдан тикет: удаление снято сразу, до любого ожидания, — тикет встал бы вместе с ней.
        // Конец хода её уже мог сверить: тикет пришёл после ответа точки
        if (s.info.leaving) {
          s.stay();
          host.log.info("work", { callsign, kind: "kept", why: `${word(i.ticket)} выдан — удаление после хода снято` });
        }
        // файлы тикета встают в папку сессии тем же шагом, что файлы сообщения: сессии — строка уведомления о них
        let text = i.text;
        if (i.files?.length) {
          const files = host.module<FilesApi>("host-files");
          if (!files) throw new Refusal("no_files", "модуля файлов нет в этом Host");
          text = await files.attach(s, i.text, i.files, host.signal);
        }
        // вопросы сессии по этому тикету идут тому, кто дал задачу тикетом, — как вопросы дочери идут родителю
        const chat = host.module<ChatApi>("host-chat");
        if (i.asker) chat?.asked(callsign, i.asker);
        // граница тикетов: «заново» — очистка разговора, иначе большой разговор сжимается; команда встаёт во ввод перед тикетом и,
        // как он, ждёт конца идущего хода. Разговор сессии, с которой работает человек, не трогаем
        let edge = "";
        if (!opened && !chat?.human(callsign)) {
          if (i.clear) {
            // очистка — действием сессии: харнес её не умеет — причина в журнал, тикет идёт в тот же разговор
            edge = await s.act("clear", "later").then(
              () => " · разговор заново",
              (e: unknown) => (host.log.info("work", { callsign, kind: "edge_skipped", word: (e as Refusal).word, why: `${word(i.ticket)}: разговор не начат заново — ${(e as Error).message}` }), ""),
            );
          } else if (await host.module<ModelApi>(MODEL_MODULE)?.squeeze(s)) edge = " · разговор сжат";
        }
        // тикет — новым ходом: ввод ждёт конца идущего хода, а не вклинивается в него. Иначе следующий тикет той же сессии
        // приходил бы посреди хода, которым она сдаёт прошлый. Номер сообщения назван — оно стоит в очереди ввода ядра с тегом
        // тикета, пока ход его не возьмёт
        const attrs = { ticket: i.ticket, ...(i.on ? { on: i.on } : {}), ...(i.key ? { key: i.key } : {}) };
        s.input(envelope(FROM, "ticket", text, attrs), { priority: "later", uuid: randomUUID(), from: FROM, words: text, tag: { kind: "ticket", ...attrs } });
        host.log.info("work", { callsign, kind: "given", why: word(i.ticket) + edge });
        return { callsign };
      },
      async "role.wake"(i: { name: string; spec?: Spec; text: string }, ctx: Ctx) {
        if (ctx.from !== WORKSHOP) throw new Refusal("forbidden", "работника роли будит служба «Мастерская»: стук роли — role.knock");
        // остановленную сессию — работника роли и сессию вне ролей — поднимает только просьба по имени: событие её не запускает.
        // Работника, которого нет, машина открывает по документу роли; без документа убранной нет — отказ даст ready
        const cs = `${i.name}@${host.machine}`;
        if (host.session(cs)?.state === "stopped") throw new Refusal("stopped", `${cs} остановлена: побудка её не поднимает`);
        const { s, opened } = await ready(i.name, i.spec, WORKSHOP);
        // роль держит свою модель: документ роли несёт её точное имя — последнюю версию семейства. Живой работник на другой модели того же
        // провайдера переходит на неё на ходу, процесс тот же; не вышло или провайдер другой — причина в журнал, побудка идёт
        const want = i.spec;
        const was = s.spec.model;
        if (!opened && want?.model && want.model !== was) {
          if (want.key !== s.spec.key) host.log.info("work", { callsign: cs, kind: "model_kept", why: `модель роли ${want.model} не поставлена: работник на провайдере ${s.spec.key}, у роли — ${want.key}` });
          else
            // смену не ждём: разговору больше окна новой модели сначала нужно сжатие — побудка встаёт во ввод сразу
            // уровень усилия, которого у модели роли нет, снимается правилом договора: иначе машина откажет bad_effort
            void (host.module<ModelApi>(MODEL_MODULE)?.move(s.spec, want.key!, want.model) ?? Promise.resolve({ key: want.key, model: want.model }))
              .then((patch) => host.call(sessionUpdate, { to: cs, patch }, { from: cs, trace: ctx.trace })).then(
              (r) => host.log.info("work", { callsign: cs, kind: r.later.includes("model") ? "model_later" : "model_set", why: `модель роли: ${was} → ${want.model}${r.later.includes("model") ? " — отложена" : ""}` }),
              (e: unknown) => host.log.warn("work", { callsign: cs, kind: "model_kept", word: (e as Refusal).word ?? "failed", why: `модель роли ${want.model} не поставлена — ${(e as Error).message}` }),
            );
        }
        // побудка, которую ход ещё не взял, ждёт в очереди ввода: её строки уходят в новую, прежняя снимается — сводка после хода одна.
        // Не снялась — ход её уже взял: новая придёт следующей
        let text = i.text;
        for (const q of s.queue()) {
          if (q.t !== "queue" || q.tag?.kind !== "wake" || q.status !== "queued") continue;
          if (await s.cancel(q.id)) text = `${q.text}\n${text}`;
        }
        const queued = s.state !== "idle";
        // побудка — новым ходом: ввод ждёт конца идущего хода, а не вклинивается в него
        s.input(envelope(WORKSHOP, "wake", text), { priority: "later", uuid: randomUUID(), from: WORKSHOP, words: text, tag: { kind: "wake" } });
        host.log.info("work", { callsign: s.callsign, kind: "woken", why: `${text.split("\n").length} строк${queued ? " · после хода" : ""}` });
        return { callsign: s.callsign, queued };
      },
    },
    compose(s) {
      const points: ModulePoints = {
        // «сдал» тикету поста с проверкой: сначала скрипт на этой машине, в папке сессии, с пределом из определения.
        // Ответ — причина, с которой вердикт не принят
        async before(call) {
          if (fleetTool(call.tool) === REMOVE_TOOL) {
            if ((call.input as { to?: string }).to !== s.callsign) return;
            // с сессией работает человек: сама она не закрывается, пока он не отпустит её словом
            if (s.spec.human) return withHuman(s.callsign, s.spec.human);
            // в счёт и тикет, чей ввод ход ещё не взял: он выдан этой сессии и встал бы вместе с ней
            let open;
            try {
              open = await held(s);
            } catch (e) {
              // службы не ответили — тикеты не сверены: без сверки сессия себя не убирает
              return unsure(s.callsign, e);
            }
            if (open.length) return kept(s.callsign, open);
            let rest;
            try {
              rest = await left(s);
            } catch (e) {
              // службы не ответили — остаток не сверен: без сверки сессия себя не убирает
              return unsure(s.callsign, e);
            }
            return rest.length ? owes(s.callsign, rest) : undefined;
          }
          if (fleetTool(call.tool) !== SET_TOOL) return;
          const { ticket: id, verdict } = call.input as { ticket?: string; verdict?: string };
          if (verdict !== "done" || !id) return;
          let check;
          try {
            const t = await own(s.callsign, id);
            if (!t) return;
            check = t.check;
          } catch (e) {
            // службы не ответили — не ответят и вердикту: отказ словом, сессия сдаст позже
            return `Тикет не принят: не удалось узнать проверку поста — ${(e as Error).message}. Сдай ещё раз.`;
          }
          if (!check) return;
          // как запустить проверку и что считать её исходом — одно на пост и на правило входа: помощники договора
          let ran;
          try {
            ran = await host.call(shellRun, checkRun(check, "@" + host.machine, s.info.cwd));
          } catch (e) {
            // скрипт не запустился — проверки не было: вердикт без неё не уходит. Тикет остаётся у сессии, возврата нет — работа не судилась
            failed(s.callsign, "checked", `тикет ${id}: проверка «${check.run}» не запущена`)(e);
            return `Тикет не принят: проверку поста «${check.run}» не удалось запустить — ${(e as Error).message}. Сдай ещё раз; не запустится снова — verdict stop с этой причиной.`;
          }
          const o = checkOutcome(check, ran);
          host.log.info("work", { callsign: s.callsign, kind: "checked", why: `тикет ${id}: ${o.good ? `проверка «${check.run}» прошла` : o.text.split("\n")[0]}` });
          if (o.good) return;
          const note = o.text;
          // возврат записывает машина: тикет остаётся у этой сессии, второй возврат ставит его в «стоп»
          const set = await host.call(ticketSet, { ticket: id, verdict: "back", note }).catch((e: unknown) => {
            failed(s.callsign, "checked", `тикет ${id}: возврат проверки не записан`)(e);
            return undefined;
          });
          return set?.state === "stop" ? `Тикет встал: ${note}\nЭто второй возврат — больше его не сдавай.` : `Тикет не принят: ${note}\nИсправь и сдай снова.`;
        },
        // ход кончается, а тикет всё ещё в работе у сессии. Сначала то, что машина знает сама: жива фоновая работа или стоит побудка —
        // ход вернётся сам; с сессией работает человек — пост отвечает человеку и держит тикет дальше. Тогда служб не спрашиваем. Иначе —
        // вопрос службам; первый раз ход возвращается с напоминанием, второй подряд (о нём говорит сама точка) — тикету «стоп»
        async end(e) {
          const cs = s.callsign;
          const step = steps();
          // сессия попросила убрать себя после хода: тикеты сверяются ещё раз здесь, перед самым удалением, — выданный за время хода
          // встал бы вместе с ней. Тикет есть или службы не ответили — отложенное удаление снято, ход возвращается с причиной
          if (s.info.leaving) {
            // человек написал сессии за ход — она с ним: сама она уже не уходит
            if (s.spec.human) {
              s.stay();
              return withHuman(cs, s.spec.human);
            }
            let mine: string[];
            let rest: string[];
            try {
              mine = await step(held(s));
              // дочь, сайт или дело доски, появившиеся за ход, держат так же, как при самой просьбе
              rest = mine.length ? [] : await step(left(s));
            } catch (x) {
              // пока службы отвечали, удаление после хода поставил человек или родитель: оно их, и оно исполнится — говорить «не убрана» не о чем
              if (!s.info.leaving) return;
              s.stay();
              return unsure(cs, x);
            }
            if (!s.info.leaving) return;
            if (rest.length) {
              s.stay();
              return owes(cs, rest);
            }
            if (!mine.length) return;
            s.stay();
            // этих тикетов сессия ещё не видела: их ввод ход не взял — «сдай» говорить не о чем
            const ids = mine.map(word).join(", ");
            host.log.info("work", { callsign: cs, kind: "kept", why: ids });
            return `Сессия не убрана: пока шёл ход, тебе выдан ${ids}. Он придёт следующим вводом — сделай его и сдай.`;
          }
          if (e.pending || host.module<ChatApi>("host-chat")?.human(cs)) return;
          let open: string[];
          try {
            // тикет, чей ввод ход ещё не взял, не в счёт: он придёт следующим ходом
            const wait = waits(s);
            open = (await step(held(s))).filter((id) => !wait.has(id));
          } catch (x) {
            failed(cs, "held", "тикеты в работе не названы")(x);
            return;
          }
          if (!open.length) return;
          const ids = open.join(", ");
          if (e.again) {
            const said = (e.last ?? "").trim().slice(-SAID);
            const why = `ход кончился без вердикта${said ? `: ${said}` : ""}`;
            // всем тикетам разом: шаг один, сколько бы их ни было. Исход — по каждому тикету отдельно: записан, отказ служб или нет
            // подтверждения — ожидание кончилось или связь оборвалась, а запрос мог дойти, и «стоп» мог записаться
            const set: string[] = [];
            await Promise.all(
              open.map((id) =>
                step(host.call(ticketSet, { ticket: id, verdict: "stop", note: why })).then(
                  () => set.push(id),
                  (x: unknown) => (silent(x) ? failed(cs, "stop_unsure", `${word(id)}: нет подтверждения записи «стоп»`)(x) : failed(cs, "stop_refused", `${word(id)}: «стоп» не записан`)(x)),
                ),
              ),
            );
            if (set.length) host.log.info("work", { callsign: cs, kind: "stopped", why: `${set.join(", ")}: ${why}` });
            return;
          }
          host.log.info("work", { callsign: cs, kind: "reminded", why: open.map(word).join(", ") });
          return `Тикет не сдан: ${ids}. «В работе» значит, что ты работаешь. Сдай его инструментом ticket_set — verdict done (сделано), back (вернуть с замечанием) или stop (нужен человек), заметка — в note. Ждёшь чужого тикета — усыпи свой: after с его номером, он вернётся тебе с итогом. Ждёшь времени, ответа или свою дочернюю сессию — усыпи на срок: in (40m, 2h); в note — где работа и что дальше. Не твоё — передай: to. Кончишь ход ещё раз без этого — тикет встанет с твоими последними словами.`;
        },
        limits: { before: CHECK_S, end: END_S },
      };
      return { points };
    },
    on: {
      state(s: SessionApi, state) {
        if (state === "failed") lost(s, `сессия остановилась со сбоем${s.info.error ? `: ${s.info.error}` : ""}`);
        else if (state === "stopped") lost(s, "сессия остановлена");
      },
    },
  };
}
