const DIR = `${process.env.LAB_DIR}/`;
import {L} from "./a0.mjs";import fs from "node:fs";
import {T,byT} from "./model.mjs";
const C=JSON.parse(fs.readFileSync(DIR+"calls.json"));const RES=new Map();for(const r of L("res.jsonl"))RES.set(r.id,r.x);
export const LK={}; // ticket -> [{l,add,rm}]
export const KN=[];
const norm=l=>{const m=/^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/pull\/(\d+)/.exec(l);return m?`${m[1]}#${m[2]}`:l;};
let posts=0,got=0,bad=0;
for(const c of C){const x=RES.get(c.id)??"";let i=c.i;if(typeof i==="string"){try{i=JSON.parse(i)}catch{continue}}
 if(c.tool==="role_knock"){KN.push({ts:c.ts,s:c.s,...i,ok:/"(at|to)":/.test(x)});continue;}
 if(c.tool!=="board_do")continue;
 if(/no_fact|not_yours|bad_input|замыкает кольцо|"closed"|changed: /.test(x)&&!/"state"/.test(x)){bad++;continue;}
 let t=i.ticket;if(i.do==="post"){posts++;t=/"id":"([\w-]+-w\d+)"/.exec(x)?.[1];if(t)got++;}
 if(!t)continue;let ls=i.links;if(typeof ls==="string"){try{ls=JSON.parse(ls)}catch{ls=[ls]}}
 let un=i.unlink;if(typeof un==="string"){try{un=JSON.parse(un)}catch{un=[un]}}
 for(const l of ls??[])(LK[t]??=[]).push({l:norm(String(l)),add:c.ts});
 for(const l of un??[])for(const k of LK[t]??[])if(k.l===norm(String(l))&&!k.rm)k.rm=c.ts;
 if(i.do==="merge"&&i.into)for(const k of LK[t]??[])if(!k.rm&&k.l!==i.into)(LK[i.into]??=[]).push({l:k.l,add:c.ts});
}
// ключи числа: пост книги
for(const a of Object.values(byT)){const k=a.find(e=>e.key)?.key;if(k?.startsWith("number:"))(LK[a[0].ticket]??=[]).push({l:k,add:a[0].ts});}
// исходы ссылок
const F={};for(const e of T)if(e.link)(F[e.ticket+" "+norm(e.link)]??=[]).push(e);
export const closedAt={};for(const [t,a] of Object.entries(byT)){const e=a.at(-1);if(e.state==="closed")closedAt[t]=e.ts;}
for(const [t,ks] of Object.entries(LK))for(const k of ks){
  const f=(F[t+" "+k.l]??[]).filter(e=>e.ts>=k.add-1000);
  if(/^[\w.-]+\/[\w.-]+#\d+$/.test(k.l)){const e=f.find(e=>e.word);k.done=e?.ts;k.kind="pr";}
  else if(k.l.startsWith("wait:")){k.kind=/^wait:срок-/.test(k.l)?"term":"wait";k.done=f[0]?.ts;}
  else if(/-w\d+$/.test(k.l)){k.kind="ticket";k.done=closedAt[k.l];}
  else if(k.l.startsWith("number:"))k.kind="number";else if(k.l.startsWith("check:"))k.kind="check";else k.kind="ref";
}
// сроки: стук себе с тикетом — ссылка срока видна только событием
for(const e of T)if(e.link?.startsWith("wait:срок-")){const n=/k([a-z0-9]+)$/.exec(e.link);const kn=KN.filter(k=>k.ticket===e.ticket&&k.in&&k.ts<e.ts);const last=kn.at(-1);if(!(LK[e.ticket]??[]).some(k=>k.l===e.link))(LK[e.ticket]??=[]).push({l:e.link,add:last?.ts??e.ts-36e5,done:e.ts,kind:"term"});}
export const openLinks=(t,at)=>{const o=new Map();for(const k of LK[t]??[])if(k.add<=at&&!(k.rm<=at)&&!(k.done<=at)&&k.kind!=="ref")o.set(k.l,k);return [...o.values()];};
if(process.argv[1].endsWith("links.mjs")){console.log({posts,got,bad});
 // сверка с waits
 let eq=0,ne=0,more=0,less=0;for(const e of T)if(e.ts>Date.parse("2026-12-13")&&e.state!=="closed"){const n=openLinks(e.ticket,e.ts+500).filter(k=>k.kind!=="check").length,w=e.waits??0;if(n===w)eq++;else if(n>w)more++;else less++;}
 console.log({eq,more,less});}
