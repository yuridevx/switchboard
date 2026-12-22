// Соединение JSON-RPC строками по stdio держателя — общее у движков, чей харнес говорит так: agy (ACP) и Codex (app-server).
// Форму сообщений харнеса соединение не знает: методы и их поля — дело движка.
import { randomUUID } from "node:crypto";
import type { Hold } from "../holders.ts";

/** Соединение JSON-RPC по stdio держателя: запросы с ответами, уведомления и запросы самого агента; who — имя программы для слов отказа. Строка вывода — кусок держателя
 *  с номером: разбор строки идёт сразу, в отводе, и всё, что строка породила, шаг называет её номером. on.line — до разбора строки
 *  (false — кусок пришёл повторно и разбору не подлежит), on.done — после него. */
export function connect(hold: Hold, who: string, on: {
  note(method: string, params: any): void; ask(method: string, params: any, unit: number): Promise<unknown>; orphan(reply: { id?: unknown; result?: any; error?: { message?: unknown } }): void;
  line(unit: number, asks: boolean): boolean; done(unit: number): void;
  /** ответ на запрос агента из куска unit уходит строкой ввода seq — до отправки */
  answer(unit: number, seq: number): void;
  /** строка с сообщением ввода id уходит под номером seq — до отправки */
  mark(id: string, seq: number): void;
}) {
  /** ответ на запрос: обещанием — тому, кто ждёт вне разбора строки, или сразу, в разборе строки (now): его записи несут номер куска */
  const waits = new Map<string, { done(v: any): void; fail(e: Error): void }>();
  // номера запросов — со своей меткой соединения: процесс, переживший подмену Host, ещё ответит на запрос прежнего Host, и его номер
  // не должен совпасть с ждущим запросом нынешнего. Строковые номера agy возвращает как есть (опыт 3 дек. 2026, agy 1.5.22)
  const mark = randomUUID().slice(0, 8);
  let n = 0;
  /** строки ввода по порядку записи: кусок запроса агента, на который строка отвечает, или сообщение ввода, которое она несёт, — либо
   *  ничего. Шлюз держателя идёт тем же порядком */
  const outbox: Array<number | string | undefined> = [];
  const send = (m: unknown, of?: number | string) => {
    outbox.push(of);
    hold.stdin.write(JSON.stringify(m) + "\n");
  };
  hold.gate = async (seq) => {
    const of = outbox.shift();
    if (typeof of === "number") on.answer(of, seq);
    else if (of !== undefined) on.mark(of, seq);
  };
  hold.onUnit = (seq, bytes) => {
    let m: any;
    try {
      m = JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8"));
    } catch {
      m = undefined;
    }
    const asks = !!m?.method && m.id !== undefined;
    if (on.line(seq, asks) && m) {
      if (asks) void on.ask(m.method, m.params, seq).then((result) => send({ jsonrpc: "2.0", id: m.id, result }, seq), (e: Error) => send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: e.message } }, seq));
      else if (m.method) on.note(m.method, m.params);
      else if (waits.has(m.id)) {
        const w = waits.get(m.id)!;
        waits.delete(m.id);
        if (m.error) w.fail(new Error(String(m.error.message ?? `ошибка ${who}`)));
        else w.done(m.result);
        // ответ на запрос прежнего Host: процесс пережил его подмену посреди хода
      } else if (m.result || m.error) on.orphan(m);
    }
    on.done(seq);
    // строку разобрал отвод: в stdout она не идёт
    return false;
  };
  // процесса больше нет — ждать ответа некому
  void hold.exited.then(() => { for (const w of waits.values()) w.fail(new Error(`процесс ${who} вышел`)); waits.clear(); });
  const ask = (method: string, params: unknown, w: { done(v: any): void; fail(e: Error): void }, input?: string) => { const id = `${mark}:${++n}`; waits.set(id, w); send({ jsonrpc: "2.0", id, method, params }, input); return id; };
  return {
    /** Запрос с ответом. limit — срок ответа по часам ядра: не ответил — отказ словами; поздний ответ уже никто не ждёт. Без срока запрос
     *  ждёт ответа или выхода процесса: так идут запросы, чей срок держит их хозяин. */
    call: (method: string, params: unknown, limit?: { ms: number; timer: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void } }) =>
      new Promise<any>((done, fail) => {
        if (!limit) return ask(method, params, { done, fail });
        const id = `${mark}:${n + 1}`;
        const late = limit.timer.setTimeout(() => (waits.delete(id), fail(new Error(`${who} не ответил на ${method} за ${limit.ms / 1000} с`))), limit.ms);
        ask(method, params, { done: (v) => (limit.timer.clearTimeout(late), done(v)), fail: (e) => (limit.timer.clearTimeout(late), fail(e)) });
      }),
    /** запрос, чей ответ разбирается сразу, в разборе его строки; input — сообщение ввода, которое запрос несёт. Отдаёт номер запроса */
    now: ask,
    note: (method: string, params: unknown) => send({ jsonrpc: "2.0", method, params }),
  };
}
