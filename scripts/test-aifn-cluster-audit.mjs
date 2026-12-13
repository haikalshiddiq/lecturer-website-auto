import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const source=JSON.parse(await fs.readFile('public/aifn/data/credit.json','utf8')),c=analyzeFinance(source.records).clustering;
const maxA=Math.max(...c.points.map(p=>p.amount)),maxD=Math.max(...c.points.map(p=>p.duration));
const fmt=(x,d=6)=>x.toLocaleString('id-ID',{maximumFractionDigits:d});
for(const [points,maxima,expected] of [
 [[[100,6],[300,18]],[400,24],[[.25,.25],[.75,.75]]],
 [[[200,20],[600,10]],[800,40],[[.25,.5],[.75,.25]]]
]){assert.deepEqual(points.map(p=>p.map((x,i)=>x/maxima[i])),expected);for(const p of points)for(let i=0;i<2;i++)assert.equal(p[i]/maxima[i],(p[i]/maxima[i])/1);}
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#13');await page.waitForSelector('[data-aifn-data-state="ready"]');
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const s=getComputedStyle(document.querySelector('#af-pane-concept')),now=s.color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   let previousTicks,previousRows;
   for(const value of ['raw','scaled']){
    await page.locator('#af-setting').selectOption(value);assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const audit=page.locator('#af-viz [data-aifn-cluster-audit]');if(!await audit.evaluate(el=>el.open)){await audit.locator('summary').focus();await page.keyboard.press('Enter');}assert.ok(await audit.evaluate(el=>el.open));
    const trace=await audit.locator('[data-aifn-cluster-trace]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([trace.mode,Number(trace.count),Number(trace.maxAmount),Number(trace.maxDuration),Number(trace.iterations),Number(trace.inertia),trace.converged],[value,c.points.length,maxA,maxD,c.iterations,c.inertia,String(c.converged)]);
    const scaled=value==='scaled',tables=audit.locator('table');assert.equal(await tables.count(),2);
    const rows=await tables.nth(0).locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
    assert.deepEqual(rows,c.points.slice(0,3).map((p,i)=>[source.records[i].sourceRow,p.amount,p.duration,fmt(p.amount/(scaled?maxA:1)),fmt(p.duration/(scaled?maxD:1)),p.cluster].map(String)));
    const fit=await tables.nth(1).locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
    assert.deepEqual(fit,['amount','duration'].map((f,i)=>[f,fmt(c.normalization.means[i]),fmt(c.normalization.scales[i]),String(scaled?(i===0?maxA:maxD):1)]));
    const main=await page.locator('#af-viz > div > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
    const ids=[...new Set(c.points.map(p=>p.cluster))];assert.deepEqual(main,ids.map(id=>{const ps=c.points.filter(p=>p.cluster===id);return[id,ps.length,fmt(ps.reduce((s,p)=>s+p.amount,0)/ps.length,3),fmt(ps.reduce((s,p)=>s+p.duration,0)/ps.length,3)].map(String);}));
    const ticks=await page.locator('#af-viz svg text').allTextContents();assert.ok(ticks.includes(scaled?'Jumlah / maksimum':'Jumlah unit asli'));assert.ok(ticks.includes(scaled?'Durasi / maksimum':'Durasi bulan'));
    if(previousTicks){assert.notDeepEqual(ticks,previousTicks);assert.notDeepEqual(rows,previousRows);}previousTicks=ticks;previousRows=rows;
    const marks=await page.locator('#af-viz svg .af-mark,#af-viz svg .af-alt').evaluateAll(xs=>xs.map(el=>({tag:el.tagName,x:Number(el.getAttribute('cx')??el.getAttribute('x')),y:Number(el.getAttribute('cy')??el.getAttribute('y')),d:el.getAttribute('d')})));
    assert.equal(marks.length,c.points.length);
    c.points.forEach((p,i)=>{const px=65+p.amount/maxA*430,py=230-p.duration/maxD*190,m=marks[i];if(p.cluster===2){assert.equal(m.tag,'path');const xy=m.d.match(/^M([\d.e+-]+) ([\d.e+-]+)/);assert.ok(Math.abs(Number(xy[1])-px)<1e-8);assert.ok(Math.abs(Number(xy[2])-(py-4))<1e-8);}else{assert.equal(m.tag,p.cluster===1?'rect':'circle');assert.ok(Math.abs(m.x-(px-(p.cluster===1?3:0)))<1e-8);assert.ok(Math.abs(m.y-(py-(p.cluster===1?3:0)))<1e-8);}});
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(scaled?'revise':'safe'));}
    const focus=await page.locator('#af-reason').evaluate(el=>{const s=getComputedStyle(el);return{active:document.activeElement===el,style:s.outlineStyle,width:parseFloat(s.outlineWidth)};});assert.ok(focus.active);assert.notEqual(focus.style,'none');assert.ok(focus.width>=2);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const box=await page.locator('#'+id).boundingBox();assert.ok(box.height>=44&&box.width>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.equal(await page.locator('#af-viz svg title').count(),1);assert.ok((await page.locator('#af-viz svg desc').textContent()).includes('tabel'));
    results.push({width,theme,value,trace,rows,fit,focus,marks:marks.length});
   }
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await page.screenshot({path:`output/playwright/aifn-s13-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-pane="concept"] > section > details > summary').click();assert.match(await page.locator('#af-pane-concept').innerText(),/A=\(0,25;0,25\)/);
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/s13-transfer.md/);
  for(let i=0;i<4;i++){await page.locator(`[data-af-step="${i}"]`).click();assert.ok(await page.locator('[data-aifn-guided]').isVisible());}
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S13: redraw bukan fit ulang');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'S13: redraw bukan fit ulang');
  await page.goto(base+'/aifn/studio?mode=teach#13');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/P=\(0,25;0,5\)/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();
  for(const value of ['raw','scaled']){await page.locator('#af-setting').selectOption(value);assert.equal(await page.locator('#af-viz [data-aifn-cluster-trace]').getAttribute('data-mode'),value);assert.ok(await page.locator('#af-viz [data-course-visual]').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,12);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload and both axes'};await fs.writeFile(`output/playwright/aifn-s13-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,teacher:true,notes:true,offline:report.offline,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0)}));
}finally{await browser.close();}
