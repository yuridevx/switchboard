// Корневая сессия проекта на машине: её не останавливают, не убирают и не уводят в другой проект, а упавшую Host поднимает снова. Кто она, знает
// запись проекта у объекта флота — его спрашивают в момент нужды, своей копии здесь нет.
import { peopleList, READ_MS, Refusal, say, within } from "@sb/protocol";
import type { Kernel } from "./kernel.ts";
import type { Session } from "./session.ts";

/** Через сколько после сбоя её поднимают и как часто самое большее. */
const FIRST_MS = 60_000, AGAIN_MS = 60 * 60_000;

export class Roots {
  /** упавшие, о которых флот ещё не спрошен: номер сессии → таймер */
  private due = new Map<string, unknown>();
  /** подъёмы этого Host: когда был последний и какой он по счёту */
  private raised = new Map<string, { at: number; n: number }>();
  private readonly k: Kernel;

  constructor(k: Kernel) {
    this.k = k;
  }

  /** Имя проекта, у которого эта сессия — корневая; не корневая — undefined. Флот не ответил — отказ. */
  private async of(s: Session): Promise<string | undefined> {
    const { project } = s.rec.spec;
    if (!project) return undefined;
    const { projects } = await within(this.k.call(peopleList, {}), READ_MS, `корневая проекта не сверена: флот не ответил за ${READ_MS / 1000} с`, this.k.clock);
    const p = projects.find((x) => x.id === project);
    return p && p.root === s.rec.serial ? p.name : undefined;
  }

  /** Просьба, после которой корневой в проекте не было бы, — отказ. Перенос на другую машину не держит: сессия с тем же номером остаётся. */
  async keep(s: Session, what: "остановить" | "убрать" | "увести в другой проект"): Promise<void> {
    if (s.moving) return;
    const project = await this.of(s);
    if (project) throw new Refusal("root", `${s.callsign} — корневая сессия проекта «${project}», ${what} её нельзя: сначала назначьте корневой другую`);
  }

  /** Сессия упала: корневую поднимут — через минуту, а поднимали меньше часа назад — через час после того раза. */
  fell(s: Session): void {
    const { serial, spec } = s.rec, last = this.raised.get(serial), now = this.k.clock.now();
    if (spec.project && !this.due.has(serial)) this.wait(s, last && now - last.at < AGAIN_MS ? last.at + AGAIN_MS - now : FIRST_MS);
  }

  private wait(s: Session, ms: number): void {
    this.due.set(s.rec.serial, this.k.clock.setTimeout(() => void this.raise(s), ms));
  }

  private async raise(s: Session): Promise<void> {
    const { serial } = s.rec, { callsign } = s, down = () => !this.k.shutting && s.state === "failed" && this.k.sessions.get(callsign) === s;
    this.due.delete(serial);
    if (!down()) return;
    let root: string | undefined;
    try {
      root = await this.of(s);
    } catch (e) {
      this.k.log.warn("root_raise", { callsign, word: "timeout", why: `сессия упала, а корневая ли она, не узнать: ${say(e)} — спрошу через час` });
      return this.wait(s, AGAIN_MS);
    }
    if (!root || !down()) return;
    const held = this.k.holders.records().find((r) => r.id === serial)?.off;
    if (held?.word === "foreign") {
      this.k.log.warn("root_raise", { callsign, word: "foreign", why: `корневую не поднимаю: ${held.why} — её процесс может быть жив, второй рядом не встанет` });
      return this.wait(s, AGAIN_MS);
    }
    const n = (this.raised.get(serial)?.n ?? 0) + 1;
    this.raised.set(serial, { at: this.k.clock.now(), n });
    this.k.log.warn("root_raise", { callsign, n, why: `корневая проекта «${root}» упала: ${s.rec.error ?? "причина не названа"} — поднимаю, попытка ${n}; не выйдет — следующая через час` });
    // не встала — сессия снова упала, и fell назначит час
    await s.begin("resume", { why: "died", by: "root" }).catch(() => {});
  }

  /** Host уходит: подъёмов больше нет, их начнёт следующий. */
  stop(): void {
    for (const t of this.due.values()) this.k.clock.clearTimeout(t);
    this.due.clear();
  }
}
