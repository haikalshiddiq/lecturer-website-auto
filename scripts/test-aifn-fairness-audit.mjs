import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance,metricsAt} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const near=(x,y)=>assert.ok(Math.abs(Number(x)-y)<1e-10,`${x} != ${y}`),fmt=(x,d=3)=>x.toLocaleString('id-ID',{maximumFractionDigits:d});
for(const [good,bad,FP,TP,fpr,next,delta] of [[4,2,2,1,.5,.75,25],[16,4,4,2,.25,.3125,6.25],[3,2,0,1,0,1/3,100/3],[12,4,0,1,0,1/12,100/12]]){
 const TN=good-FP,FN=bad-TP;assert.ok(TN>0&&FN>=0);near(FP/good,fpr);near((FP+1)/good,next);near(100/good,delta);assert.equal(TN+FP+TP+FN,good+bad);
}
assert.equal(metricsAt([{actual:1,score:.8}],.5).fpr,null);
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  const dataset=await(await context.request.get(base+'/aifn/data/credit.json')).json(),a=analyzeFinance(dataset.records),scores=a.classification.scores;
  await page.goto(base+'/aifn/studio#12');await page.waitForSelector('[data-aifn-data-state="ready"]');
  const audit=page.locator('#af-viz [data-aifn-fairness-audit]');await audit.locator('summary').focus();await page.keyboard.press('Enter');assert.ok(await audit.evaluate(el=>el.open));
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const s=getComputedStyle(document.querySelector('#af-pane-concept')),now=s.color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   for(let value=0;value<=6;value++){
    await page.locator('#af-setting').evaluate((el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input',{bubbles:true}));},value);assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const t=.2+value*.1,groups=[r=>r.age<25,r=>r.age>=25].map((test,i)=>{const rows=scores.filter(test),m=metricsAt(rows,t);return{label:i?'age >= 25':'age < 25',count:rows.length,good:m.FP+m.TN,bad:m.TP+m.FN,review:m.TP+m.FP,...m};});
    const trace=await audit.locator('[data-aifn-fairness-trace]').evaluate(el=>({...el.dataset}));near(trace.threshold,t);near(trace.gap,Math.abs(groups[0].fpr-groups[1].fpr));assert.equal(Number(trace.totalFn),groups.reduce((s,g)=>s+g.FN,0));assert.equal(trace.zero,String(groups.every(g=>g.fpr===0)));
    const cells=await page.locator('#af-viz > div > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(r=>Array.from(r.querySelectorAll('td')).map(x=>x.textContent)));
    assert.deepEqual(cells,groups.map(g=>[g.label,g.count,g.good,g.bad,g.TP,g.FP,g.TN,g.FN,g.review,fmt(g.fpr)].map(String)));
    const sensitivity=await audit.locator('tbody tr').evaluateAll(xs=>xs.map(r=>Array.from(r.querySelectorAll('td')).map(x=>x.textContent)));
    assert.deepEqual(sensitivity,groups.map(g=>[g.label,`${g.FP} / ${g.good} = ${fmt(g.fpr,6)}`,`${g.FP+1} / ${g.good} = ${fmt((g.FP+1)/g.good,6)}`,`${fmt(1/g.good,6)} / ${fmt(100/g.good,3)} pp`]));
    const widths=await page.locator('#af-viz .af-diagram-surface > svg rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));groups.forEach((g,i)=>near(widths[i],g.fpr*250));
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(groups.every(g=>g.fpr===0)?'safe':'revise'));}
    const focus=await page.locator('#af-reason').evaluate(el=>{const s=getComputedStyle(el);return{active:document.activeElement===el,style:s.outlineStyle,width:parseFloat(s.outlineWidth)};});assert.ok(focus.active);assert.notEqual(focus.style,'none');assert.ok(focus.width>=2);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const b=await page.locator('#'+id).boundingBox();assert.ok(b.height>=44&&b.width>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.equal(await page.locator('#af-viz [data-course-visual] title').count(),1);assert.equal(await page.locator('#af-viz [data-course-visual] desc').count(),1);
    results.push({width,theme,value,trace,widths,focus});
   }
   await page.locator('#af-setting').focus();await page.keyboard.press('Home');assert.equal(await page.locator('#af-setting').inputValue(),'0');await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#af-setting').inputValue(),'1');
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;await page.screenshot({path:`output/playwright/aifn-s12-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-pane="concept"] > section > details > summary').click();assert.match(await page.locator('#af-pane-concept').innerText(),/0,3125/);
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/s12-responsible-ai.md/);for(let i=0;i<4;i++){await page.locator(`[data-af-step="${i}"]`).click();assert.ok(await page.locator('[data-aifn-guided]').isVisible());}
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S12: FPR nol bukan tanpa FN');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'S12: FPR nol bukan tanpa FN');
  await page.goto(base+'/aifn/studio?mode=teach#12');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/33,333/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();await page.locator('#af-viz [data-aifn-fairness-audit] summary').click();
  for(const value of [0,2,6]){await page.locator('#af-setting').evaluate((el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input',{bubbles:true}));},value);near(await page.locator('#af-viz [data-aifn-fairness-trace]').getAttribute('data-threshold'),.2+value*.1);assert.ok(await page.locator('#af-viz .af-diagram-surface > svg').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,42);assert.ok(results.some(r=>r.trace.zero==='true')&&results.some(r=>r.trace.zero==='false'));
 const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload and three thresholds',fixtures:'K/L/P/Q arithmetic and zero-Good guard'};await fs.writeFile(`output/playwright/aifn-s12-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,teacher:true,notes:true,offline:report.offline,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0)}));
}finally{await browser.close();}
