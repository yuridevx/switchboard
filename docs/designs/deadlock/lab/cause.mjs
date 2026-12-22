const DIR = `${process.env.LAB_DIR}/`;
import {TURNS,projAt,union,T,byT,PR,I,iso,H,M,NOW} from "./model.mjs";
import {openLinks,LK} from "./links.mjs";
import {L} from "./a0.mjs";import fs from "node:fs";
const HE=L("hostev.jsonl");for(const x of HE)x.ts=+x.ts;const HS={};for(const x of HE)if(x.s)(HS[x.s]??=[]).push(x);
// serial → позывной по take
const CS={};for(const e of T)if(e.kind==="take"&&e.holder)CS[e.holder]=e.by;
export const sessState=(s,t)=>{if(!s)return "?";let st="idle",human=false;for(const x of HS[s]??[]){if(x.ts>t)break;if(x.msg==="stop")st="stopped";else if(x.msg==="remove")st="removed";else if(x.msg==="launch"||x.msg==="open")st="idle";else if(x.msg==="session_failed")st="failed";if(x.msg==="update"&&/"human"/.test(x.d)){human=!/"dropped":\[[^\]]*"human"/.test(x.d);}}
 for(const [a,b] of TURNS[s]??[])if(a<=t&&t<b)return human?"busy+human":"busy";
 return human&&st==="idle"?"human":st;};
const PAUSE={pmxq09a4q:[["2026-12-16T17:09:03Z","2026-12-18T12:08:24Z"]],pmxmd4wm6:[["2026-12-18T00:53:58Z","2026-12-20T03:16:56Z"]]};
export const paused=(p,t)=>(PAUSE[p]??[]).some(([a,b])=>Date.parse(a)<=t&&t<Date.parse(b));
const HUM=/owner|влад|yurii|human|user|слов|unfreeze|приём|accept/i;
export const stateAt=(t,at)=>{let s=null;for(const e of byT[t]??[]){if(e.ts<=at)s=e;else break;}return s;};
export const holderAt=(t,at)=>{let h=null;for(const e of byT[t]??[]){if(e.ts>at)break;if(e.holder)h=e.holder;if(e.state!=="taken")h=null;}return h;};
export function root(t,at,seen=new Set()){
 if(seen.has(t))return {c:"кольцо",at:t};seen.add(t);
 const s=stateAt(t,at);if(!s||s.state==="closed")return {c:"закрыт",at:t};
 const EV={pmx6r0757:['check:recorded','check:after'],pmxmd4wm6:['check:after']};const ls=openLinks(t,at).filter(k=>k.kind!=='check'||(EV[byT[t][0].project]??[]).includes(k.l));const chk=openLinks(t,at).some(k=>k.kind==='check');
 if(ls.length){ls.sort((a,b)=>(b.done??1e15)-(a.done??1e15));const k=ls[0];
  if(k.kind==="ticket"){const r=root(k.l,at,seen);return r;}
  if(k.kind==="term")return {c:"срок",at:t,l:k.l,done:k.done};
  if(k.kind==="number"||k.kind==="check"){const ev=byT[t].filter(e=>e.ts<=at);const took=ev.some(e=>e.kind==="take"),m=ev.some(e=>e.word==="merged")||(LK[t]??[]).some(x=>x.kind==="pr"&&x.done<=at);return {c:(k.kind==="number"?"число":"проверка по расписанию")+": "+(s.state==="free"?(took?"отдан, никто не чинит":"никто не брал"):m?"правка слита, ждёт замера":"взят, правки ещё нет"),at:t,l:k.l};}
  if(k.kind==="pr")return {c:"запрос",at:t,l:k.l,done:k.done};
  return {c:s.board==="human"||HUM.test(k.l)?"человек (меткой)":k.done?"событие, пришло":"событие, не пришло",at:t,l:k.l,done:k.done};}
 if(s.board==="human")return {c:"человек (доска)",at:t};
 if(s.state==="free")return {c:"свободен, не берут",at:t,l:chk?"с проверкой":""};
 const h=CS[holderAt(t,at)]??holderAt(t,at);const st=h?.startsWith("~")?"человек":sessState(h,at);
 return {c:h?.startsWith("~")?"человек (держит)":"держат, ничего не ждёт: "+st,at:t,h};}
export const projects={pmx6r0757:"sbdev",poe2:"POE2",pmxkjg7z5:"Бренд",pmxlmdkn2:"GameOn",pmxmd4wm6:"poe2-act",pmxq09a4q:"SlotGEN"};
export const openAt=(p,at)=>Object.keys(byT).filter(t=>byT[t][0].project===p).filter(t=>{const s=stateAt(t,at);return s&&s.state!=="closed";});
// первый ввод после простоя
const INS=I.slice().sort((a,b)=>a.ts-b.ts);
const kindOf=(i)=>{if(!i)return "—";if(/^~|~/.test(i.f)&&!i.k)return "человек";if(i.k==="wake"){const x=i.x;return /держишь/.test(x)&&!/новый на|свободный/.test(x)?"такт: держишь":/просила разбудить/.test(x)?"свой срок":/стук от/.test(x)?"стук":/запрос /.test(x)?"запрос":/вне цели|цел/.test(x)?"число":"новое на досках";}return i.k||(i.f?`от ${i.f}`:"?");};
export function episodes(p,min=60){const iv=[];for(const [s,ts] of Object.entries(TURNS))for(const t of ts)if(projAt(s,t[0])===p)iv.push([...t]);const u=union(iv);const f=Math.min(...T.filter(e=>e.project===p).map(e=>e.ts));const out=[];
 for(let i=0;i<u.length;i++){const a=u[i][1],b=u[i+1]?.[0]??NOW;if(a<f||b-a<min*M)continue;const o=openAt(p,a+1);if(!o.length)continue;
  const first=INS.find(x=>x.ts>=b-2*M&&x.ts<=b+3*M&&projAt(x.s,x.ts)===p);
  out.push({p,a,b,h:(b-a)/H,o,first:kindOf(first),fs:first});}
 return out;}
if(process.argv[1].endsWith("cause.mjs")){
 const tot={},byC={};let all=[];
 for(const p of Object.keys(projects)){const E=episodes(p);let h=0;const c={};const cT={};
  for(const e of E){h+=e.h;e.r=e.o.map(t=>root(t,e.a+1));e.pause=paused(p,e.a+36e5);const n=e.r.length;for(const r of e.r){c[r.c]=(c[r.c]??0)+e.h;cT[r.c]=(cT[r.c]??new Set()).add(r.at);}all.push(e);}
  const th=Object.values(c).reduce((x,y)=>x+y,0);
  console.log("\n==",projects[p],"эпизодов",E.length,"часов",h.toFixed(0),"тикето-часов",th.toFixed(0));
  for(const [k,v] of Object.entries(c).sort((a,b)=>b[1]-a[1]))console.log("  ",(100*v/th).toFixed(0).padStart(3)+"%",k,"корней",cT[k].size);
  const en={};for(const e of E)en[e.first]=(en[e.first]??0)+1;console.log("  кончил:",en);
 }
 fs.writeFileSync(DIR+"episodes.json",JSON.stringify(all.map(e=>({...e,fs:e.fs&&{s:e.fs.s,k:e.fs.k,f:e.fs.f,x:e.fs.x?.slice(0,200)}}))));
}
