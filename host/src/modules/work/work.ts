// Работа сессии: побудка работника, поручения и задачи в её руках и уход сессии, у которой за плечами ничего не осталось. Что числится за сессией и что считать
// решением, знает модель работы проекта — мастерская или Верфь; отсюда ей один вход, work, а которая из них у проекта, машина не спрашивает.
// Побудка — от их служб: сессии с таким именем нет — открыть по документу; ввод — тегом вида wake, новым ходом. Побудка,
// которая ещё ждёт в очереди ввода, получает строки новой: сколько бы событий ни пришло за ход, сводка после него одна.
// Сессия, которую открыла не сама модель, себя не убирает, пока за ней числится работа или живые дочерние сессии (на любой машине):
// отказ называет остаток поимённо (слово владельца 12 дек.: «за сессией не остаётся ничего»). Снять сессию со стороны можно
// всегда. Сам модуль за неё ничего не сдаёт. Сессия с человеком (отметка human) себя не убирает вовсе, пока он её не отпустил.
// «Убрать после хода» сверяется дважды: на вызове и на конце хода; службы не назвали остаток — отказ, сессия остаётся.
// Задача без решения возвращает ход со словами модели; который это конец хода подряд, знает она; здесь — вопрос на конце хода и весть, что сессия
// остановлена, убрана или упала.
import { randomUUID } from "node:crypto";
import { fleetList, fleetTool, machineOf, type Meant, notice, READ_MS, Refusal, type SessionRow, sessionUpdate, type Spec, within, workOwes, workTurn, WORKSHOP, YARD } from "@sb/protocol";
import { type Ctx, type HostApi, meant, type Module, type ModulePoints, ownKid, type SessionApi } from "../../core/contract.ts";
import { MODEL_MODULE, type ModelApi } from "../model/contract.ts";
import { envelope } from "../chat/contract.ts";

/** Инструмент «убрать сессию» сервера fleet. */
const REMOVE_TOOL = "session_remove";
/** Предел точек, секунды. Его держит харнес: вышел — точка снята, и сессия ушла бы без сверки остатка. Поэтому службы отвечают за
 *  LEFT_MS — раньше предела; молчат — отказ. */
const POINT_S = 30;
const LEFT_MS = (POINT_S - 5) * 1000;

