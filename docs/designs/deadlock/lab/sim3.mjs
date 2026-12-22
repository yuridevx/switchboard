const DIR = `${process.env.LAB_DIR}/`;
import {T,byT,H,M,iso,NOW,TURNS,projAt,union} from "./model.mjs";import {openLinks,LK} from "./links.mjs";import {projects,stateAt,holderAt,paused} from "./cause.mjs";
import fs from "node:fs";
const D=24*H;const live={poe2:Date.parse("2026-12-13T00:38Z"),pmxq09a4q:Date.parse("2026-12-19T17:40Z")};
const EV={pmx6r0757:["check:recorded","check:after"],pmxmd4wm6:["check:after"]};
const CS={};for(const e of T)if(e.kind==="take"&&e.holder)CS[e.holder]=e.by;
const moved=(t,at)=>{let m=0;for(const e of byT[t]){if(e.ts>at)break;if(e.kind!=="repeat")m=e.ts;}return m;};
const U={};for(const p of Object.keys(projects)){const iv=[];for(const [s,ts] of Object.entries(TURNS))for(const t of ts)if(projAt(s,t[0])===p)iv.push([...t]);U[p]=union(iv);}
const silent=(p,at)=>{let last=0;for(const [a,b] of U[p]){if(a>at)break;if(b>at)return 0;last=b;}return at-last;};
const busy=(s,at)=>(TURNS[s]??[]).some(([a,b])=>a<=at&&at<b);
const S=Date.parse("2026-12-11T12:00Z"),STEP=10*M;
const told={},per={};const SAY=[];
const O=Object.keys(byT).filter(t=>projects[byT[t][0].project]);
for(let at=S;at<NOW;at+=STEP){for(const p of Object.keys(projects)){if(at>(live[p]??NOW)||paused(p,at))continue;
  const op=O.filter(t=>byT[t][0].project===p&&byT[t][0].ts<=at).filter(t=>{const s=stateAt(t,at);return s&&s.state!=="closed";});const set=new Set(op);
  const w=new Map(op.map(t=>[t,openLinks(t,at).filter(k=>k.kind==="ticket"?set.has(k.l):k.kind==="pr"||k.kind==="term"||k.kind==="check"&&(EV[p]??[]).includes(k.l))]));
  const beh={};for(const [t,ls] of w)for(const k of ls)if(k.kind==="ticket")(beh[k.l]??=[]).push(t);
  const q=silent(p,at)>=H;
  for(const t of op){const ls=w.get(t);if(ls.some(k=>k.kind==="ticket"||k.kind==="term"))continue;const s=stateAt(t,at),m=moved(t,at),age=at-m;const h=CS[holderAt(t,at)];
   const now=!ls.length&&s.board!=="human";if(s.state==="taken"&&h&&busy(h,at))continue;
   const lim=now&&(beh[t]?.length||q)?H:D;if(age<lim)continue;const k=1+Math.floor(age/D);const o=told[t];if(o&&o.m===m&&o.k>=k)continue;
   told[t]={m,k:age<D?1:k};
   const who=s.board==="human"?"человек":s.state==="taken"&&k<=2&&!(o&&o.m===m)?"держатель":"хозяин";SAY.push({at,p,t,who,to:who==="держатель"?h:who==="человек"?"~":p+"/"+s.board,age:age/H,beh:beh[t]?.length??0,q});}}}
for(const x of SAY){const d=per[new Date(x.at).toISOString().slice(0,10)]??={строк:0,побудок:new Set(),пушей:new Set()};if(x.who==="человек")d.пушей.add(x.p);else{d.строк++;d.побудок.add(x.to+Math.floor(x.at/STEP));}}
console.table(Object.fromEntries(Object.entries(per).map(([k,o])=>[k,{строк:o.строк,побудок:o.побудок.size,пушей:o.пушей.size}])));
fs.writeFileSync(DIR+"say.json",JSON.stringify(SAY));
console.log("случай 62",SAY.filter(x=>x.t==="pmxmd4wm6-w2230").map(x=>[iso(x.at),x.who,x.beh]));
// по найденным остановкам (без паузы): когда сказано
