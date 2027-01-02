import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const rounded=x=>Math.floor(x*10+.5)/10;
const outcome=(r,t,round=false)=>(round?rounded(r.score):r.score)>=t?r.actual?'TP':'FP':r.actual?'FN':'TN';
const counts=(rows,t,round=false)=>rows.reduce((m,r)=>{m[outcome(r,t,round)]++;return m;},{TP:0,FP:0,TN:0,FN:0});
for(const [rows,t,full,round] of [
 [[[0,.499],[1,.501],[1,.500],[0,.449]],.5,[2,0,2,0],[2,1,1,0]],
 [[[1,.699],[0,.701],[1,.700],[0,.649]],.7,[1,1,1,1],[2,1,1,0]]
]){const fixture=rows.map(([actual,score])=>({actual,score}));assert.deepEqual(Object.values(counts(fixture,t)),full);assert.deepEqual(Object.values(counts(fixture,t,true)),round);assert.equal(fixture.filter(r=>outcome(r,t)!==outcome(r,t,true)).length,1);}
assert.equal(.499>=.5,false);assert.equal(.501>=.5,true);assert.equal(.500>=.5,true);assert.equal(rounded(.499),rounded(.501));
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  const dataset=await(await context.request.get(base+'/aifn/data/credit.json')).json(),a=analyzeFinance(dataset.records),scores=a.classification.scores;
  await page.goto(base+'/aifn/studio#6');await page.waitForSelector('[data-aifn-data-state="ready"]');
  const audit=page.locator('#af-viz [data-aifn-rounding-audit]');await audit.locator('summary').focus();await page.keyboard.press('Enter');assert.ok(await audit.evaluate(el=>el.open));
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const now=getComputedStyle(document.querySelector('#af-pane-concept')).color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   for(const t of [.1,.2,.3,.4,.5,.6,.7,.8,.9]){
    await page.locator('#af-setting').evaluate((el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input',{bubbles:true}));},t);
    assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const m=counts(scores,t),r=counts(scores,t,true),flipped=scores.filter(x=>outcome(x,t)!==outcome(x,t,true));
    const trace=await audit.locator('[data-aifn-rounding-trace]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([+trace.threshold,+trace.count,+trace.changed,+trace.fullReview,+trace.roundedReview,+trace.fullFn,+trace.roundedFn],[t,scores.length,flipped.length,m.TP+m.FP,r.TP+r.FP,m.FN,r.FN]);assert.equal(trace.changedIds,flipped.map(x=>x.sourceRow).join(','));
    const values=[m.TP+m.FP,r.TP+r.FP,m.FN,r.FN],widths=await audit.locator('[data-aifn-rounding-bars] rect').evaluateAll(xs=>xs.map(x=>+x.getAttribute('width')));assert.deepEqual(widths,values.map(x=>x/Math.max(1,...values)*250));
    const rows=await audit.locator('tbody tr').evaluateAll(xs=>xs.map(x=>[...x.querySelectorAll('td')].map(td=>td.textContent)));
    if(flipped.length)assert.deepEqual(rows,flipped.slice(0,3).map(x=>[String(x.sourceRow),x.actual?'bad':'good',x.score.toLocaleString('id-ID',{maximumFractionDigits:9}),rounded(x.score).toLocaleString('id-ID',{maximumFractionDigits:1}),outcome(x,t),outcome(x,t,true)]));
    else assert.deepEqual(rows,[['Tidak ada perubahan','Label tetap','Skor tetap','Hanya pembanding','Jalur sama','Jalur sama']]);
    const main=await page.locator('#af-viz > [data-aifn-data-state] > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(x=>[...x.querySelectorAll('td')].map(td=>td.textContent)));assert.deepEqual(main,[['bad',String(m.TP),String(m.FN)],['good',String(m.FP),String(m.TN)]]);
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');const text=await page.locator('#af-reason-result').innerText();assert.equal(text.startsWith('Alasan pilihan tepat.'),answer===(flipped.length===0?'safe':'revise'));assert.ok(text.includes(`${flipped.length} dari ${scores.length}`));}
    const focus=await page.locator('#af-reason').evaluate(el=>({active:document.activeElement===el,style:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.ok(focus.active);assert.notEqual(focus.style,'none');assert.ok(focus.width>=2);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const box=await page.locator('#'+id).boundingBox();assert.ok(box.width>=44&&box.height>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.deepEqual(await page.locator('[data-aifn-data-state="ready"]').evaluate(el=>[+el.dataset.aifnN,+el.dataset.aifnMae,+el.dataset.aifnAuc]),[scores.length,a.regression.mae,a.classification.auc]);
    assert.equal(await audit.locator('svg title').count(),1);assert.equal(await audit.locator('svg desc').count(),1);
    results.push({width,theme,t,trace,widths,focus});
   }
   await page.locator('#af-setting').focus();await page.keyboard.press('Home');assert.equal(await page.locator('#af-setting').inputValue(),'0.1');await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#af-setting').inputValue(),'0.2');
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   const contrast=await audit.evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await audit.scrollIntoViewIfNeeded();await page.screenshot({path:`output/playwright/aifn-rounding-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/P bad 0,699/);for(let i=0;i<4;i++)await page.locator(`[data-af-step="${i}"]`).click();
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('Presisi P FN→TP; format bukan ROUND; bukan model lebih baik');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'Presisi P FN→TP; format bukan ROUND; bukan model lebih baik');assert.equal(await page.locator('#af-setting').inputValue(),'0.2');
  await page.goto(base+'/aifn/studio?mode=teach#6');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/P FN→TP/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();await page.locator('#af-viz [data-aifn-rounding-audit] summary').click();
  for(const t of [.1,.5,.9]){await page.locator('#af-setting').evaluate((el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input',{bubbles:true}));},t);const flip=scores.filter(r=>outcome(r,t)!==outcome(r,t,true));assert.equal(await page.locator('#af-viz [data-aifn-rounding-trace]').getAttribute('data-changed'),String(flip.length));assert.ok(await page.locator('#af-viz [data-aifn-rounding-bars]').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,54);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload, 0.1/0.5/0.9',fixtures:'independent reducer: worked and transfer matrices, >= equality, rounded display collision'};await fs.writeFile(`output/playwright/aifn-rounding-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0),offline:report.offline}));
}finally{await browser.close();}
