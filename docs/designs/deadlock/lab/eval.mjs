const DIR = `${process.env.LAB_DIR}/`;
import fs from "node:fs";import {T,byT,H,M,iso,NOW} from "./model.mjs";import {openLinks} from "./links.mjs";import {projects,root,stateAt,episodes,paused} from "./cause.mjs";
const SAY=JSON.parse(fs.readFileSync(DIR+"say.json"));const by={};for(const x of SAY)(by[x.t]??=[]).push(x);
const live={poe2:Date.parse("2026-12-13T00:38Z"),pmxq09a4q:Date.parse("2026-12-19T17:40Z")};const EV={pmx6r0757:["check:recorded","check:after"],pmxmd4wm6:["check:after"]};
// корень по новым правилам: метки не держат
const nroot=(t,at,seen=new Set())=>{if(seen.has(t))return t;seen.add(t);const l=openLinks(t,at).filter(k=>k.kind==="ticket"&&stateAt(k.l,at)&&stateAt(k.l,at).state!=="closed");return l.length?l.map(k=>nroot(k.l,at,seen)):t;};
const S=[];for(const [t,a] of Object.entries(byT)){const p=a[0].project;if(!projects[p]||p==="poe2")continue;const E=p==="pmxlmdkn2"?Date.parse("2026-12-20T15:07Z"):live[p]??NOW;for(let i=0;i<a.length;i++){const e=a[i];if(e.state==="closed")continue;const nx=Math.min(a[i+1]?.ts??E,E);if(nx<=e.ts||e.ts>E)continue;const h=(nx-e.ts)/H;if(h<24)continue;
 if(p==="pmxmd4wm6"&&e.ts<Date.parse("2026-12-20T03:16Z")&&nx>Date.parse("2026-12-18T01:12Z")||p==="pmxq09a4q"&&e.ts<Date.parse("2026-12-18T12:08Z")&&nx>Date.parse("2026-12-16T17:09Z"))continue;S.push({t,p,a:e.ts,b:nx,h});}}
const lag=[],who={};let none=0,ex=[];for(const s of S){const rs=new Set([s.t]);for(let at=s.a+1;at<s.b;at+=6*H)for(const r of [nroot(s.t,at)].flat(9))rs.add(r);const f=[...rs].flatMap(r=>by[r]??[]).filter(x=>x.at>=s.a&&x.at<=s.b).sort((x,y)=>x.at-y.at)[0];if(!f){none++;ex.push([projects[s.p],s.t,iso(s.a),s.h.toFixed(0),[...rs].join(",")]);continue;}lag.push((f.at-s.a)/M);who[f.who]=(who[f.who]??0)+1;}
lag.sort((a,b)=>a-b);const q=f=>lag[Math.floor(lag.length*f)];console.log("остановок",S.length,"названо",lag.length,"p50 мин",q(.5).toFixed(0),"p75",q(.75).toFixed(0),"p90",q(.9).toFixed(0),"за 70 мин",lag.filter(x=>x<=75).length,"за сутки+10",lag.filter(x=>x<=1451).length,who,"не названо",none);console.log(ex.slice(0,25).map(x=>x.join(" ")).join("\n"));
const h=S.map(s=>s.h).sort((a,b)=>a-b);console.log("сейчас стояли p50 ч",h[h.length>>1]);
// простои проектов
let n=0,ok=0,tot=0;const L=[];for(const p of Object.keys(projects))for(const e of episodes(p)){if(paused(p,e.a+60*M)||paused(p,e.b-1)||p==="poe2"||(p==="pmxq09a4q"&&e.h>60))continue;n++;tot+=e.h;const f=SAY.filter(x=>x.p===p&&x.at>=e.a&&x.at<e.b).sort((x,y)=>x.at-y.at)[0];const was=e.o.some(t=>(by[t]??[]).some(x=>x.at<e.a));if(f){ok++;L.push((f.at-e.a)/M);}else L.push(null);}
const l=L.filter(x=>x!==null).sort((a,b)=>a-b);console.log("простоев проекта без паузы",n,"часов",tot.toFixed(0),"сигнал внутри",ok,"p50 мин",l[l.length>>1]);
