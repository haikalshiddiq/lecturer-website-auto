import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const mae=(actual,pred)=>actual.reduce((s,x,i)=>s+Math.abs(x-pred[i]),0)/actual.length;
assert.deepEqual([mae([6,18],[8,16]),mae([6,18],[10,14]),mae([12,24],[17,19]),mae([12,24],[13,23])],[2,4,5,1]);
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#14');await page.waitForSelector('[data-aifn-data-state="ready"]');
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   for(const rule of ['validation','test']){
    await page.locator('#af-setting').selectOption(rule);const valid=rule==='validation',values=valid?[20,60]:[40,10];
    const trace=await page.locator('#af-viz [data-aifn-selection-trace]').evaluate(el=>({...el.dataset}));assert.deepEqual([trace.chosen,Number(trace.validation),Number(trace.test)],[valid?'A':'B',...values]);
    assert.deepEqual(await page.locator('#af-viz svg rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),values.map(x=>x/Math.max(...values)*250));
    const audit=page.locator('#af-viz [data-aifn-selection-audit]');if(!await audit.evaluate(el=>el.open)){await audit.locator('summary').focus();await page.keyboard.press('Enter');}
    assert.deepEqual(await audit.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent))),[['validation 1',100,120,20,140,40],['validation 2',300,280,20,260,40],['test 1',200,260,60,210,10],['test 2',400,340,60,390,10]].map(r=>r.map(String)));
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(valid?'safe':'revise'));}
    const focus=await page.locator('#af-reason').evaluate(el=>({active:document.activeElement===el,outline:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.ok(focus.active&&focus.outline!=='none'&&focus.width>=2);
    await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const box=await page.locator('#'+id).boundingBox();assert.ok(box.width>=44&&box.height>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    results.push({width,theme,rule,trace,focus});
   }
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const now=getComputedStyle(document.querySelector('#af-pane-concept')).color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await page.screenshot({path:`output/playwright/aifn-s14-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/s14-transfer.md/);for(let i=0;i<4;i++)await page.locator(`[data-af-step="${i}"]`).click();
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S14: pilih P dari validation, laporkan test 5 bulan');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.match(await page.locator('#af-notes').inputValue(),/test 5 bulan/);
  await page.goto(base+'/aifn/studio?mode=teach#14');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/validation P=2, Q=4/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();for(const rule of ['validation','test']){await page.locator('#af-setting').selectOption(rule);assert.equal(await page.locator('#af-viz [data-aifn-selection-trace]').getAttribute('data-chosen'),rule==='validation'?'A':'B');assert.ok(await page.locator('#af-viz svg').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,12);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload and both rules'};await fs.writeFile(`output/playwright/aifn-s14-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser.close();}
