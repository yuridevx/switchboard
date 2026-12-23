// Провод страницы: настоящий адрес флота или мок. Экраны разницы не знают.
import { type Api, CallError, createApi, httpTransport, type InputOf, type OutputOf, redeem, type RequestDef, type Transport } from "@sb/protocol";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "./toast.ts";

const KEY = "sb2.key";
/** Сборка для флота (VITE_FLEET=origin) ходит на адрес самой страницы; без него страница живёт на моке. */
export const isMock = import.meta.env.VITE_FLEET !== "origin";
export const pass = {
  get: () => localStorage.getItem(KEY) ?? "",
  set: (k: string) => localStorage.setItem(KEY, k),
  clear: () => localStorage.removeItem(KEY),
};

export let api: Api;
export async function connect(): Promise<void> {
  const wire: Transport = isMock ? (await import("./mock/wire.ts")).mockWire() : httpTransport({ base: location.origin, key: pass.get() });
  api = createApi(wire);
}

/** Приглашение: сама строка «флот:номер:секрет» или ссылка с #invite=… */
export async function enter(text: string): Promise<void> {
  const invite = decodeURIComponent(/invite=([^&\s]+)/.exec(text)?.[1] ?? text.trim());
  pass.set((await api.call(redeem, { invite })).key);
  await connect();
}

const SAY: Record<string, string> = {
  offline: "Нет связи", forbidden: "Нет права", stopped: "Сессия остановлена", timeout: "Флот не ответил вовремя", taken: "Уже взято другим",
  bad_key: "Пропуск не принят", revoked: "Пропуск отозван", bad_invite: "Приглашение не принято", bad_input: "Не принято", already_answered: "На вопрос уже ответили",
  unknown_question: "Вопрос уже снят", no_account: "Нет годного аккаунта", not_supported: "Харнес сессии этого не умеет", no_dir: "Такой папки нет", no_file: "Файла в хранилище нет",
};
export const sayError = (e: unknown): string => (e instanceof CallError ? [SAY[e.word] ?? e.word, e.why].filter(Boolean).join(": ") : e instanceof Error ? e.message : String(e));

/** Действие человека: отказ — словами на экране, ответа тогда нет. */
export async function act<D extends RequestDef<any, any>>(def: D, input: InputOf<D>, done?: string): Promise<OutputOf<D> | undefined> {
  try {
    const r = await api.call(def, input);
    if (done) toast(done);
    return r;
  } catch (e) {
    toast(sayError(e), true);
    return undefined;
  }
}

/* ===== Чтения ===== */

type Read<T> = { data?: T; error?: string };
type Entry = { value: Read<unknown>; at: number; run: () => Promise<void> };
const reads = new Map<string, Entry>(), readers = new Set<() => void>();
const FRESH = 60_000;
function entry(id: string, def: RequestDef<any, any>, input: unknown): Entry {
  const was = reads.get(id);
  if (was) return was;
  const made: Entry = { value: {}, at: 0, run: async () => {
    made.at = Date.now();
    made.value = await api.call(def, input).then((data) => ({ data }), (e) => ({ ...made.value, error: sayError(e) }));
    readers.forEach((f) => f());
  } };
  reads.set(id, made);
  return made;
}

/** Чтения с общей копией: один ответ на всех читателей. Своего кадра у досок и окон лимита нет: копия старше минуты перечитывается, когда
 *  экран открыт снова или окно получило фокус; после своего действия её обновляет again. */
export function useReads<D extends RequestDef<any, any>>(def: D, inputs: Array<InputOf<D>>): Array<Read<OutputOf<D>>> {
  // чтение названо своим id: новый объект с теми же полями его не меняет
  const ids = inputs.map((x) => def.name + JSON.stringify(x)), named = ids.join();
  const [, tick] = useState(0);
  const renew = useEffectEvent(() => ids.forEach((id, i) => { const e = entry(id, def, inputs[i]); if (Date.now() - e.at > FRESH) void e.run(); }));
  useEffect(() => {
    const bump = () => tick((n) => n + 1), look = () => renew();
    readers.add(bump);
    look();
    window.addEventListener("focus", look);
    return () => (readers.delete(bump), window.removeEventListener("focus", look));
  }, [named]);
  return ids.map((id) => (reads.get(id)?.value ?? {}) as Read<OutputOf<D>>);
}
export const useRead = <D extends RequestDef<any, any>>(def: D, input: InputOf<D> | null): Read<OutputOf<D>> => useReads(def, input ? [input] : [])[0] ?? {};

/** Перечитать всё, что спрашивали этим запросом. */
export const again = (...defs: Array<RequestDef<any, any>>) => reads.forEach((r, id) => defs.some((d) => id.startsWith(d.name + "{")) && void r.run());
