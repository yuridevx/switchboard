import fs from "node:fs";
const T=fs.readFileSync("tickets.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse);const by={};for(const e of T){e.ts=+e.ts;(by[e.t]??=[]).push(e)}
const rows=fs.readFileSync("/tmp/dl/session-marks.tsv","utf8").split("\n").slice(1).filter(Boolean).map(l=>{const [p,t,m,at,h,end,title]=l.split("\t");const [md,hm]=at.split(" ");const [mo,d]=md.split("-");return{p,t,m,ts:Date.UTC(2026,mo-1,d,...hm.split(":").map(Number)),h:+h,end,title}});
const role=c=>c?.split("@")[0];
const fam={};let self=0,other=0,unk=0,selfH=0,otherH=0;const ex={self:[],other:[]};
for(const r of rows){const ev=by[r.t]??[];
 const put=ev.filter(e=>e.ts>=r.ts-1000&&e.ts<r.ts+60000&&["add","take","post","give"].includes(e.kind)&&/@/.test(e.b)).at(-1);
 const gone=ev.find(e=>e.ts>=r.ts&&/снял ссылки/.test(e.text)&&e.text.includes(r.m));
 const f=(fam[r.m.replace(/w\d+.*$/,"…")]??={n:0,h:0,self:0,other:0,unk:0,long:0});f.n++;f.h+=r.h;if(r.h>=6)f.long++;
 const a=role(put?.b),b=role(gone?.b);
 if(!a||!b){unk++;f.unk++;continue}
 // между: писал ли кто-то другой
 const mid=ev.filter(e=>e.ts>r.ts&&e.ts<=(gone.ts)&&/@/.test(e.b)&&!e.b.startsWith("~")&&role(e.b)!==a);
 if(mid.length||b!==a){other++;f.other++;otherH+=r.h}else{self++;f.self++;selfH+=r.h}
}
console.log({rows:rows.length,"другая сессия ответила в тикете":other,"сама положила и сама сняла, никто не писал":self,unk,otherH:Math.round(otherH),selfH:Math.round(selfH)});
console.table(Object.entries(fam).sort((x,y)=>y[1].h-x[1].h).slice(0,22).map(([m,f])=>({m,...f,h:Math.round(f.h)})));
const hs=rows.map(r=>r.h).sort((a,b)=>a-b);console.log("часов: медиана",hs[hs.length>>1],"p90",hs[Math.floor(hs.length*.9)],"всего",Math.round(hs.reduce((a,b)=>a+b)),"дольше 6ч",hs.filter(x=>x>=6).length,"дольше суток",hs.filter(x=>x>=24).length,"часы их",Math.round(hs.filter(x=>x>=24).reduce((a,b)=>a+b,0)));
console.log(rows.filter(r=>r.h>=24).map(r=>`${r.p} ${r.t} ${r.m} ${Math.round(r.h)}ч ${r.end} | ${r.title.slice(0,70)}`).join("\n"));
console.log("=====");
const g={};for(const r of rows)if(/review|verdict|act-move-qa|eyes|audit|player|author-fix|acceptance/.test(r.m))(g[r.t+" "+r.m.replace(/-v\d+$/,"").replace(/author-fix/,"judge-verdicts")]??=[]).push(r);
const c=Object.values(g).map(x=>x.length).sort((a,b)=>a-b);console.log("тикет+приёмщик",c.length,"кругов p50",c[c.length>>1],"p90",c[Math.floor(c.length*.9)],"p99",c[Math.floor(c.length*.99)],"max",c.at(-1),"больше 5 кругов:",c.filter(x=>x>5).length);
console.log(Object.entries(g).filter(([,v])=>v.length>5).map(([k,v])=>k+" ×"+v.length).join("; "));
for(const t of ["pmxq09a4q-w63","pmxq09a4q-w137","pmxq09a4q-w161","pmxkjg7z5-w14","pmxmd4wm6-w1512","pmxq09a4q-w401"]){const r=rows.filter(r=>r.t===t&&r.h>=24)[0];console.log("\n"+t,r.m,"положена",new Date(r.ts).toISOString());for(const e of (by[t]??[]).filter(e=>e.ts>=r.ts-36e5).slice(0,7))console.log("  ",new Date(e.ts).toISOString().slice(5,16),e.kind,role(e.b),"|",e.text.replace(/\n/g," ").slice(0,130))}
