// Запрос к провайдеру компьютеров по HTTP: ключ — у службы ключей в момент вопроса. Молчит — timeout: сделано ли, неизвестно; отказал — provider, его словами.
import { Refusal } from "@sb/protocol";
import type { Env, Outside } from "../../env.ts";
import { cloudKey } from "../keys/contract.ts";

/** Чем драйвер ходит: записи ключей, сеть и дорога к машинам флота. */
export type Net = Pick<Outside, "fetch" | "platform"> & { env: Env; fleet: string };
/** Предел просьбы создать или уничтожить: провайдер отвечает, приняв её, а не когда компьютер встал. */
export const DO_MS = 60_000;

/** key — имя ключа флота; gone — «нет такого» не ошибка: убирать нечего. */
export async function http(c: Net, key: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, ms: number, body?: object, gone = false): Promise<unknown> {
  const value = await cloudKey(c.env, c.fleet, key);
  let r: Response, text: string;
  try {
    r = await c.fetch(url, { method, headers: { authorization: `Bearer ${value}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(ms) });
    text = await r.text();
  } catch (e) {
    throw new Refusal("timeout", `провайдер компьютеров не ответил: ${(e as Error).message}`);
  }
  if (gone && r.status === 404) return {};
  if (!r.ok) throw new Refusal("provider", `провайдер компьютеров отказал, HTTP ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}