export function make(): Module {
  let host: HostApi;

  /** Позывные живых сессий, которые за этой числятся (правило ownKid): положенное под неё рукой — нет. Здешние называет ядро, остальные — картина флота. Здешних из картины не берём: дочь, убранная этим же ходом,
   *  может ещё стоять в ней. Сессии машины без связи тоже в счёте: она вернётся вместе с ними. */
  async function kidsOf(s: SessionApi): Promise<string[]> {
    const here = host.sessions().filter((x) => ownKid({ ...x.info, spec: x.spec }, s)).map((x) => x.callsign);
    const away = ((await host.call(fleetList, { under: s.callsign, fold: true, full: true })).sessions as SessionRow[]).filter((x) => ownKid(x, s) && machineOf(x.callsign) !== host.machine).map((x) => x.callsign);
    return [...here, ...away];
  }

  /** Что числится за сессией, которая убирает себя: работа в её руках (говорит модель работы её проекта), живые дочерние сессии на любой машине
   *  флота. Сайты уйти не мешают: комментарий к сайту ушедшей служба отдаёт проекту. Открыла её сама модель — пусто: такая уходит без сверки. */
  async function left(s: SessionApi): Promise<string[]> {
    const project = s.spec.project, { staff, held } = project ? await host.call(workOwes, { project, serial: s.serial }) : { staff: false, held: [] };
    if (staff) return [];
    return [
      ...held.map((t) => `дело «${t.title}» (${t.id}) — ${t.how}`),
      ...(await kidsOf(s)).map((x) => `сессия ${x} — убери (session_remove) или поставь на верхний уровень (session_update, place: {under: null})`),
    ];
  }

  /** Отказ сессии, которая убирает себя: с ней работает человек — отпускает он словом, отметку снимает она сама; за ней что-то числится —
   *  остаток назван поимённо, сдаёт его она; службы остаток не назвали — без сверки она себя не убирает. Держать нечему — undefined. */
  async function kept(s: SessionApi): Promise<string | undefined> {
    const callsign = s.callsign, human = s.spec.human;
    if (human) {
      host.log.info("work", { callsign, kind: "human", why: human });
      return `Сессия не убрана: с тобой работает человек ${human}. Сессия с человеком себя не убирает: спроси его «дальше сама?»; отпустит — сними отметку (session_update, patch: {human: null}) и вызови session_remove ещё раз.`;
    }
    let rest: string[];
    try {
      rest = await within(left(s), LEFT_MS, `службы не ответили за ${LEFT_MS / 1000} с`, host.clock);
    } catch (e) {
      host.log.warn("work", { callsign, kind: "unsure", word: (e as Refusal).word ?? "module_failed", why: `остаток не назван — сессия не убрана — ${(e as Error).message}` });
      return `Сессия не убрана: не удалось узнать, что за тобой числится, — ${(e as Error).message}. Вызови session_remove ещё раз.`;
    }
    if (!rest.length) return undefined;
    host.log.info("work", { callsign, kind: "owes", why: rest.join("; ") });
    return `Сессия не убрана — за тобой: ${rest.join("; ")}. Сдай названное и вызови session_remove ещё раз.`;
  }

  /** Вопрос модели работы о задачах сессии: ход кончается либо она ушла (gone). Не ответила — строка журнала: ход не держится, а стоящую
   *  задачу она назовёт сама. */
  async function errands(s: SessionApi, gone?: string): Promise<string | undefined> {
    const { callsign, serial } = s, project = s.spec.project;
    if (!project) return undefined;
    try {
      const { words } = await within(host.call(workTurn, { project, serial, ...(gone ? { gone } : {}), ...(s.info.tasks.length ? { background: true } : {}) }), LEFT_MS, `службы не ответили за ${LEFT_MS / 1000} с`, host.clock);
      if (words) host.log.info("work", { callsign, kind: "errand", why: words });
      return words;
    } catch (e) {
      host.log.warn("work", { callsign, kind: "errand_unsure", word: (e as Refusal).word ?? "module_failed", why: `о поручениях сессии не спрошено${gone ? ` — ${gone}` : ""}: ${(e as Error).message}` });
      return undefined;
    }
  }

  /** Живой работник — на модели и уровне своей роли, их точно называет её документ: обе встают на ходу одной правкой, процесс тот же. Роль уровня не
   *  назвала — остаётся поставленный рукой. Не вышло или провайдер другой — причина в журнал. */
  async function fit(s: SessionApi, want: Spec, trace: string | undefined): Promise<void> {
    const { callsign, spec: was } = s, swap = want.model !== was.model;
    const [name, what] = swap ? ["model", `модель роли ${want.model}, у работника ${was.model}`] : ["effort", `уровень роли ${want.effort}, у работника ${was.effort ?? "не назван"}`];
    if (!swap && (want.effort === undefined || want.effort === was.effort)) return;
    if (want.key !== was.key) return host.log.info("work", { callsign, kind: `${name}_kept`, why: `${what} — не ставится: работник на провайдере ${was.key}, у роли — ${want.key}` });
    try {
      // уровень, которого у модели нет, снимает правило договора. Модель та же — пары в правке нет: она сняла бы другую смену, которая ждёт конца хода
      const set = host.module<ModelApi>(MODEL_MODULE)!.move({ effort: want.effort ?? was.effort }, want.key!, want.model!)
        .then(({ effort, ...pair }) => host.call(sessionUpdate, { to: callsign, patch: { ...(swap && pair), ...(effort !== undefined && { effort }) } }, { from: callsign, trace }));
      const { later } = await (swap ? set : within(set, READ_MS, `не встал за ${READ_MS / 1000} с`, host.clock));
      host.log.info("work", { callsign, kind: `${name}_${later.includes(name) ? "later" : "set"}`, why: what });
    } catch (e) {
      host.log.warn("work", { callsign, kind: `${name}_kept`, word: (e as Refusal).word ?? "failed", why: `${what} — не встало: ${(e as Error).message}` });
    }
  }

  return {
    name: "host-work",
    start(h) {
      host = h;
    },
    requests: {
      async "role.wake"(i: { name: string; spec?: Spec; text: string; ticket?: string; uuid?: string } & Meant, ctx: Ctx) {
        const { from, trace } = ctx;
        if (from !== YARD && from !== WORKSHOP) throw new Refusal("forbidden", "сессии проекта будят службы «Мастерская» и «Верфь»: стук роли — role.knock");
        const cs = `${i.name}@${host.machine}`, want = i.spec;
        let s = meant(host.session(cs), cs, i);
        if (!s) {
          // работника, которого нет, машина открывает по документу; папку его называет определение: её нет — создаётся
          if (!want) throw new Refusal("no_session", `сессии ${cs} нет`);
          s = await host.open(want, { by: from, mkdir: true });
        } else {
          // имя на машине одно, а проектов много: сессии другого проекта ни модели, ни задачи, ни сводки не дают
          if (want?.project !== undefined && s.spec.project !== want.project) throw new Refusal("name_taken", `${cs} — сессия ${s.spec.project ? `проекта ${s.spec.project}` : "без проекта"}: имя занято`);
          // остановленную сессию поднимает только просьба по имени: событие её не запускает
          if (s.state === "stopped") throw new Refusal("stopped", `${cs} остановлена: побудка её не поднимает`);
          if (s.state === "stopping") throw new Refusal("stopped", `${cs} останавливается`);
          if (s.state === "failed") throw new Refusal("failed", `${cs}: ${s.info.error ?? "сессия остановилась со сбоем"}`);
          // смены модели побудка не ждёт: разговору больше окна новой сначала нужно сжатие; один уровень ждёт, чтобы ход шёл уже на нём
          if (want?.model) await (want.model === s.spec.model ? fit(s, want, trace) : void fit(s, want, trace));
        }
        const { callsign, serial } = s, whom = { serial, project: i.project ?? want?.project };
        // задача дела — тем же путём, что поручение: сама по себе, со сводкой не складывается
        if (i.ticket) return { callsign, serial, queued: !!(await host.call(notice, { to: cs, kind: "task", ticket: i.ticket, text: i.text, uuid: i.uuid, ...whom }, { from, trace })).queued };
        // ответ на прежнюю сводку потерялся, и служба шлёт её с тем же номером: сессия получает её один раз
        if (i.uuid && s.got(i.uuid)) return { callsign, serial, queued: false };
        // побудка, которую ход ещё не взял, ждёт в очереди ввода: её строки уходят в новую, прежняя снимается — сводка после хода одна.
        // Не снялась — ход её уже взял: новая придёт следующей
        let text = i.text;
        for (const q of s.queue()) {
          if (q.t !== "queue" || q.tag?.kind !== "wake" || q.status !== "queued") continue;
          if (await s.cancel(q.id)) text = `${q.text}\n${text}`;
        }
        meant(host.session(cs), cs, whom);
        const queued = s.state !== "idle";
        // побудка — новым ходом: ввод ждёт конца идущего хода, а не вклинивается в него
        s.input(envelope(from, "wake", text), { priority: "later", uuid: i.uuid ?? randomUUID(), from, words: text, tag: { kind: "wake" } });
        host.log.info("work", { callsign, kind: "woken", why: `${text.split("\n").length} строк${queued ? " · после хода" : ""}` });
        return { callsign, serial, queued };
      },
    },
    on: {
      state(s) {
        const gone = s.info.stopped;
        if (gone) void errands(s, gone);
      },
    },
    compose(s) {
      const points: ModulePoints = {
        async before(call) {
          if (fleetTool(call.tool) === REMOVE_TOOL && (call.input as { to?: string }).to === s.callsign) return kept(s);
        },
        // сессия попросила убрать себя после хода: остаток сверяется ещё раз перед самым удалением — дочь, сайт, дело доски или человек,
        // появившиеся за ход, держат её так же, как при самой просьбе. Держат — отложенное удаление снято, ход возвращается с причиной
        async end() {
          if (s.info.leaving) {
            const why = await kept(s);
            // пока службы отвечали, удаление после хода поставил человек или родитель: оно их, и оно исполнится — говорить «не убрана» не о чем
            if (!why || !s.info.leaving) return;
            s.stay();
            return why;
          }
          // во вводе есть не взятое ходом: следующий ход начнётся сам, а о поручении, которого сессия ещё не читала, не спрашивают. Письмо хода не начнёт
          if (s.queue().every((q) => q.t === "queue" && q.quiet)) return errands(s);
        },
        limits: { before: POINT_S, end: POINT_S },
      };
      return { points };
    },
  };
}
