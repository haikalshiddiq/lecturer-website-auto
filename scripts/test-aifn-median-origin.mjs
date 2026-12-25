import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const cases={train:{median:200,fit:2,test:0,raw:[100,'[kosong]',300,900,1100]},all:{median:600,fit:4,test:2,raw:[100,'[kosong]',300,900,1100]},same:{median:200,fit:4,test:2,raw:[100,'[kosong]',300,100,300]}};
const median=xs=>{const a=[...xs].sort((x,y)=>x-y);return(a[(a.length-1)>>1]+a[a.length>>1])/2;};
assert.equal(median([6,18]),12);assert.equal(median([6,6,18,18]),12);
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#3');await page.waitForSelector('[data-aifn-data-state="ready"]');
  const model=await page.locator('[data-aifn-data-state="ready"]').evaluate(el=>[el.dataset.aifnN,el.dataset.aifnMae,el.dataset.aifnAuc]);
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   for(const [value,e] of Object.entries(cases)){
    await page.locator('#af-setting').selectOption(value);assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const trace=await page.locator('#af-viz [data-aifn-imputation]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([trace.aifnImputation,+trace.median,+trace.fitCount,+trace.testFit],[value,e.median,e.fit,e.test]);
    const origin=await page.locator('#af-viz [data-aifn-median-origin]').evaluate(el=>({...el.dataset}));assert.deepEqual([origin.case,+origin.trainFit,+origin.testFit],[value,2,e.test]);
    const rows=await page.locator('#af-viz > div > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
    assert.equal(rows.length,5);assert.deepEqual(rows.map(r=>r[0]),['T1 / train','T2 / train','T3 / train','E1 / test','E2 / test']);assert.deepEqual(rows.map(r=>r[1]),e.raw.map(String));assert.deepEqual(rows.map(r=>r[3]),e.raw.map(x=>String(x==='[kosong]'?e.median:x)));
    assert.deepEqual(rows.map(r=>r[2]),['Ya: train','Tidak: nilai hilang','Ya: train',...Array(2).fill(e.test?'YA: bocor dari test':'Tidak: test ditahan')]);
    const widths=await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>+x.getAttribute('width')));assert.deepEqual(widths,[200/e.median*250,250,250,e.test?250:0]);
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(e.test?'revise':'safe'));}
    const focus=await page.locator('#af-reason').evaluate(el=>({active:document.activeElement===el,outline:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.ok(focus.active&&focus.outline!=='none'&&focus.width>=2);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const b=await page.locator('#'+id).boundingBox();assert.ok(b.width>=44&&b.height>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.deepEqual(await page.locator('[data-aifn-data-state="ready"]').evaluate(el=>[el.dataset.aifnN,el.dataset.aifnMae,el.dataset.aifnAuc]),model);
    results.push({width,theme,value,trace,widths,focus});
   }
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const now=getComputedStyle(document.querySelector('#af-pane-concept')).color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await page.screenshot({path:`output/playwright/aifn-median-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]');assert.equal(await page.locator('#af-setting').inputValue(),'same');
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/H1\/H2=6\/18/);for(let i=0;i<4;i++)await page.locator(`[data-af-step="${i}"]`).click();assert.match(await page.locator('#af-pane-practice').innerText(),/D1\/D2\/D3/);
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('Median 12 sama; H1/H2 tetap terlarang ikut fit');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'Median 12 sama; H1/H2 tetap terlarang ikut fit');
  await page.goto(base+'/aifn/studio?mode=teach#3');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/kedua median transfer 12/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();for(const [value,e] of Object.entries(cases)){await page.locator('#af-setting').selectOption(value);assert.equal(await page.locator('#af-viz [data-aifn-imputation]').getAttribute('data-median'),String(e.median));assert.equal(await page.locator('#af-viz [data-aifn-median-origin]').getAttribute('data-test-fit'),String(e.test));}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,18);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload, all three cards'};await fs.writeFile(`output/playwright/aifn-median-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0),offline:report.offline}));
}finally{await browser.close();}
