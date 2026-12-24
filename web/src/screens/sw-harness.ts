/// <reference types="node" />
// Сервис-воркер в поддельной среде для тестов: что показал, что открыл, какие хранилища устройства держит.
import fs from "node:fs";
import path from "node:path";

export function worker(windows: Array<{ url: string }> = [], stores: string[] = []) {
  const shown: Array<{ title: string; o: any }> = [], opened: string[] = [], on: Record<string, Array<(e: any) => void>> = {};
  const idb = { deleteDatabase: (name: string) => void (stores.includes(name) && stores.splice(stores.indexOf(name), 1)) };
  const self = {
    addEventListener: (t: string, fn: (e: any) => void) => (on[t] ??= []).push(fn), skipWaiting() {}, location: { origin: "https://fleet.example" },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (u: string) => void opened.push(u) },
    registration: { showNotification: async (title: string, o: any) => void shown.push({ title, o }) },
  };
  new Function("self", "indexedDB", fs.readFileSync(path.resolve(process.cwd(), "public/sw.js"), "utf8"))(self, idb);
  const fire = async (t: string, e: any = {}) => { const waits: Promise<unknown>[] = []; for (const fn of on[t]) fn({ ...e, waitUntil: (x: Promise<unknown>) => waits.push(x) }); await Promise.all(waits); };
  return { shown, opened, stores, fire };
}
