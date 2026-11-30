import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance,metricsAt} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4347',label=process.argv[3]||'local';
const source=JSON.parse(await fs.readFile('public/aifn/data/credit.json','utf8')),a=analyzeFinance(source.records),ts=[.3,.5,.7],ms=ts.map(t=>metricsAt(a.classification.scores,t));
const browser=await chromium.launch({headless:true}),results=[],errors=[];
const set=async(page,value)=>page.locator('#af-setting').evaluate((el,v)=>{el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}));},value);
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-8,`${x} != ${y}`);
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#7');await page.waitForSelector('[data-aifn-data-state="ready"]');
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const p=document.querySelector('#af-pane-concept'),s=getComputedStyle(p),now=s.color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme colors did not settle');});
   const audit=page.locator('#af-viz [data-aifn-cost-audit]');assert.ok(!await audit.evaluate(el=>el.open));await audit.locator('summary').focus();await page.keyboard.press('Enter');assert.ok(await audit.evaluate(el=>el.open));
   for(let c=1;c<=10;c++){
    await set(page,c);assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const costs=ms.map(m=>m.FN*c+m.FP),min=Math.min(...costs),winners=ts.filter((t,i)=>costs[i]===min);
    const trace=await page.locator('#af-viz [data-aifn-cost-trace]').evaluate(el=>({...el.dataset}));assert.equal(Number(trace.ratio),c);assert.equal(Number(trace.count),200);assert.equal(Number(trace.minimum),min);assert.equal(trace.winners,winners.join(','));
    const totals=await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));assert.equal(totals.length,3);totals.forEach((x,i)=>near(x,costs[i]/Math.max(1,...costs)*250));
    const parts=ms.flatMap(m=>[m.FN*c,m.FP]),bars=await audit.locator('[data-aifn-cost-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));assert.equal(bars.length,6);bars.forEach((x,i)=>near(x,parts[i]/Math.max(1,...parts)*250));
    const deltas=await audit.locator('tbody tr').evaluateAll(xs=>xs.map(row=>[...row.querySelectorAll('td')].slice(1).map(x=>Number(x.textContent))));assert.deepEqual(deltas,ms.map((m,i)=>[m.FN-ms[1].FN,m.FP-ms[1].FP,costs[i]-costs[1]]));
    const rows=await page.locator('#af-viz > div > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(row=>[...row.querySelectorAll('td')].map(x=>Number(x.textContent))));assert.deepEqual(rows,ts.map((t,i)=>[t,ms[i].FN,ms[i].FP,ms[i].TP+ms[i].FP,ms[i].FN*c,ms[i].FP,costs[i]]));
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(costs[1]===min?'safe':'revise'));}
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const box=await page.locator('#'+id).boundingBox();assert.ok(box.height>=44&&box.width>=44);}
    const focus=await page.locator('#af-reason').evaluate(el=>{const s=getComputedStyle(el);return{active:document.activeElement===el,style:s.outlineStyle,width:parseFloat(s.outlineWidth)};});assert.ok(focus.active);assert.notEqual(focus.style,'none');assert.ok(focus.width>=2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    results.push({width,theme,c,trace,costs,parts,deltas,focus});
   }
   await page.locator('#af-setting').focus();await page.keyboard.press('Home');assert.equal(await page.locator('#af-setting').inputValue(),'1');await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#af-setting').inputValue(),'2');
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());assert.ok(await page.locator('[data-aifn-enlarged]').evaluate(el=>el.getBoundingClientRect().width>=700));await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results[results.length-1].contrast=contrast;
   await page.screenshot({path:`output/playwright/aifn-s07-${label}-${width}-${theme}.png`,fullPage:true});await audit.locator('summary').click();assert.ok(!await audit.evaluate(el=>el.open));
  }
  await page.locator('[data-af-pane="concept"] > section > details > summary').click();assert.match(await page.locator('#af-pane-concept').innerText(),/c=2 seri/);
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/F good 0,55/);
  for(let i=0;i<4;i++){await page.locator(`[data-af-step="${i}"]`).click();assert.ok(await page.locator('[data-aifn-guided]').isVisible());}
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S07: harga berubah, hitungan tetap; seri dilaporkan');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'S07: harga berubah, hitungan tetap; seri dilaporkan');
  await page.goto(base+'/aifn/studio?mode=teach#7');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/c=d\/2/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();
  for(const c of [1,5,10]){await set(page,c);assert.equal(Number(await page.locator('#af-viz [data-aifn-cost-trace]').getAttribute('data-ratio')),c);const costs=ms.map(m=>m.FN*c+m.FP);assert.equal(Number(await page.locator('#af-viz [data-aifn-cost-trace]').getAttribute('data-minimum')),Math.min(...costs));}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,60);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths instructor reload and cost changes'};await fs.writeFile(`output/playwright/aifn-s07-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,teacher:true,notes:true,offline:report.offline,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0)}));
}finally{await browser.close();}
