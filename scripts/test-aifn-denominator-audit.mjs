import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance,metricsAt,auc} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const fixture=xs=>xs.map(([actual,score])=>({actual,score}));
const worked=fixture([[0,.2],[0,.6],[0,.8],[1,.6],[1,.9]]),transfer=fixture([[0,.3],[0,.7],[1,.4],[1,.7]]);
for(const [rows,t,counts,ratios] of [[worked,.5,[2,2,1,0],[.5,1,2/3]],[worked,.8,[1,1,2,1],[.5,.5,1/3]],[worked,1,[0,0,3,2],[null,0,0]],[transfer,.4,[2,1,1,0],[2/3,1,.5]],[transfer,.7,[1,1,1,1],[.5,.5,.5]],[transfer,.9,[0,0,2,2],[null,0,0]]]){const m=metricsAt(rows,t);assert.deepEqual([m.TP,m.FP,m.TN,m.FN],counts);assert.deepEqual([m.precision,m.recall,m.fpr],ratios);}
assert.equal(auc(worked),.75);assert.equal(auc(transfer),.625);
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
const near=(x,y)=>assert.ok(Math.abs(Number(x)-y)<1e-8,`${x} != ${y}`);
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  const dataset=await(await context.request.get(base+'/aifn/data/credit.json')).json(),a=analyzeFinance(dataset.records);
  await page.goto(base+'/aifn/studio#10');await page.waitForSelector('[data-aifn-data-state="ready"]');
  const audit=page.locator('#af-viz [data-aifn-denominator-audit]');await audit.locator('summary').focus();await page.keyboard.press('Enter');assert.ok(await audit.evaluate(el=>el.open));
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const s=getComputedStyle(document.querySelector('#af-pane-concept')),now=s.color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   for(const t of [.1,.2,.3,.4,.5,.6,.7,.8,.9]){
    await page.locator('#af-setting').evaluate((el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input',{bubbles:true}));},t);
    assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const m=metricsAt(a.classification.scores,t),trace=await audit.locator('[data-aifn-denominator-trace]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([Number(trace.threshold),Number(trace.review),Number(trace.bad),Number(trace.good)],[t,m.TP+m.FP,m.TP+m.FN,m.FP+m.TN]);
    assert.deepEqual([trace.precision,trace.recall,trace.fpr],[m.precision,m.recall,m.fpr].map(x=>x===null?'unavailable':String(x)));
    const widths=await audit.locator('[data-aifn-denominator-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));assert.deepEqual(widths,[m.precision??0,m.recall??0,m.fpr??0].map(x=>x*250));
    const cells=await audit.locator('tbody tr').evaluateAll(xs=>xs.map(x=>Array.from(x.querySelectorAll('td')).map(td=>td.textContent)));
    assert.deepEqual(cells.map(r=>r.slice(1,3).map(Number)),[[m.TP,m.TP+m.FP],[m.TP,m.TP+m.FN],[m.FP,m.FP+m.TN]]);if(m.precision===null)assert.match(cells[0][3],/tidak terdefinisi/);
    const marker=await page.locator('#af-viz [data-course-visual] circle').evaluate(el=>[Number(el.getAttribute('cx')),Number(el.getAttribute('cy'))]);near(marker[0],65+m.fpr*430);near(marker[1],230-m.recall*190);
    assert.equal(Number(await page.locator('#af-viz [data-aifn-auc]').getAttribute('data-aifn-auc')),a.classification.auc);
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(m.recall>=.5?'safe':'revise'));}
    const focus=await page.locator('#af-reason').evaluate(el=>{const s=getComputedStyle(el);return{active:document.activeElement===el,style:s.outlineStyle,width:parseFloat(s.outlineWidth)};});assert.ok(focus.active);assert.notEqual(focus.style,'none');assert.ok(focus.width>=2);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const box=await page.locator('#'+id).boundingBox();assert.ok(box.height>=44&&box.width>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.equal(await page.locator('#af-viz [data-course-visual] title').count(),1);assert.match(await page.locator('#af-viz [data-course-visual] desc').textContent(),/tabel/);
    results.push({width,theme,t,trace,widths,marker,focus});
   }
   await page.locator('#af-setting').focus();await page.keyboard.press('Home');assert.equal(await page.locator('#af-setting').inputValue(),'0.1');await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#af-setting').inputValue(),'0.2');
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await page.screenshot({path:`output/playwright/aifn-s10-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-pane="concept"] > section > details > summary').click();assert.match(await page.locator('#af-pane-concept').innerText(),/4,5\/6 = 0,75/);
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/P Good 0,30/);for(let i=0;i<4;i++){await page.locator(`[data-af-step="${i}"]`).click();assert.ok(await page.locator('[data-aifn-guided]').isVisible());}
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S10: penyebut alarm bukan Good');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'S10: penyebut alarm bukan Good');
  await page.goto(base+'/aifn/studio?mode=teach#10');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/2,5\/4 = 0,625/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();
  await page.locator('#af-viz [data-aifn-denominator-audit] summary').click();
  for(const t of [.1,.5,.9]){await page.locator('#af-setting').evaluate((el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input',{bubbles:true}));},t);assert.equal(await page.locator('#af-viz [data-aifn-denominator-trace]').getAttribute('data-threshold'),String(t));assert.ok(await page.locator('#af-viz [data-course-visual]').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,54);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload and three thresholds',fixtures:'worked six counts, transfer three matrices, two AUCs'};await fs.writeFile(`output/playwright/aifn-s10-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,teacher:true,notes:true,offline:report.offline,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0)}));
}finally{await browser.close();}
