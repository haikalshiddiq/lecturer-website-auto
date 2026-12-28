import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {analyzeFinance} from '../src/scripts/aifn-finance-engine.js';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const source=JSON.parse(await fs.readFile('public/aifn/data/credit.json','utf8'));
const model=analyzeFinance(source.records),row=source.records.find(r=>r.sourceRow===model.split.testRows[0]);
const pool=['duration','amount','log1p(amount)','installmentRate','existingCredits','risk'];
const fmt=(x,d=6)=>x.toLocaleString('id-ID',{maximumFractionDigits:d});
assert.equal(fmt(Math.log1p(100)),'4,615121');assert.equal(fmt(Math.log1p(6)),'1,94591');assert.equal(fmt(Math.log1p(18)),'2,944439');
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#4');await page.waitForSelector('[data-aifn-data-state="ready"]');
  const metrics=await page.locator('[data-aifn-data-state="ready"]').evaluate(el=>[el.dataset.aifnN,el.dataset.aifnMae,el.dataset.aifnAuc]);
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   for(const value of ['amount','default']){
    const amount=value==='amount',counts=amount?[3,2,1]:[4,1,1];
    await page.locator('#af-setting').selectOption(value);assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const audit=page.locator('#af-viz [data-aifn-role-audit]');
    if(!await audit.evaluate(el=>el.open)){await audit.locator('summary').focus();await page.keyboard.press('Enter');}
    const trace=await audit.locator('[data-aifn-role-trace]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([trace.target,+trace.sourceRow,+trace.features,+trace.forbidden,+trace.unused,+trace.amount,+trace.logAmount],[amount?'amount':'risk',row.sourceRow,...counts,row.amount,Math.log1p(row.amount)]);
    const rows=await audit.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
    assert.deepEqual(rows.map(r=>r[0]),pool);assert.deepEqual(rows.map(r=>r[1]),pool.map(k=>k==='log1p(amount)'?fmt(Math.log1p(row.amount)):String(row[k])));
    assert.deepEqual(rows.map(r=>r[2]),amount?['X: kandidat model','DILARANG di X: target / turunannya','DILARANG di X: target / turunannya','X: kandidat model','X: kandidat model','Tidak dipakai oleh model ini']:['X: kandidat model','Tidak dipakai oleh model ini','X: kandidat model','X: kandidat model','X: kandidat model','DILARANG di X: target / turunannya']);
    const widths=await audit.locator('[data-aifn-role-bars] rect').evaluateAll(xs=>xs.map(x=>+x.getAttribute('width')));assert.deepEqual(widths,counts.map(x=>x/Math.max(...counts)*250));
    assert.match(await audit.innerText(),/tidak membuktikan nilai diketahui sebelum keputusan/);
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(amount?'safe':'revise'));}
    const focus=await page.locator('#af-reason').evaluate(el=>({active:document.activeElement===el,outline:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.ok(focus.active&&focus.outline!=='none'&&focus.width>=2);
    await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    for(const sel of ['#af-setting','#af-prediction','#af-reason','#af-zoom','#af-viz [data-aifn-role-audit] summary']){const b=await page.locator(sel).boundingBox();assert.ok(b.width>=44&&b.height>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.deepEqual(await page.locator('[data-aifn-data-state="ready"]').evaluate(el=>[el.dataset.aifnN,el.dataset.aifnMae,el.dataset.aifnAuc]),metrics);
    results.push({width,theme,value,trace,widths,focus});
   }
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const now=getComputedStyle(document.querySelector('#af-pane-concept')).color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await page.screenshot({path:`output/playwright/aifn-target-roles-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]');assert.equal(await page.locator('#af-setting').inputValue(),'default');
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/P\/Q duration 6\/18/);for(let i=0;i<4;i++)await page.locator(`[data-af-step="${i}"]`).click();assert.match(await page.locator('#af-pane-practice').innerText(),/ln\(7\)\/ln\(19\)/);
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('Target duration: tolak duration dan turunannya; waktu risk belum terbukti');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.match(await page.locator('#af-notes').inputValue(),/waktu risk belum terbukti/);
  await page.goto(base+'/aifn/studio?mode=teach#4');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/3\/2\/1 versus 4\/1\/1/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();for(const value of ['amount','default']){await page.locator('#af-setting').selectOption(value);assert.equal(await page.locator('#af-viz [data-aifn-role-trace]').getAttribute('data-features'),value==='amount'?'3':'4');}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,12);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload, both targets'};await fs.writeFile(`output/playwright/aifn-target-roles-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0),offline:report.offline}));
}finally{await browser.close();}
