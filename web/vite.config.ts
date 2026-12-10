import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { CONTRACT_URL, contractData } from "./src/mock/contract-data.ts";

/** Данные страницы «API» мока — из договора в коде: разработке отдаёт сервер, сборке — файл в dist. Снимка в git нет. */
const mockContract = (): Plugin => ({
  name: "sb-mock-contract",
  configureServer(server) {
    server.middlewares.use(CONTRACT_URL, (_req, res) => { res.setHeader("content-type", "application/json"); res.end(contractData()); });
  },
  generateBundle() { this.emitFile({ type: "asset", fileName: CONTRACT_URL.slice(1), source: contractData() }); },
});

export default defineConfig({
  plugins: [react(), mockContract()],
  server: { port: 4820, strictPort: true },
  build: { outDir: "dist", sourcemap: true, chunkSizeWarningLimit: 900 },
});
