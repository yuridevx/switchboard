import { chromium } from "playwright-core";
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome" }), out = process.env.OUT;
for (const [n, w, h] of [["wide", 1280, 800], ["phone", 390, 844]]) { const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 }); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
  for (const [k, u] of [["rest", "/work/shop-deploy@server"], ["busy", "/work/bench@server"], ...(n === "phone" ? [["list", "/work"]] : [])]) { await p.goto(process.env.BASE + "?mock&still#" + u); await p.waitForTimeout(2500); await p.screenshot({ path: `${out}/${n}-${k}.png` }); }
  console.log(n, errs.slice(0, 3)); }
await b.close();
