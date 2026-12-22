import {L} from "./a0.mjs";
export const M=6e4,H=36e5;
export const NOW=Date.now();
export const A=L("act.jsonl"),E=L("ends.jsonl"),I=L("ins.jsonl");
for(const a of [E,I])for(const x of a)x.ts=+x.ts;
// проект сессии по времени
export const PR={};for(const r of A)if(r.p){const a=PR[r.s]??=[];if(!a.length||a.at(-1)[1]!==r.p)a.push([+r.m*M,r.p]);}
export const projAt=(s,t)=>{const a=PR[s];if(!a)return "";let p=a[0][1];for(const [m,q] of a)if(m<=t)p=q;return p;};
const EN={};for(const e of E)(EN[e.s]??=[]).push(e.ts);
const AC={};for(const r of A)(AC[r.s]??=[]).push(+r.m*M);
// ходы: [начало, конец). С 3 дек. — по записи конца; до неё и без неё — по минутам с перерывом не больше 30 мин
const D3=Date.parse("2026-12-03T07:10:00Z");
export const TURNS={};
for(const [s,ms] of Object.entries(AC)){const ends=EN[s]??[];const out=[];let ei=0,st=null,last=null;
 for(const m of ms){
  if(st!==null){
    // конец хода между last и m?
    while(ei<ends.length&&ends[ei]<st)ei++;
    if(ei<ends.length&&ends[ei]<m){out.push([st,Math.max(st+1,ends[ei])]);const e=ends[ei];ei++;st=null;while(ei<ends.length&&ends[ei]<m)ei++;}
    else if(m-last>((ei<ends.length&&m>D3)?3*H:30*M)){out.push([st,last+M]);st=null;}
  }
  if(st===null)st=m; last=m;
 }
 if(st!==null){while(ei<ends.length&&ends[ei]<st)ei++;out.push([st,ei<ends.length?Math.max(st+1,ends[ei]):Math.min(NOW,last+M)]);}
 TURNS[s]=out;}
// объединение ходов проекта
export const union=(iv)=>{iv.sort((a,b)=>a[0]-b[0]);const o=[];for(const [a,b] of iv){if(o.length&&a<=o.at(-1)[1])o.at(-1)[1]=Math.max(o.at(-1)[1],b);else o.push([a,b]);}return o;};
export const T=L("tickets.jsonl").map(e=>({ts:+e.ts,kind:e.kind,x:e.x,...JSON.parse(e.d)}));
export const byT={};for(const e of T)(byT[e.ticket]??=[]).push(e);
export const iso=t=>new Date(t).toISOString().slice(5,16).replace("T"," ");
