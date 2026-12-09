import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const near=(x,y)=>assert.ok(Math.abs(Number(x)-y)<1e-10,`${x} != ${y}`),sigmoid=x=>1/(1+Math.exp(-Math.max(-40,Math.min(40,x))));
const fixture=(duration,installment,credits)=>{const z=[(duration-12)/6,Math.log1p(100)-Math.log(101),installment-2,credits-1],parts=z.map((x,j)=>x*[.6,-.4,.2,.1][j]),sum=parts.reduce((s,x)=>s+x,0);return{z,parts,sum,logit:-1+sum,score:sigmoid(-1+sum),delta:sigmoid(-1+sum)-sigmoid(-1)};};
for(const [inputs,sum,logit,score,delta] of [[[18,1,2],.5,-.5,.377541,.108599],[[6,3,1],-.4,-1.4,.197816,-.071125],[[12,2,1],0,-1,.268941,0]]){const f=fixture(...inputs);near(f.sum,sum);near(f.logit,logit);assert.equal(Number(f.score.toFixed(6)),score);assert.equal(Number(f.delta.toFixed(6)),delta);}
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  const dataset=await(await context.request.get(base+'/aifn/data/credit.json')).json(),a=analyzeFinance(dataset.records),model=a.classification;
  await page.goto(base+'/aifn/studio#11');await page.waitForSelector('[data-aifn-data-state="ready"]');
  const audit=page.locator('#af-viz [data-aifn-logit-audit]');await audit.locator('summary').focus();await page.keyboard.press('Enter');assert.ok(await audit.evaluate(el=>el.open));
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const s=getComputedStyle(document.querySelector('#af-pane-concept')),now=s.color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   for(const value of [0,.1,.2,.3,.4,.5,.6,.7,.8,.9,1]){
    await page.locator('#af-setting').evaluate((el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input',{bubbles:true}));},value);
    assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const i=Math.floor(value*(model.scores.length-1)),s=model.scores[i],r=dataset.records.find(r=>r.sourceRow===s.sourceRow),raw=[r.duration,Math.log1p(r.amount),r.installmentRate,r.existingCredits],parts=raw.map((x,j)=>(x-model.normalization.means[j])/model.normalization.scales[j]*model.weights[j+1]),sum=parts.reduce((s,x)=>s+x,0),logit=model.weights[0]+sum,reference=sigmoid(model.weights[0]);
    const trace=await audit.locator('[data-aifn-logit-trace]').evaluate(el=>({...el.dataset}));
    assert.equal(Number(trace.sourceRow),s.sourceRow);assert.equal(Number(trace.index),i);
    for(const [key,val] of Object.entries({intercept:model.weights[0],sum,logit,baseScore:reference,score:s.score,delta:s.score-reference}))near(trace[key],val);
    const widths=await audit.locator('[data-aifn-logit-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));near(widths[0],reference*250);near(widths[1],s.score*250);
    const ymax=Math.max(1,...parts),ymin=Math.min(0,...parts),marks=await page.locator('#af-viz .af-diagram-surface > svg rect').evaluateAll(xs=>xs.map(x=>[Number(x.getAttribute('x')),Number(x.getAttribute('y'))]));
    assert.equal(marks.length,4);marks.forEach(([x,y],j)=>{near(x,65+(j+1)/4*430-3);near(y,230-(parts[j]-ymin)/(ymax-ymin)*190-3);});
    const cells=await page.locator('#af-viz > div > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(r=>Array.from(r.querySelectorAll('td')).map(x=>x.textContent)));
    assert.equal(cells.length,4);assert.deepEqual(cells.map(r=>r[6]),parts.map(x=>x.toLocaleString('id-ID',{maximumFractionDigits:3})));
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(sum>=0?'safe':'revise'));}
    const focus=await page.locator('#af-reason').evaluate(el=>{const s=getComputedStyle(el);return{active:document.activeElement===el,style:s.outlineStyle,width:parseFloat(s.outlineWidth)};});assert.ok(focus.active);assert.notEqual(focus.style,'none');assert.ok(focus.width>=2);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const b=await page.locator('#'+id).boundingBox();assert.ok(b.height>=44&&b.width>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.equal(await page.locator('#af-viz [data-course-visual] title').count(),2);assert.equal(await page.locator('#af-viz [data-course-visual] desc').count(),2);
    results.push({width,theme,value,trace,widths,marks,focus});
   }
   await page.locator('#af-setting').focus();await page.keyboard.press('Home');assert.equal(await page.locator('#af-setting').inputValue(),'0');await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#af-setting').inputValue(),'0.1');
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await page.screenshot({path:`output/playwright/aifn-s11-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-pane="concept"] > section > details > summary').click();assert.match(await page.locator('#af-pane-concept').innerText(),/0,108599/);
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/s11-transfer.md/);for(let i=0;i<4;i++){await page.locator(`[data-af-step="${i}"]`).click();assert.ok(await page.locator('[data-aifn-guided]').isVisible());}
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S11: logit bukan poin persentase');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'S11: logit bukan poin persentase');
  await page.goto(base+'/aifn/studio?mode=teach#11');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/0,197816/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();await page.locator('#af-viz [data-aifn-logit-audit] summary').click();
  for(const value of [0,.5,1]){await page.locator('#af-setting').evaluate((el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input',{bubbles:true}));},value);assert.equal(Number(await page.locator('#af-viz [data-aifn-logit-trace]').getAttribute('data-index')),Math.floor(value*199));assert.ok(await page.locator('#af-viz .af-diagram-surface > svg').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,66);assert.ok(results.some(r=>Number(r.trace.sum)>=0)&&results.some(r=>Number(r.trace.sum)<0));
 const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload and three observations',fixtures:'W/P/Q normalized, contributions, logit, sigmoid and deltas'};await fs.writeFile(`output/playwright/aifn-s11-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,teacher:true,notes:true,offline:report.offline,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0)}));
}finally{await browser.close();}
