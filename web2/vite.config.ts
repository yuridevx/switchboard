// Вторая страница флота. Разработка на живом флоте: SB2_BASE=<адрес флота> npx vite — запросы и сокеты уходят туда.
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const base = process.env.SB2_BASE;
const to = { target: base, changeOrigin: true, ws: true };
export default defineConfig({
  plugins: [react()],
  server: { port: 4840, strictPort: true, ...(base ? { proxy: { "/call": to, "/f/": to, "/m/": to } } : {}) },
  build: { outDir: "dist", sourcemap: true },
});
