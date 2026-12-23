// Граница обработанного: до какого куска вывода держателя сессия всё сохранила и что при этом месте помнит движок. Лежит в базе: с неё новый
// Host продолжает с тем же держателем. Счёт кусков у каждого держателя свой, поэтому всё здесь — при его старте.
import { holdSent } from "@sb/protocol";
import type { Store } from "./contract.ts";
import type { Hello } from "./holders.ts";
import { CURSOR, KEEP, PART, type Cursor, type Disk, type Kept } from "./store.ts";

export class Boundary {
  private readonly cursor: Store<Cursor>;
  private readonly keep: Store<Kept>;

  private readonly disk: Disk;
  private readonly serial: string;

  constructor(disk: Disk, serial: string) {
    this.disk = disk;
    this.serial = serial;
    this.cursor = disk.section<Cursor>(CURSOR, serial);
    this.keep = disk.section<Kept>(KEEP, serial);
  }

  /** Место, с которого подключаются к держателю. */
  get at(): Cursor | undefined {
    return this.cursor.get();
  }

  /** Память движка прежнего Host — только тому же держателю: у нового держателя счёт кусков свой, и память к нему не относится. */
  kept(start: number | undefined): Kept | undefined {
    const kept = this.keep.get();
    return kept && kept.start === start ? kept : undefined;
  }

  /** Её части — тому же держателю. */
  parts(start: number | undefined): Array<[string, unknown]> {
    return Object.entries(this.disk.sections(this.serial)).flatMap(([owner, v]) => (owner.startsWith(PART) && (v as Kept).start === start ? [[owner.slice(PART.length), (v as Kept).keep] as [string, unknown]] : []));
  }

  /** Поднимается новый процесс: память о прежнем не нужна никому. */
  fresh(): void {
    this.disk.dropKept(this.serial);
  }

  /** Часть памяти движка; null — её больше нет. */
  part(start: number, name: string, keep: unknown): void {
    this.disk.section<Kept>(PART + name, this.serial).set(keep === null ? undefined : { start, keep });
  }

  /** Память движка на границе; null — хранить больше нечего. */
  remember(start: number, keep: unknown): void {
    this.keep.set(keep === null ? undefined : { start, keep });
  }

  /** Курсор — по кусок upto включительно; ответы на запросы уже обработанных кусков при нём больше не нужны. */
  seen(start: number, upto: number): void {
    const cur = this.of(start);
    const said = Object.fromEntries(Object.entries(cur.said ?? {}).filter(([unit]) => Number(unit) > upto));
    this.cursor.set({ start, seen: Math.max(cur.seen, upto), ...(Object.keys(said).length ? { said } : {}) });
  }

  /** Ответ Host на запрос программы из куска unit уходит строкой ввода seq: номер — при курсоре, до отправки. Кусок уже обработан —
   *  повторно он не придёт, и помнить нечего. */
  answer(start: number, unit: number, seq: number): void {
    const cur = this.of(start);
    if (unit <= cur.seen) return;
    this.cursor.set({ ...cur, said: { ...cur.said, [unit]: seq } });
  }

  /** Кусок с запросом программы пришёл повторно: ответ на него держатель уже принял — судит договор держателя. */
  answered(greet: Hello | undefined, unit: number): boolean {
    const cur = this.cursor.get(), seq = cur?.said?.[unit];
    return !!greet && cur !== undefined && seq !== undefined && holdSent({ start: cur.start, seq }, greet) === "sent";
  }

  private of(start: number): Cursor {
    const was = this.cursor.get();
    return was?.start === start ? was : { start, seen: 0 };
  }
}
