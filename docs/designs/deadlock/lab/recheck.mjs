import {T,byT,H,iso,NOW,TURNS,projAt} from "./model.mjs";import {openLinks} from "./links.mjs";import {projects,root,stateAt} from "./cause.mjs";
// последний ход проекта — дальше проект брошен; конец — минимум
const last={};for(const [s,ts] of Object.entries(TURNS))for(const [a,b] of ts){const p=projAt(s,a);last[p]=Math.max(last[p]??0,b);}
const live={poe2:Date.parse("2026-12-13T00:38Z"),pmxq09a4q:Date.parse("2026-12-19T17:40Z"),pmxlmdkn2:last.pmxlmdkn2};
const PZ={pmxmd4wm6:["2026-12-18T00:53Z","2026-12-20T03:16Z"],pmxq09a4q:["2026-12-16T17:09Z","2026-12-18T12:08Z"]};
const cls=c=>/событие|\(меткой\)/.test(c)?"метка события":/^человек/.test(c)?"вопрос человеку":/^число/.test(c)?"тикет числа":/^проверка/.test(c)?"проверка молчит":/^свободен/.test(c)?"свободен, не берут":/^держат/.test(c)?"держат без ожидания":/кольцо/.test(c)?"кольцо":"прочее";
const g={},gp={},R={};let n=0;
for(const [t,a] of Object.entries(byT)){const p=a[0].project;if(!projects[p]||p==="poe2")continue;const E=Math.min(live[p]??NOW,NOW);
 for(let i=0;i<a.length;i++){const e=a[i];if(e.state==="closed")continue;const nx=Math.min(a[i+1]?.ts??E,E);if(nx-e.ts<24*H)continue;const z=PZ[p]?.map(Date.parse);if(z&&e.ts<z[1]&&nx>z[0])continue;
  const r=root(t,e.ts+24*H),c=cls(r.c),h=(nx-e.ts)/H;n++;const o=g[c]??={n:0,h:0};o.n++;o.h+=h;(gp[c]??={})[projects[p]]=Math.round(((gp[c][projects[p]]??0)+h));(R[c]??={});(R[c][r.at]??=[]).push([e.ts,nx]);}}
const un=v=>{v.sort((a,b)=>a[0]-b[0]);let s=0,e=0;for(const [a,b] of v){if(b<=e)continue;s+=b-Math.max(a,e);e=b;}return s/H;};
const th=Object.values(g).reduce((a,o)=>a+o.h,0);let tr=0;const rh={};for(const [c,o] of Object.entries(R)){rh[c]=[Object.keys(o).length,Object.values(o).reduce((s,v)=>s+un(v),0)];tr+=rh[c][1];}
console.log("остановок",n,"ч",Math.round(th),"корней-ч",Math.round(tr));
for(const [c,o] of Object.entries(g).sort((a,b)=>b[1].h-a[1].h))console.log(c,o.n,(100*o.h/th).toFixed(0)+"%","| корней",rh[c][0],"ч",rh[c][1].toFixed(0),(100*rh[c][1]/tr).toFixed(0)+"%",JSON.stringify(gp[c]));
// чем были метки
const m={};for(const [k,v] of Object.entries(R["метка события"]))for(const x of openLinks(k,v[0][0]+24*H))if(x.kind==="wait")(m[x.l]??=new Set()).add(k);
const kind=l=>/owner|влад|human|yurii|слов|unfreez/i.test(l)?"слово владельца":/date|срок/.test(l)?"дата":/exposure|live|visit|play|heroes|recap|frontier|act\d|farm|day|week|full-lists|after-prod|attempt|changes|pairs|cases/.test(l)?"набрать данных":/red-again/.test(l)?"не повторится ли":/review|judge|audit|eyes|verdict|council|close|lead|cto|resume/.test(l)?"другая сессия":"прочее условие";
const mk={};for(const l of Object.keys(m))(mk[kind(l)]??=[]).push(l);for(const [k,v] of Object.entries(mk))console.log(k,v.length,v.slice(0,40).join(" "));
