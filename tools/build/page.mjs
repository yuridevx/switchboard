// Сборка страницы (tools/build/out.mjs): адрес флота — адрес самой страницы.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pageDir } from "./out.mjs";

export function buildPage(root) {
  // vite не пускает вторую сборку того же проекта рядом; у коробок папка вывода своя, и две из одной рабочей копии друг другу не мешают
  const own = process.env.SB2_OUT ? ["--bypass-lock"] : [];
  const r = spawnSync("npx", ["vite", "build", "--emptyOutDir", ...own, "--outDir", `"${pageDir(root)}"`], { cwd: path.join(root, "web"), shell: true, env: { ...process.env, VITE_FLEET: "origin" }, stdio: ["ignore", "ignore", "inherit"] });
  if (r.status !== 0) throw new Error(`страница не собралась: vite build вышел с кодом ${r.status}`);
}
