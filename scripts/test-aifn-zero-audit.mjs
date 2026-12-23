import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const cases={valid:{counts:[3,3,0],sum:1200,count:3,mean:400,origin:'recorded-number',raw:'200'},empty:{counts:[0,0,0],sum:null,count:null,mean:null,origin:'no-rows'},error:{counts:[3,2,1],sum:null,count:null,mean:null,origin:'missing',raw:'[kosong]'},zero:{counts:[3,3,0],sum:1000,count:3,mean:1000/3,origin:'recorded-zero',raw:'0'}};
assert.equal([6,0,18].reduce((a,b)=>a+b)/3,8);assert.equal([6,18].reduce((a,b)=>a+b)/2,12);
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#2');await page.waitForSelector('[data-aifn-data-state="ready"]');
  const model=await page.locator('[data-aifn-data-state="ready"]').evaluate(el=>[el.dataset.aifnN,el.dataset.aifnMae,el.dataset.aifnAuc]);
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   for(const [value,expected] of Object.entries(cases)){
    await page.locator('#af-setting').selectOption(value);assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const audit=page.locator('#af-viz [data-aifn-zero-audit]');
    if(!await audit.evaluate(el=>el.open)){await audit.locator('summary').focus();await page.keyboard.press('Enter');}
    const trace=await audit.locator('[data-aifn-zero-trace]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([trace.case,trace.sum,trace.count,trace.mean,trace.origin],[value,...[expected.sum,expected.count,expected.mean].map(x=>x===null?'unavailable':String(x)),expected.origin]);
    const contract=await page.locator('#af-viz [data-aifn-contract]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([+contract.rows,+contract.valid,+contract.invalid],expected.counts);assert.equal(contract.mean,trace.mean);
    const rawRows=await page.locator('#af-viz > [data-aifn-data-state] > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
    if(value==='empty')assert.deepEqual(rawRows,[['Tidak ada','Header amount saja','Mean tidak terdefinisi; bukan 0']]);
    else{assert.equal(rawRows.length,3);assert.deepEqual(rawRows.map(r=>r[1]),['100',expected.raw,'900']);assert.equal(rawRows[1][2],value==='error'?'DITOLAK: kosong bukan nol':`Angka ${expected.raw}; unit latihan`);}
    const comparison=await audit.locator('tbody tr td:nth-child(2)').allTextContents();assert.deepEqual(comparison,['1000 / 3 ≈ 333,333','tidak tersedia / tidak tersedia','1000 / 3 ≈ 333,333 (jika dipaksakan)']);
    const widths=await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>+x.getAttribute('width')));assert.deepEqual(widths,expected.counts.map(x=>x/Math.max(1,...expected.counts)*250));
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===(expected.mean===null?'revise':'safe'));}
    const focus=await page.locator('#af-reason').evaluate(el=>({active:document.activeElement===el,outline:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.ok(focus.active&&focus.outline!=='none'&&focus.width>=2);
    await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const box=await page.locator('#'+id).boundingBox();assert.ok(box.width>=44&&box.height>=44);}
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
   await page.screenshot({path:`output/playwright/aifn-zero-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/P 6\/0\/18/);for(let i=0;i<4;i++)await page.locator(`[data-af-step="${i}"]`).click();assert.match(await page.locator('#af-pane-practice').innerText(),/24\/2 = 12/);
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('P: 24/3=8; Q tahan mean, jangan tebak nol');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'P: 24/3=8; Q tahan mean, jangan tebak nol');
  await page.goto(base+'/aifn/studio?mode=teach#2');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/mean 8/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();for(const value of Object.keys(cases)){await page.locator('#af-setting').selectOption(value);assert.equal(await page.locator('#af-viz [data-aifn-zero-trace]').getAttribute('data-case'),value);assert.ok(await page.locator('#af-viz svg').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,24);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload, all four evidence cards'};await fs.writeFile(`output/playwright/aifn-zero-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0),offline:report.offline}));
}finally{await browser.close();}
