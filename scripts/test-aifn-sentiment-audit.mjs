import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
const base=process.argv[2]||'http://127.0.0.1:4348',label=process.argv[3]||'local';
const cases=[['positive','Laba naik dan biaya turun','positif',1,1,'revise'],['negative','Laba turun meski pendapatan naik','negatif',1,1,'safe'],['ambiguous','Target laba naik, hasil aktual belum tersedia','perlu konteks',1,0,'revise']];
for(const [text,expected] of [['Biaya naik meski laba turun',0],['Target laba turun, hasil aktual belum tersedia',-1],['Laba naik meski pendapatan turun',0]]){const t=text.toLowerCase().match(/[a-z]+/g);assert.equal(t.filter(x=>x==='naik').length-t.filter(x=>x==='turun').length,expected);}
const browser=await chromium.launch({headless:true}),results=[],errors=[];
await fs.mkdir('output/playwright',{recursive:true});
try{
 for(const width of [320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/aifn/studio#9');await page.waitForSelector('[data-aifn-data-state="ready"]');
  for(const theme of ['light','dark']){
   if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#aifn-theme').click();
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   await page.evaluate(async()=>{let last='',same=0;for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const s=getComputedStyle(document.querySelector('#af-pane-concept')),now=s.color+getComputedStyle(document.body).backgroundColor;if(now===last)same++;else same=0;if(same>=12)return;last=now;}throw Error('Theme did not settle');});
   for(const [value,headline,reference,up,down,expected] of cases){
    await page.locator('#af-setting').selectOption(value);assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const trace=await page.locator('#af-viz [data-aifn-sentiment-trace]').evaluate(el=>({...el.dataset}));
    assert.deepEqual([trace.case,trace.label,Number(trace.up),Number(trace.down),Number(trace.score)],[value,reference,up,down,up-down]);
    assert.equal(await page.locator('#af-viz blockquote').innerText(),headline);
    const quotes=await page.locator('#af-viz > div > .af-table-wrap tbody tr td:first-child').allTextContents();assert.equal(quotes.length,2);quotes.forEach(q=>assert.ok(headline.includes(q)));
    const widths=await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));assert.deepEqual(widths,[up*250,down*250]);
    for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').focus();await page.keyboard.press('Enter');assert.equal((await page.locator('#af-reason-result').innerText()).startsWith('Alasan pilihan tepat.'),answer===expected);}
    const focus=await page.locator('#af-reason').evaluate(el=>{const s=getComputedStyle(el);return{active:document.activeElement===el,style:s.outlineStyle,width:parseFloat(s.outlineWidth)};});assert.ok(focus.active);assert.notEqual(focus.style,'none');assert.ok(focus.width>=2);
    for(const id of ['af-setting','af-prediction','af-reason','af-zoom']){const box=await page.locator('#'+id).boundingBox();assert.ok(box.height>=44&&box.width>=44);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    assert.equal(await page.locator('#af-viz svg title').count(),1);assert.ok((await page.locator('#af-viz svg desc').textContent()).includes('Tabel'));
    results.push({width,theme,value,trace,widths,focus});
   }
   await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');assert.ok(await page.locator('#af-chart-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   const contrast=await page.locator('#af-pane-concept').evaluate(root=>{
    const rgb=s=>s.match(/[\d.]+/g)?.map(Number),lum=c=>{const v=c.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};let checked=0;const failures=[];
    for(const el of root.querySelectorAll('*')){if(!el.checkVisibility()||el.closest('select')||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el);let bg;for(let p=el;p;p=p.parentElement){const c=rgb(getComputedStyle(p).backgroundColor);if(c&&c[3]!==0){bg=c;break;}}const fg=rgb(s.color);if(!bg||!fg)continue;const x=lum(fg),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.66&&parseInt(s.fontWeight)>=700);checked++;if(ratio<(large?3:4.5))failures.push({text:el.textContent.trim().slice(0,80),ratio});}return{checked,failures};
   });assert.deepEqual(contrast.failures,[]);results.at(-1).contrast=contrast;
   await page.screenshot({path:`output/playwright/aifn-s09-${label}-${width}-${theme}.png`,fullPage:true});
  }
  await page.locator('[data-af-pane="concept"] > section > details > summary').click();assert.match(await page.locator('#af-pane-concept').innerText(),/A = 1−1 = 0/);
  await page.locator('[data-af-tab="practice"]').click();assert.match(await page.locator('#af-pane-practice').innerText(),/P = Biaya naik meski laba turun/);
  for(let i=0;i<4;i++){await page.locator(`[data-af-step="${i}"]`).click();assert.ok(await page.locator('[data-aifn-guided]').isVisible());}
  await page.locator('[data-af-tab="quiz"]').click();await page.locator('#af-notes').fill('S09: nol bukan netral');await page.reload();await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="quiz"]').click();assert.equal(await page.locator('#af-notes').inputValue(),'S09: nol bukan netral');
  await page.goto(base+'/aifn/studio?mode=teach#9');await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});assert.ok(await page.locator('#af-pane-teach').isVisible());assert.match(await page.locator('#af-pane-teach').innerText(),/kamus −1, perlu konteks/);
  await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});await page.locator('[data-af-tab="concept"]').click();
  for(const [value] of cases){await page.locator('#af-setting').selectOption(value);assert.equal(await page.locator('#af-viz [data-aifn-sentiment-trace]').getAttribute('data-case'),value);assert.ok(await page.locator('#af-viz [data-course-visual]').isVisible());}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(results.length,18);const report={base,label,cases:results.length,answers:results.length*2,results,errors,teacher:true,notes:true,offline:'three widths, instructor reload and all three texts'};await fs.writeFile(`output/playwright/aifn-s09-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({cases:report.cases,answers:report.answers,errors,teacher:true,notes:true,offline:report.offline,contrastChecks:results.reduce((s,r)=>s+(r.contrast?.checked||0),0)}));
}finally{await browser.close();}
