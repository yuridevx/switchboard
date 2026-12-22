const DIR = `${process.env.LAB_DIR}/`;
// прогон правила: на ком корень → хозяин доски → человек (одним уведомлением на проект в сутки); каждая ступень — через предел.
// Вопрос человеку: срок и вариант кончают его сами, проход о нём молчит; для сверки с историей — одна отметка «вопрос» через сутки.
// Хозяин доски — из определений мастерских: PROFILES=<папка репозитория ролей>.
import {T,byT,H,M,iso,NOW,TURNS,projAt,union} from "./model.mjs";import {openLinks} from "./links.mjs";import {projects,stateAt,holderAt,paused,sessState} from "./cause.mjs";
import fs from "node:fs";
const D=24*H,live={poe2:Date.parse("2026-12-13T00:38Z"),pmxq09a4q:Date.parse("2026-12-19T17:40Z")};
const EV={pmx6r0757:["check:recorded","check:after"],pmxmd4wm6:["check:after"]};
const DEF={};for(const f of ["main","slots","sbdev","poe2-act"])try{const d=JSON.parse(fs.readFileSync(`${process.env.PROFILES}/${f}/workshop.json`));DEF[d.project]=d;}catch{}
const roleOf=(p,cs)=>{const [n]=(cs??"").split("@");return Object.entries(DEF[p]?.roles??{}).find(([r,x])=>n===r||Array.from({length:(x.size??1)-1},(_,i)=>`${r}-${i+2}`).includes(n))?.[0];};
const CS={};for(const e of T)if(e.kind==="take"&&e.holder)CS[e.holder]=e.by;
const moved=(t,at)=>{let m=0;for(const e of byT[t]){if(e.ts>at)break;if(e.kind!=="repeat")m=e.ts;}return m;};
const U={};for(const p of Object.keys(projects)){const iv=[];for(const [s,ts] of Object.entries(TURNS))for(const t of ts)if(projAt(s,t[0])===p)iv.push([...t]);U[p]=union(iv);}
const silent=(p,at)=>{let last=0;for(const [a,b] of U[p]){if(a>at)break;if(b>at)return 0;last=b;}return at-last;};
const busy=(s,at)=>(TURNS[s]??[]).some(([a,b])=>a<=at&&at<b);
// вопрос человеку никого не держит (слово владельца 22 дек.): дело идёт по рекомендации. Попросил ли он дать на проверку, по истории не видно
const ask=(t,at)=>{const s=stateAt(t,at);return s?.board==="human"&&s.state==="free";};
const S=Date.parse("2026-12-11T12:00Z"),STEP=10*M,said={},SAY=[],O=Object.keys(byT).filter(t=>projects[byT[t][0].project]);
for(let at=S;at<NOW;at+=STEP)for(const p of Object.keys(projects)){if(at>(live[p]??NOW)||paused(p,at))continue;
 const op=O.filter(t=>byT[t][0].project===p&&byT[t][0].ts<=at&&stateAt(t,at)?.state!=="closed"),set=new Set(op);
 const w=new Map(op.map(t=>[t,openLinks(t,at).filter(k=>k.kind==="ticket"?set.has(k.l)&&!ask(k.l,at):k.kind==="pr"||k.kind==="term"||k.kind==="check"&&(EV[p]??[]).includes(k.l))]));
 const beh={};for(const [t,ls] of w)for(const k of ls)if(k.kind==="ticket")(beh[k.l]??=[]).push(t);
 const q=silent(p,at)>=H;
 for(const t of op){const ls=w.get(t);if(ls.some(k=>k.kind==="ticket"||k.kind==="term"))continue;const s=stateAt(t,at),m=moved(t,at);
  if(s.board==="human"){if(ls.length||at-m<D)continue;const o=said[t]??={m:0};if(o.m!==m){said[t]={m};SAY.push({at,p,t,who:"вопрос",to:"~"});}continue;}
  const hs=holderAt(t,at),h=CS[hs];if(s.state==="taken"&&h&&busy(h,at))continue;
  const owner=DEF[p]?.boards[s.board]?.owner??`${p}/${s.board}`;
  const works=h&&s.state==="taken"&&!["stopped","removed","failed"].includes(sessState(h,at));
  const line=[...(works?[h]:[]),...(works&&roleOf(p,h)===owner?[]:[owner]),"~"];
  let o=said[t];if(!o||o.m!==m)o=said[t]={m,at:m,n:0};
  const can=!ls.length,lim=can&&(works||beh[t]?.length||q)?H:D,who=line[Math.min(o.n,line.length-1)];
  const need=who==="~"?D:lim;if(at-o.at<need)continue;
  SAY.push({at,p,t,who:who==="~"?"человек":who===h?"держатель":"хозяин",to:who,first:o.n===0,now:o.n===0&&works&&can,role:!!roleOf(p,h),beh:beh[t]?.length??0});o.at=at;o.n++;}}
const per={};for(const x of SAY){const d=per[new Date(x.at).toISOString().slice(0,10)]??={"держателю роли":new Set(),"держателю вне ролей":new Set(),"хозяину":new Set(),уведомлений:new Set(),"тикетов в них":new Set()};
 const k=x.to+Math.floor(x.at/STEP);if(x.who==="вопрос")continue;if(x.who==="человек"){d.уведомлений.add(x.p);d["тикетов в них"].add(x.t);}else if(x.now)d[x.role?"держателю роли":"держателю вне ролей"].add(k);else d["хозяину"].add(k);}
console.table(Object.fromEntries(Object.entries(per).map(([k,o])=>[k,Object.fromEntries(Object.entries(o).map(([a,b])=>[a,b.size]))])));
fs.writeFileSync(DIR+"say.json",JSON.stringify(SAY));
const md=a=>a.sort((x,y)=>x-y)[a.length>>1];console.log("случай 20 дек.",SAY.filter(x=>x.t==="pmxmd4wm6-w2230").map(x=>[iso(x.at),x.who,x.to,x.beh]));
const wk={};for(const x of SAY)if(x.who==="держатель"||x.who==="хозяин")(wk[new Date(x.at).toISOString().slice(0,10)]??=new Set()).add(x.to+Math.floor(x.at/STEP));
const full=Object.entries(wk).filter(([d])=>d>"2026-12-11"&&d<"2026-12-22").map(([,v])=>v.size).sort((a,b)=>a-b);console.log("побудок за полные сутки",full.join(" "),"медиана",(full[4]+full[5])/2);
