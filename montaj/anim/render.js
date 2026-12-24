// 3D карточкаларды мөлдір PNG кадрлар ретінде рендерлейді (25 fps).
// node render.js <list.json> <шығыс папка>
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');
const list=JSON.parse(fs.readFileSync(process.argv[2]));const OUT=process.argv[3];
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
for(const [i,c] of list.entries()){const dir=path.join(OUT,`f${i}`);fs.mkdirSync(dir,{recursive:true});
 const q={...c};delete q.from;delete q.to;
 await p.goto('file://'+__dirname+'/a.html?'+new URLSearchParams(q));await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(300);
 const n=Math.round(c.d*25);
 for(let k=0;k<n;k++){await p.evaluate(t=>renderAt(t),k/25);await p.screenshot({path:`${dir}/${String(k).padStart(4,'0')}.png`,omitBackground:true});}}
await b.close();})();
