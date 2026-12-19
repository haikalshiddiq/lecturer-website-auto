import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {metricsAt} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const rows=[['P1','P',0,.8],['P2','P',0,.2],['P3','P',1,.9],['P4','P',1,.7],['Q1','Q',0,.3],['Q2','Q',0,.1],['Q3','Q',1,.6],['Q4','Q',1,.4]].map(([id,group,actual,score])=>({id,group,actual,score}));
const transfer=[['R',1,.9],['R',1,.7],['R',1,.2],['R',0,.8],['S',0,.9],['S',0,.3],['S',1,.4],['S',0,.1]].map(([group,actual,score])=>({group,actual,score}));
const keys=['TP','FP','TN','FN','accuracy','fpr','recall'];
for(const [data,group,expected] of [[rows,'P',[2,1,1,0,.75,.5,1]],[rows,'Q',[1,0,2,1,.75,0,.5]],[transfer,'R',[2,1,0,1,.5,1,2/3]],[transfer,'S',[0,1,2,1,.5,1/3,0]]]){const m=metricsAt(data.filter(r=>r.group===group),.5);assert.deepEqual(keys.map(k=>m[k]),expected);}
assert.deepEqual(keys.slice(0,5).map(k=>metricsAt(rows,.5)[k]),[3,1,3,1,.75]);
assert.deepEqual(keys.slice(0,5).map(k=>metricsAt(transfer,.5)[k]),[2,2,2,2,.5]);
const ledger=rows.map(r=>[r.id+' / '+r.group,r.actual?'Bad':'Good',String(r.score),r.score>=.5?r.actual?'TP':'FP':r.actual?'FN':'TN']);
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#16');await page.waitForSelector('[data-aifn-data-state="ready"]');
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   for(const value of ['audit','score']){
    await page.locator('#af-setting').selectOption(value);assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const audit=value==='audit',trace=await page.locator('#af-viz [data-aifn-synthesis-trace]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([trace.package,trace.n,trace.accuracy,trace.fprP,trace.fprQ],[value,'8','0.75',audit?'0.5':'unavailable',audit?'0':'unavailable']);
    const widths=await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));assert.deepEqual(widths,audit?[250,0,0,250]:[250,250/3,250,250/3]);
    const detail=page.locator('#af-viz [data-aifn-synthesis-audit]');if(!await detail.evaluate(el=>el.open)){await detail.locator('summary').focus();await page.keyboard.press('Enter');}
    if(audit)assert.deepEqual(await detail.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent))),ledger);else{assert.equal(await detail.locator('table').count(),0);assert.match(await detail.innerText(),/Minta jejak ID/);}
    const table=page.locator('#af-viz > div > .af-table-wrap');
    const actual=await table.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
    assert.deepEqual(actual,audit?[['P','2 / 1 / 1 / 0','2 / 2','0,75','0,5','1'],['Q','1 / 0 / 2 / 1','2 / 2','0,75','0','0,5']]:[['Tidak disertakan',...Array(5).fill('Belum dapat diperiksa')]]);
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(audit?'safe':'revise'));}
    const focus=await page.locator('#af-reason').evaluate(el=>({active:document.activeElement===el,outline:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.ok(focus.active&&focus.outline!=='none'&&focus.width>=2);
    await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await detail.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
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
   await page.locator('#af-setting').selectOption('audit');await page.screenshot({path:`output/playwright/aifn-s16-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/R1 Bad 0,9/);assert.match(await page.locator('#af-pane-practice').innerText(),/s16-transfer.md/);for(let i=0;i<4;i++)await page.locator(`[data-af-step="${i}"]`).click();
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S16: same accuracy is not same FPR; unknown not zero');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.match(await page.locator('#af-notes').inputValue(),/unknown not zero/);
  await page.goto(base+'/aifn/studio?mode=teach#16');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/Good 3, Bad 1/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();for(const value of ['audit','score']){await page.locator('#af-setting').selectOption(value);assert.equal(await page.locator('#af-viz [data-aifn-synthesis-trace]').getAttribute('data-package'),value);assert.ok(await page.locator('#af-viz svg').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,12);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload and both packages',worked:metricsAt(rows,.5),transfer:metricsAt(transfer,.5)};await fs.writeFile(`output/playwright/aifn-s16-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0),offline:report.offline}));
}finally{await browser.close();}
