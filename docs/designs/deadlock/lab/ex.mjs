const DIR = `${process.env.LAB_DIR}/`;
import {L} from "./a0.mjs";import fs from "node:fs";
const R=L("bd.jsonl");const c={},out=[];const ids=new Set();
for(const r of R){let ps;try{ps=JSON.parse(r.p)}catch{continue}
 for(const p of ps){if(p.t!=="call")continue;const n=/(board_do|role_knock|session_now)$/.exec(p.tool);if(!n)continue;c[p.tool]=(c[p.tool]??0)+1;out.push({s:r.s,ts:+r.ts,tool:n[1],id:p.id,i:p.input});ids.add(p.id);}}
console.log(c,out.length);fs.writeFileSync(DIR+"calls.json",JSON.stringify(out));
fs.writeFileSync(DIR+"ids.txt",[...ids].join("\n"));
