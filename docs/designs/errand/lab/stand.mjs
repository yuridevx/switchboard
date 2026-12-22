import fs from "node:fs";
const L=f=>fs.readFileSync(f,"utf8").split("\n").filter(Boolean).map(JSON.parse);
const T=L("tickets.jsonl"),E=L("ends.jsonl"),I=L("ins.jsonl"),R=L("reports.jsonl"),RM=L("removes.jsonl"),W=L("wakes.jsonl");
for(const a of [T,E,I,R,RM,W])for(const x of a)x.ts=+x.ts;
const now=Date.now(),D14=now-14*864e5;const H=36e5;
const by={};for(const e of T)(by[e.t]??=[]).push(e);
// интервалы «взят, ничего не ждёт» по держателю
const hold={};const stale=[];
for(const [t,ev] of Object.entries(by)){let who="";for(let i=0;i<ev.length;i++){const e=ev[i];if(e.kind==="take")who=e.b;if(e.st!=="taken")continue;const to=ev[i+1]?.ts??now;if(to<D14)continue;(hold[who]??=[]).push({t,a:e.ts,b:to,w:+e.w,p:e.p});}}
const EN={};for(const e of E)(EN[e.s]??=[]).push(e.ts);
// концы ходов с тикетом в руках
let ends=0,withT=0,withBare=0;const perT={};
for(const [s,ts] of Object.entries(EN)){const h=(hold[s]??[]);for(const x of ts){ends++;const own=h.filter(k=>k.a<=x&&x<k.b);if(own.length)withT++;const bare=own.filter(k=>!k.w);if(bare.length){withBare++;for(const k of bare)perT[k.t]=(perT[k.t]??0)+1}}}
console.log({ends,withTicket:withT,withBareTicket:withBare,tickets:Object.keys(perT).length});
// держат, ничего не ждёт, держатель стоит: от последнего конца хода держателя до следующего события его (ввод)
const IN={};for(const e of I)(IN[e.s]??=[]).push(e.ts);
const gaps=[];
for(const [s,h] of Object.entries(hold)){const en=EN[s]??[],inn=IN[s]??[];for(let i=0;i<en.length;i++){const x=en[i];const nx=inn.find(q=>q>x)??now;const own=h.filter(k=>k.a<=x&&x<k.b&&!k.w);for(const k of own){const end=Math.min(nx,k.b);const g=(end-x)/H;if(g>=1)gaps.push({s,t:k.t,p:k.p,g,x});}}}
const bp={};for(const g of gaps){const o=(bp[g.p]??={n:0,h:0,t:new Set(),h6:0});o.n++;o.h+=g.g;o.t.add(g.t);if(g.g>6)o.h6++}
console.log("простой держателя >1ч с тикетом без ожиданий");for(const [p,o] of Object.entries(bp))console.log(p,o.n,"раз",o.t.size,"тикетов",Math.round(o.h),"ч",">6ч:",o.h6);
gaps.sort((a,b)=>b.g-a.g);console.log(gaps.slice(0,8).map(g=>`${g.s} ${g.t} ${g.g.toFixed(0)}ч ${new Date(g.x).toISOString()}`).join("\n"));
// дочери: последний итог open и больше ничего
const last={};for(const r of R)last[r.s]=r;const open=Object.values(last).filter(r=>+r.open);const rem=new Set(RM.map(r=>r.s));
console.log("дочерей с итогом",Object.keys(last).length,"последний итог — «ещё не сдано»",open.length);
// после «сданного» итога родитель в ближайшие 6 ч сделал ход?
let noTurn=0,parentGone=0;for(const r of R){if(+r.open)continue;const en=EN[r.t]??[];if(!en.some(x=>x>r.ts&&x-r.ts<6*H)){noTurn++;}}
console.log("сданных итогов",R.filter(r=>!+r.open).length,"родитель без хода 6ч",noTurn);
// чередование в тикете
const alt={};for(const [t,ev] of Object.entries(by)){const e=ev.filter(x=>x.ts>D14&&/@/.test(x.b)&&!x.b.startsWith("~")).map(x=>x.b);if(e.length<2)continue;const n=new Set(e).size;let sw=0;for(let i=1;i<e.length;i++)if(e[i]!==e[i-1])sw++;const o=(alt[ev[0].p]??=[]);o.push({n,sw})}
for(const [p,o] of Object.entries(alt)){const m=o.filter(x=>x.n>=2).map(x=>x.sw).sort((a,b)=>a-b);console.log(p,"тикетов с двумя и больше сессиями",m.length,"из",o.length,"смен автора медиана",m[m.length>>1],"p90",m[Math.floor(m.length*.9)],"max",m.at(-1))}
// сообщений о приёмке
const M=I.filter(i=>i.k==="message");const acc=M.filter(m=>/приёмк|приемк|приговор|ревью|принимаю|на проверку/i.test(m.x));console.log("сообщений",M.length,"о приёмке",acc.length,"со ссылкой на тикет",M.filter(m=>/-w\d+|\bw\d+\b/.test(m.x)).length);
