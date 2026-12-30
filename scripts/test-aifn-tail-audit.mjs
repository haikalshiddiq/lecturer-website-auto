import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const source=JSON.parse(await fs.readFile('public/aifn/data/credit.json','utf8')),a=analyzeFinance(source.records);
const fmt=x=>x.toLocaleString('id-ID',{maximumFractionDigits:3});
const summarize=(actual,pred,baseline)=>{const e=actual.map((x,i)=>Math.abs(x-pred[i])),b=actual.map(x=>Math.abs(x-baseline));return [e.reduce((s,x)=>s+x,0)/e.length,Math.max(...e),b.reduce((s,x)=>s+x,0)/b.length,Math.max(...b),e.filter((x,i)=>x<b[i]).length,e.filter((x,i)=>x===b[i]).length,e.filter((x,i)=>x>b[i]).length];};
assert.deepEqual(summarize([100,200,300,400],[100,200,300,700],250),[75,300,100,150,3,0,1]);
assert.deepEqual(summarize([6,12,18,24],[6,12,18,42],15),[4.5,18,6,9,3,0,1]);
assert.deepEqual(summarize([1,2],[1,2],1),[0,0,.5,1,1,1,0]);
const expected=n=>{const rows=a.regression.rows.map((r,i)=>({id:a.split.testRows[i],error:Math.abs(r.actual-r.predicted*n),baseline:Math.abs(r.actual-a.regression.baseline)}));const wins=rows.filter(r=>r.error<r.baseline).length,ties=rows.filter(r=>r.error===r.baseline).length;return {rows,wins,ties,losses:rows.length-wins-ties,max:Math.max(...rows.map(r=>r.error)),baselineMax:Math.max(...rows.map(r=>r.baseline)),mae:rows.reduce((s,r)=>s+r.error,0)/rows.length,worst:[...rows].sort((x,y)=>y.error-x.error||x.id-y.id).slice(0,3)};};
const set=async(page,n)=>page.locator('#af-setting').evaluate((el,n)=>{el.value=String(n);el.dispatchEvent(new Event('input',{bubbles:true}));},n);
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#5');await page.waitForSelector('[data-aifn-data-state="ready"]');
  const metrics=await page.locator('[data-aifn-data-state="ready"]').evaluate(el=>[el.dataset.aifnN,el.dataset.aifnMae,el.dataset.aifnAuc]);
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   const audit=page.locator('#af-viz [data-aifn-tail-audit]');
   if(!await audit.evaluate(el=>el.open)){await audit.locator('summary').focus();await page.keyboard.press('Enter');}
   for(const n of [0,.5,1,1.5,2,2.5,3]){
    await set(page,n);assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const e=expected(n),trace=await audit.locator('[data-aifn-tail-trace]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([+trace.multiplier,+trace.count,+trace.wins,+trace.ties,+trace.losses,+trace.max,+trace.baselineMax,trace.worst],[n,e.rows.length,e.wins,e.ties,e.losses,e.max,e.baselineMax,e.worst.map(r=>r.id).join(',')]);
    const bars=await audit.locator('[data-aifn-tail-bars] rect').evaluateAll(xs=>xs.map(x=>+x.getAttribute('width')));assert.deepEqual(bars,[e.max,e.baselineMax].map(x=>x/Math.max(1,e.max,e.baselineMax)*250));
    const rows=await audit.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));assert.deepEqual(rows,e.worst.map(r=>[String(r.id),fmt(r.error),fmt(r.baseline),fmt(r.error-r.baseline)]));
    assert.match(await audit.innerText(),/bukan jaminan batas error baru/);
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');const text=await page.locator('#af-reason-result').innerText();assert.equal(text.startsWith('Alasan pilihan tepat.'),answer===(e.mae<a.regression.baselineMae?'safe':'revise'));assert.match(text,/MAE lebih kecil bukan setiap baris lebih baik/);}
    const focus=await page.locator('#af-reason').evaluate(el=>({active:document.activeElement===el,outline:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.ok(focus.active);assert.notEqual(focus.outline,'none');assert.ok(focus.width>=2);
    for(const sel of ['#af-setting','#af-prediction','#af-reason','#af-zoom','#af-viz [data-aifn-tail-audit] summary']){const box=await page.locator(sel).boundingBox();assert.ok(box.width>=44&&box.height>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.deepEqual(await page.locator('[data-aifn-data-state="ready"]').evaluate(el=>[el.dataset.aifnN,el.dataset.aifnMae,el.dataset.aifnAuc]),metrics);
    results.push({width,theme,n,trace,bars,rows,focus});
   }
   await page.locator('#af-setting').focus();await page.keyboard.press('Home');assert.equal(await page.locator('#af-setting').inputValue(),'0');await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#af-setting').inputValue(),'0.5');
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const now=getComputedStyle(document.querySelector('#af-pane-concept')).color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   const contrast=await audit.evaluate(root=>{const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};});assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await audit.scrollIntoViewIfNeeded();await page.screenshot({path:`output/playwright/aifn-tail-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]');assert.equal(await page.locator('#af-setting').inputValue(),'0.5');
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/s05-audit-ekor.csv/);for(let i=0;i<4;i++)await page.locator(`[data-af-step="${i}"]`).click();
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S05: MAE 4,5 bulan, maksimum 18; bukan batas masa depan');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.match(await page.locator('#af-notes').inputValue(),/maksimum 18/);
  await page.goto(base+'/aifn/studio?mode=teach#5');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/menang\/seri\/kalah 3\/0\/1/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();for(const n of [0,1,3]){await set(page,n);assert.equal(+(await page.locator('#af-viz [data-aifn-tail-trace]').getAttribute('data-max')),expected(n).max);}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,42);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload, multipliers 0/1/3'};await fs.writeFile(`output/playwright/aifn-tail-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0),offline:report.offline}));
}finally{await browser.close();}
