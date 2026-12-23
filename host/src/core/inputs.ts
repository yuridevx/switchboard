// Строки очереди ввода сессии: в памяти и в базе — одной переменой. Правка строки — только edit: у прочитанной поля не переписать, и забыть
// её в базе нельзя.
import type { Disk, Waiting } from "./store.ts";

export class Inputs extends Map<string, Readonly<Waiting>> {
  private readonly disk: Disk;
  private readonly serial: string;

  constructor(disk: Disk, serial: string) {
    super();
    this.disk = disk;
    this.serial = serial;
    for (const [id, w] of disk.inputs(serial)) super.set(id, w);
  }

  override set(id: string, w: Readonly<Waiting>): this {
    this.disk.putInput(this.serial, id, w);
    return super.set(id, w);
  }

  override delete(id: string): boolean {
    this.disk.dropInput(this.serial, id);
    return super.delete(id);
  }

  edit(id: string, patch: Partial<Waiting>): void {
    this.set(id, Object.assign(this.get(id)!, patch));
  }
}
