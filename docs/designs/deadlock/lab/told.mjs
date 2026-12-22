import {T,byT,H,M,iso,NOW,I,projAt,TURNS} from "./model.mjs";import {L} from "./a0.mjs";import {projects,root,stateAt,sessState} from "./cause.mjs";import {openLinks} from "./links.mjs";
// ввод wake целиком (в ins обрезан до 700) — берём журнал побудок (1500)
const W=L("mentions.jsonl").map(e=>({ts:+e.ts,worker:e.w,t:new Set(e.t)}));
const live={poe2:Date.parse("2026-12-13T00:43Z"),pmxq09a4q:Date.parse("2026-12-19T17:40Z")};
// свободные без ожиданий или с одним числом, лежат ≥24ч: сколько раз их назвали и простаивал ли работник
const rows=[];
for(const [t,a] of Object.entries(byT)){const p=a[0].project;if(!projects[p])continue;const E=live[p]??NOW;
 for(let i=0;i<a.length;i++){const e=a[i];if(e.state!=="free"||e.board==="human"||e.ts>E)continue;const nx=Math.min(a[i+1]?.ts??E,E);if((nx-e.ts)/H<24)continue;if(p==="pmxmd4wm6"&&e.ts<Date.parse("2026-12-20T04:16Z")&&nx>Date.parse("2026-12-18T01:12Z")&&(nx-e.ts)/H<75)continue;
  const r=root(t,e.ts+24*H);if(r.at!==t||!/^свободен|никто/.test(r.c)&&!/^число: отдан/.test(r.c))continue;
  const said=W.filter(w=>w.ts>=e.ts-5000&&w.ts<nx-1000&&w.t.has(t));
  rows.push({p:projects[p],t,b:e.board,h:((nx-e.ts)/H).toFixed(0),c:r.c,said:said.length,who:[...new Set(said.map(w=>w.worker.split("@")[0]))].join(","),last:said.length?((said.at(-1).ts-e.ts)/H).toFixed(1):"",end:a[i+1]?a[i+1].kind+" "+a[i+1].by.split("@")[0]:"висит"});}}
console.log(rows.length,"сказано 0:",rows.filter(r=>!r.said).length,"1–2:",rows.filter(r=>r.said>0&&r.said<3).length,">2",rows.filter(r=>r.said>2).length);const l=rows.filter(r=>r.said).map(r=>+r.last).sort((a,b)=>a-b);console.log("последний раз сказано через, ч: p50",l[l.length>>1],"p75",l[Math.floor(l.length*.75)],"p90",l[Math.floor(l.length*.9)]);const hs=rows.map(r=>+r.h).sort((a,b)=>a-b);console.log("лежат p50",hs[hs.length>>1],"p90",hs[Math.floor(hs.length*.9)],"висит",rows.filter(r=>r.end==="висит").length);
