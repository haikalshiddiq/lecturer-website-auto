import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance,metricsAt} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const source=JSON.parse(await fs.readFile('public/aifn/data/credit.json','utf8')),a=analyzeFinance(source.records),m=metricsAt(a.classification.scores,.5);
for(const rows of [[[0,.2],[1,.5],[0,.7],[1,.4]],[[0,.6],[1,.3],[0,.1],[1,.8]]]){
 const q=metricsAt(rows.map(([actual,score])=>({actual,score})),.5);assert.deepEqual(['TP','FP','TN','FN'].map(k=>q[k]),[1,1,1,1]);
}
assert.ok(m.FN>0,'The missing-FN audit requires a real nonzero FN reference');
const browser=await chromium.launch({headless:true}),results=[],errors=[];
const set=async(page,value)=>page.locator('#af-setting').selectOption(value);
const format=v=>v.toLocaleString('id-ID',{maximumFractionDigits:3});
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#8');await page.waitForSelector('[data-aifn-data-state="ready"]');
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const s=getComputedStyle(document.querySelector('#af-pane-concept')),now=s.color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   const audit=page.locator('#af-viz [data-aifn-exam-audit]');assert.ok(!await audit.evaluate(el=>el.open));await audit.locator('summary').focus();await page.keyboard.press('Enter');assert.ok(await audit.evaluate(el=>el.open));
   for(const value of ['honest','leak','missing']){
    await set(page,value);assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const missing=value==='missing',leaked=value==='leak',count=a.classification.scores.length;
    const trace=await page.locator('#af-viz [data-aifn-exam-trace]').evaluate(el=>({...el.dataset}));
    assert.equal(trace.package,value);assert.equal(Number(trace.count),count);assert.equal(Number(trace.total),count-(missing?m.FN:0));assert.equal(Number(trace.reportedFn),missing?0:m.FN);assert.equal(Number(trace.actualFn),m.FN);assert.equal(Number(trace.leaked),Number(leaked));
    const widths=await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));assert.deepEqual(widths,[missing?0:250,leaked?0:250,250]);
    assert.deepEqual(await page.locator('#af-viz > div > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent))),['TP','FP','TN','FN'].map(k=>[k,String(missing&&k==='FN'?0:m[k]),String(m[k])]));
    const tables=audit.locator('table'),r=a.regression.rows[0];assert.equal(await tables.count(),2);
    assert.match(await tables.nth(0).innerText(),new RegExp('Satu residual: baris '+a.split.testRows[0]));
    assert.ok((await tables.nth(0).innerText()).includes(`${format(r.actual)} − ${format(r.predicted)} = ${format(r.actual-r.predicted)}`));
    assert.deepEqual(await tables.nth(1).locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent))),a.classification.scores.slice(0,3).map(x=>[String(x.sourceRow),x.actual?'bad':'good',x.score.toLocaleString('id-ID',{maximumFractionDigits:6}),x.score>=.5?x.actual?'TP':'FP':x.actual?'FN':'TN']));
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(value==='honest'?'safe':'revise'));}
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const box=await page.locator('#'+id).boundingBox();assert.ok(box.height>=44&&box.width>=44);}
    const focus=await page.locator('#af-reason').evaluate(el=>{const s=getComputedStyle(el);return{active:document.activeElement===el,style:s.outlineStyle,width:parseFloat(s.outlineWidth)};});assert.ok(focus.active);assert.notEqual(focus.style,'none');assert.ok(focus.width>=2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.equal(await page.locator('#af-viz svg title').count(),1);assert.ok((await page.locator('#af-viz svg desc').textContent()).includes('Tabel'));
    results.push({width,theme,value,trace,widths,focus});
   }
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results[results.length-1].contrast=contrast;
   await page.screenshot({path:`output/playwright/aifn-s08-${label}-${width}-${theme}.png`,fullPage:true});await audit.locator('summary').click();assert.ok(!await audit.evaluate(el=>el.open));
  }
  await page.locator('[data-af-pane="concept"] > section > details > summary').click();assert.match(await page.locator('#af-pane-concept').innerText(),/TP=2, FP=0, TN=2, FN=0/);
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/P good 0,60/);
  for(let i=0;i<4;i++){await page.locator(`[data-af-step="${i}"]`).click();assert.ok(await page.locator('[data-aifn-guided]').isVisible());}
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S08: SUM cocok belum membuktikan isi benar');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'S08: SUM cocok belum membuktikan isi benar');
  await page.goto(base+'/aifn/studio?mode=teach#8');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/P FP, Q FN, R TN, S TP/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();
  for(const value of ['honest','leak','missing']){await set(page,value);assert.equal(await page.locator('#af-viz [data-aifn-exam-trace]').getAttribute('data-package'),value);assert.ok(await page.locator('#af-viz [data-course-visual]').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,18);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload and all three cards'};await fs.writeFile(`output/playwright/aifn-s08-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,teacher:true,notes:true,offline:report.offline,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0)}));
}finally{await browser.close();}
