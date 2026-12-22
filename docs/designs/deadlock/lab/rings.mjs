import {T,byT,H,iso} from "./model.mjs";import {LK,openLinks,closedAt} from "./links.mjs";import {projects,stateAt} from "./cause.mjs";
// кольца: SCC по открытым ссылкам-тикетам, по часам
const seen={};const t0=Math.min(...T.map(e=>e.ts)),t1=Date.now();
for(let t=t0;t<t1;t+=30*6e4){const open=Object.keys(LK).filter(x=>byT[x]&&projects[byT[x][0].project]&&stateAt(x,t)&&stateAt(x,t).state!=="closed");const G=new Map(open.map(x=>[x,openLinks(x,t).filter(k=>k.kind==="ticket").map(k=>k.l)]));
 const idx={},low={},st=[],on=new Set();let i=0;const go=v=>{idx[v]=low[v]=i++;st.push(v);on.add(v);for(const w of G.get(v)??[]){if(!G.has(w))continue;if(idx[w]===undefined){go(w);low[v]=Math.min(low[v],low[w]);}else if(on.has(w))low[v]=Math.min(low[v],idx[w]);}if(low[v]===idx[v]){const c=[];let w;do{w=st.pop();on.delete(w);c.push(w);}while(w!==v);if(c.length>1){const k=c.sort().join(" ");(seen[k]??={a:t,b:t,n:c.length}).b=t;}}};
 for(const v of G.keys())if(idx[v]===undefined)go(v);}
const r=Object.entries(seen).map(([k,o])=>({k:k.slice(0,120),n:o.n,from:iso(o.a),h:((o.b-o.a)/H).toFixed(1)}));console.log(r.length);console.table(r.sort((a,b)=>b.h-a.h).slice(0,30));
