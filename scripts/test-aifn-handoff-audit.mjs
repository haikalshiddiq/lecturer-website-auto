import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance,metricsAt} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const fixture=(scores,actual)=>scores.map((score,i)=>({score,actual:actual[i]}));
const worked=metricsAt(fixture([.8,.7,.6,.2,.1],[1,0,0,1,0]),.5);
assert.deepEqual([worked.TP,worked.FP,worked.TN,worked.FN,worked.precision,worked.recall],[1,2,1,1,1/3,1/2]);
const transfer=fixture([.85,.65,.55,.25,.1],[1,0,1,0,0]);
for(const [threshold,counts,precision,recall] of [[.5,[2,1,2,0],2/3,1],[.9,[0,0,3,2],null,0]]){const m=metricsAt(transfer,threshold);assert.deepEqual(['TP','FP','TN','FN'].map(k=>m[k]),counts);assert.equal(m.precision,precision);assert.equal(m.recall,recall);}
const source=JSON.parse(await fs.readFile('public/aifn/data/credit.json','utf8')),a=analyzeFinance(source.records),m=metricsAt(a.classification.scores,.5);
assert.notEqual(m.precision,m.recall);
const ledger=['TP','FP','TN','FN'].map(k=>{const xs=a.classification.scores.filter(x=>(x.score>=.5?(x.actual?'TP':'FP'):(x.actual?'FN':'TN'))===k);return[k,xs.map(x=>x.sourceRow).join(', ')||'Tidak ada',String(xs.length)];});
assert.equal(new Set(ledger.flatMap(r=>r[1]==='Tidak ada'?[]:r[1].split(', '))).size,a.classification.scores.length);
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#15');await page.waitForSelector('[data-aifn-data-state="ready"]');
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   for(const value of ['complete','denominator','missing']){
    await page.locator('#af-setting').selectOption(value);assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const available=value!=='missing',ok=value==='complete',trace=await page.locator('#af-viz [data-aifn-handoff-trace]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([trace.package,trace.available,trace.tp,trace.fp,trace.fn,trace.denominator,trace.precision,trace.claim,trace.match],[value,String(available),...['TP','FP','FN'].map(k=>available?String(m[k]):'unavailable'),available?String(m.TP+m.FP):'unavailable',available?String(m.precision):'unavailable',String(value==='denominator'?m.recall:m.precision),String(ok)]);
    const widths=await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));assert.deepEqual(widths,[available?250:0,available?250:0,ok?250:0]);
    const audit=page.locator('#af-viz [data-aifn-handoff-audit]');if(!await audit.evaluate(el=>el.open)){await audit.locator('summary').focus();await page.keyboard.press('Enter');}
    if(available)assert.deepEqual(await audit.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent))),ledger);else{assert.equal(await audit.locator('table').count(),0);assert.match(await audit.innerText(),/Minta artefak/);}
    assert.match(await audit.innerText(),/rerun oleh rekan belum diamati/);
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(ok?'safe':'revise'));}
    const focus=await page.locator('#af-reason').evaluate(el=>({active:document.activeElement===el,outline:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.ok(focus.active&&focus.outline!=='none'&&focus.width>=2);
    await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const box=await page.locator('#'+id).boundingBox();assert.ok(box.width>=44&&box.height>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    results.push({width,theme,value,trace,widths,focus});
   }
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const now=getComputedStyle(document.querySelector('#af-pane-concept')).color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await page.locator('#af-setting').selectOption('complete');await page.screenshot({path:`output/playwright/aifn-s15-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-pane="concept"] > section > details > summary').click();assert.match(await page.locator('#af-pane-concept').innerText(),/1\/3, recall = 1\/\(1\+1\) = 1\/2/);
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/s15-transfer.md/);for(let i=0;i<4;i++)await page.locator(`[data-af-step="${i}"]`).click();
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S15: precision 2/3; rerun belum diamati');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.match(await page.locator('#af-notes').inputValue(),/rerun belum diamati/);
  await page.goto(base+'/aifn/studio?mode=teach#15');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/precision 0\/0 tidak terdefinisi/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();for(const value of ['complete','denominator','missing']){await page.locator('#af-setting').selectOption(value);assert.equal(await page.locator('#af-viz [data-aifn-handoff-trace]').getAttribute('data-package'),value);assert.ok(await page.locator('#af-viz svg').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,18);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload and all three packages',worked,transfer:[metricsAt(transfer,.5),metricsAt(transfer,.9)]};await fs.writeFile(`output/playwright/aifn-s15-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0),offline:report.offline}));
}finally{await browser.close();}
