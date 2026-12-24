const { chromium } = require('playwright');
const [,, mode, dur, out, only] = process.argv; const fps=30;
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
await p.goto('file://'+__dirname+'/scene.html?m='+mode);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(500);
const times = only ? only.split(',').map(Number) : [...Array(Math.round(dur*fps)).keys()].map(i=>i/fps);
require('fs').mkdirSync(out,{recursive:true});
for(let i=0;i<times.length;i++){await p.evaluate(t=>renderAt(t),times[i]);await p.screenshot({path:`${out}/f${String(i).padStart(4,'0')}.png`});}
await b.close();})();
