import {T,byT,H,iso,NOW} from "./model.mjs";import {LK,closedAt} from "./links.mjs";import {projects,stateAt,holderAt,paused} from "./cause.mjs";
const q=(a,f)=>{a=[...a].sort((x,y)=>x-y);return a.length?a[Math.min(a.length-1,Math.floor(a.length*f))]:NaN;};
const live={poe2:Date.parse("2026-12-13T00:43Z"),pmxq09a4q:Date.parse("2026-12-19T17:40Z")};const G={};
for(const [t,ks] of Object.entries(LK)){const p=byT[t]?.[0].project;if(!projects[p])continue;const end=Math.min(live[p]??NOW,NOW);
 for(const k of ks){if(k.kind==="ref")continue;const cl=closedAt[t]??1e15;const stop=Math.min(k.done??1e15,k.rm??1e15,cl,end);if(k.add>=end)continue;
  const how=stop===end?"висит":stop===k.done?"пришло":stop===k.rm?"сняли ссылку":"тикет закрыт раньше";
  let kd=k.kind;if(kd==="wait"&&/owner|влад|yurii|human|слов|unfreez/i.test(k.l))kd="wait:человек";
  const g=G[projects[p]+" "+kd]??={n:0,h:[],пришло:0,"сняли ссылку":0,"тикет закрыт раньше":0,висит:0,d1:0,open:[]};g.n++;const h=(stop-k.add)/H;g.h.push(h);g[how]++;if(h>24)g.d1++;if(how==="висит")g.open.push(h);}}
const rows=Object.entries(G).filter(([,g])=>g.n>=5).map(([k,g])=>({k,n:g.n,p50:+q(g.h,.5).toFixed(1),p90:+q(g.h,.9).toFixed(1),"пришло":g.пришло,"сняли":g["сняли ссылку"],"закрыт раньше":g["тикет закрыт раньше"],"висит":g.висит,">24ч":g.d1,"висит p50":+(q(g.open,.5)||0).toFixed(0)}));
console.table(rows);
const S={};for(const [k,g] of Object.entries(G)){const kd=k.split(" ").at(-1).replace(/^.* /,"");const s=S[kd]??={n:0,h:0,пришло:0,снято:0,раньше:0,висит:0,d1:0};s.n+=g.n;s.h+=g.h.reduce((a,b)=>a+b,0);s.пришло+=g.пришло;s.снято+=g["сняли ссылку"];s.раньше+=g["тикет закрыт раньше"];s.висит+=g.висит;s.d1+=g.d1;}
for(const s of Object.values(S))s.h=Math.round(s.h);console.table(S);
// взяли после: свободный без ожиданий
const free={};
for(const [t,a] of Object.entries(byT)){const p=a[0].project;if(!projects[p])continue;for(let i=0;i<a.length;i++){const e=a[i];if(e.state!=="free"||e.board==="human"||e.waits)continue;if(e.ts<Date.parse("2026-12-12T12:00Z"))continue;const pr=a[i-1];if(pr&&pr.state==="free"&&!pr.waits&&pr.board!=="human")continue;let j=i;while(j<a.length&&a[j].state==="free"&&!a[j].waits&&a[j].board!=="human")j++;const end=a[j]?.ts??Math.min(live[p]??NOW,NOW);const g=free[projects[p]]??={n:0,h:[],took:0,never:0,un:[]};g.n++;const h=(end-e.ts)/H;g.h.push(h);if(!a[j])g.never++;if(pr?.waits)g.un.push(h);}}
console.log("свободен и ничего не ждёт: сколько до перемены");for(const [p,g] of Object.entries(free))console.log(p,g.n,"p50",q(g.h,.5).toFixed(2),"p90",q(g.h,.9).toFixed(1),">24ч",g.h.filter(x=>x>24).length,"так и лежит",g.never,"| после снятия ожиданий",g.un.length,"p50",(q(g.un,.5)||0).toFixed(2),"p90",(q(g.un,.9)||0).toFixed(1));
