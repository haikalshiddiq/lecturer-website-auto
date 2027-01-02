import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { analyzeFinance, metricsAt, auditAt } from '../src/scripts/aifn-finance-engine.js';
const course=JSON.parse(await fs.readFile(new URL('../src/data/aifn-course.json',import.meta.url),'utf8'));
const key='hicall-aifn-studio-v1';
export async function waitForAifnImport(page,expectedNotes){
 await page.waitForFunction(notes=>document.querySelector('#aifn-status').textContent.includes('diimpor dan divalidasi')&&document.querySelector('#af-notes')?.value===notes,expectedNotes);
}
export async function runAifnSmoke(browser,baseUrl,profile={name:'desktop',viewport:{width:1365,height:900}}){
 const context=await browser.newContext({viewport:profile.viewport??{width:1365,height:900},isMobile:profile.isMobile??false,hasTouch:profile.hasTouch??false,acceptDownloads:true});
 const page=await context.newPage();page.setDefaultTimeout(15000);const errors=[],results=[];page.on('pageerror',e=>errors.push(e.message));
 const tab=async name=>{await page.locator(`[data-af-tab="${name}"]`).click();assert.ok(await page.locator(`[data-af-pane="${name}"]`).isVisible());};
 const overflow=async label=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1,`${profile.name}: overflow ${label}`);
 const ready=()=>page.waitForSelector('[data-aifn-data-state="ready"]',{state:'attached'});
 const session=async n=>{await page.evaluate(n=>location.hash=String(n),n);await page.waitForFunction(title=>document.querySelector('h1')?.textContent===title,course.lessons[n-1].title);await tab('concept');};
 try{
  const source=await(await context.request.get(`${baseUrl}/aifn/data/credit.json`)).json(),expected=analyzeFinance(source.records);
  await page.goto(`${baseUrl}/aifn`);assert.ok(await page.locator('[data-aifn-overview]').isVisible());assert.equal(await page.locator('.af-map li').count(),16);await overflow('overview');
  assert.equal(await page.locator('link[rel="manifest"]').getAttribute('href'),'/aifn/manifest.webmanifest');
  const manifest=await(await context.request.get(`${baseUrl}/aifn/manifest.webmanifest`)).json();assert.match(manifest.name,/^AiFn/);assert.equal(manifest.short_name,'AiFn');assert.match(manifest.start_url,/\/aifn\/studio/);
  await page.locator('#aifn-install').click();await page.locator('#aifn-install-help').waitFor({state:'visible'});await page.keyboard.press('Escape');assert.ok(!await page.locator('#aifn-install-help').isVisible());
  await page.goto(`${baseUrl}/aifn/studio#1`);await ready();
  assert.deepEqual(await page.locator('#aifn-course-data').evaluate(el=>JSON.parse(el.textContent)),course);
  const values=await page.locator('[data-aifn-data-state="ready"]').evaluate(el=>({n:Number(el.dataset.aifnN),mae:Number(el.dataset.aifnMae),auc:Number(el.dataset.aifnAuc)}));
  assert.equal(values.n,expected.classification.scores.length);assert.equal(values.mae,expected.regression.mae);assert.equal(values.auc,expected.classification.auc);
  await page.evaluate(()=>localStorage.setItem('hicall-iasd-smoke-sentinel','untouched'));
  for(const l of course.lessons){
   await session(l.id);assert.ok(await page.locator(`[data-course-visual="${l.id}"]`).count()>=1);assert.ok((await page.locator('[data-aifn-equivalent]').innerText()).length>40);
   assert.ok(!/NaN|Infinity|undefined/.test(await page.locator('#af-viz').innerText()));
   assert.ok(await page.locator('#af-setting').evaluate(el=>el.getBoundingClientRect().height>=44));
   if(await page.locator('#af-zoom').count()){
    await page.locator('#af-zoom').focus();await page.keyboard.press('Enter');await page.locator('#af-chart-dialog').waitFor({state:'visible'});
    assert.ok(await page.locator('[data-aifn-enlarged]').evaluate(el=>el.getBoundingClientRect().width>=700));await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'af-zoom');
   }
   const settings=l.control.options?.map(([v])=>v)??[l.control.min,l.control.value,l.control.max];let previous='',changed=false;
   for(const value of settings){
    if(l.control.options)await page.locator('#af-setting').selectOption(String(value));else await page.locator('#af-setting').evaluate((el,v)=>{el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}));},value);
    const text=await page.locator('[data-aifn-equivalent]').innerText();if(previous&&text!==previous)changed=true;previous=text;
    if(l.kind==='workflow'){
     const leaked=value!=='before',alias=value==='alias';
     assert.ok(text.includes(`${leaked?5:4} kolom dikirim sebagai input, 4 fitur kandidat dan ${leaked?1:0} target terlarang`));
     assert.match(text,/tidak dilatih ulang/);
     const rows=await page.locator('#af-viz tbody tr').allTextContents();assert.equal(rows.length,alias?6:5);
     assert.match(rows[4],value==='after'?/SALAH: target masuk input/:/Target terpisah/);
     const trace=await page.locator('#af-viz [data-aifn-alias-trace]').evaluate(el=>({...el.dataset}));
     assert.deepEqual([trace.package,trace.inputs,trace.forbidden,trace.risk,trace.code],[value,leaked?'5':'4',leaked?'1':'0',String(source.records[0].risk),alias?String(2*source.records[0].risk+1):'unavailable']);
     if(alias)assert.match(rows[5],/kodeArsip.*turunan sintetis.*SALAH/);
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),[250,leaked?62.5:0]);
    }
    if(l.kind==='data'){
     const contract=await page.locator('#af-viz [data-aifn-contract]').evaluate(el=>({...el.dataset}));
     const counts=value==='empty'?[0,0,0]:value==='error'?[3,2,1]:[3,3,0];
     assert.deepEqual([Number(contract.rows),Number(contract.valid),Number(contract.invalid)],counts);
     assert.equal(contract.mean,value==='valid'?'400':value==='zero'?String(1000/3):'unavailable');
     assert.match(text,/Fixture sintetis/);assert.match(text,/model tetap tidak berubah/);
     const max=Math.max(1,...counts);
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),counts.map(x=>x/max*250));
     const rawRows=page.locator('#af-viz > [data-aifn-data-state] > .af-table-wrap tbody');
     if(value==='error')assert.match((await rawRows.locator('tr').allTextContents())[1],/2\[kosong\]DITOLAK/);
     if(value==='zero')assert.match((await rawRows.locator('tr').allTextContents())[1],/20Angka 0/);
     if(value==='empty')assert.match(await rawRows.innerText(),/Mean tidak terdefinisi/);
     const audit=page.locator('#af-viz [data-aifn-zero-audit]');await audit.evaluate(el=>el.open=true);
     const trace=await audit.locator('[data-aifn-zero-trace]').evaluate(el=>({...el.dataset}));
     assert.equal(trace.case,value);assert.equal(trace.sum,value==='valid'?'1200':value==='zero'?'1000':'unavailable');
     assert.equal(trace.count,['valid','zero'].includes(value)?'3':'unavailable');
     assert.equal(trace.origin,value==='zero'?'recorded-zero':value==='error'?'missing':value==='empty'?'no-rows':'recorded-number');
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await audit.evaluate(el=>el.open));
     assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    const feedback=[];for(const answer of ['safe','revise']){await page.locator('#af-prediction').selectOption(answer);await page.locator('#af-reason').click();feedback.push(await page.locator('#af-reason-result').innerText());}
    assert.equal(feedback.filter(s=>s.startsWith('Alasan pilihan tepat.')).length,1);assert.equal(feedback.filter(s=>s.startsWith('Tinjau pilihan Anda.')).length,1);
    if(l.kind==='workflow'){
     assert.ok(feedback[value==='before'?0:1].startsWith('Alasan pilihan tepat.'));
     assert.match(feedback[0],value==='alias'?/Hapus kodeArsip dari input/:value==='after'?/Hapus risk dari input/:/tanggal dan horizon UCI tidak diketahui/);
     const audit=page.locator('#af-viz [data-aifn-alias-audit]');await audit.evaluate(el=>el.open=true);
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));
     assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='synthesis'){
     const audit=value==='audit',trace=await page.locator('#af-viz [data-aifn-synthesis-trace]').evaluate(el=>({...el.dataset}));
     assert.deepEqual([trace.package,trace.n,trace.accuracy,trace.fprP,trace.fprQ],[value,'8','0.75',audit?'0.5':'unavailable',audit?'0':'unavailable']);
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),audit?[250,0,0,250]:[250,250/3,250,250/3]);
     assert.ok(feedback[audit?0:1].startsWith('Alasan pilihan tepat.'));
     const detail=page.locator('#af-viz [data-aifn-synthesis-audit]');if(!await detail.evaluate(el=>el.open))await detail.locator('summary').click();
     if(audit){
      const cells=await detail.locator('tbody tr td:last-child').allTextContents();assert.deepEqual(cells,['FP','TN','TP','TP','TN','TN','TP','FN']);
     }else{assert.equal(await detail.locator('table').count(),0);assert.match(await detail.innerText(),/Minta jejak ID/);}
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await detail.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='trace'){
     const available=value!=='missing',wrong=value==='denominator',m=metricsAt(expected.classification.scores,.5),trace=await page.locator('#af-viz [data-aifn-handoff-trace]').evaluate(el=>({...el.dataset}));
     assert.deepEqual([trace.package,trace.available,trace.tp,trace.fp,trace.fn,trace.denominator,trace.precision,trace.claim,trace.match],[value,String(available),...['TP','FP','FN'].map(k=>available?String(m[k]):'unavailable'),available?String(m.TP+m.FP):'unavailable',available?String(m.precision):'unavailable',String(wrong?m.recall:m.precision),String(available&&!wrong)]);
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),[available?250:0,available?250:0,available&&!wrong?250:0]);
     assert.ok(feedback[value==='complete'?0:1].startsWith('Alasan pilihan tepat.'));
     const audit=page.locator('#af-viz [data-aifn-handoff-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     if(available){
      const rows=await audit.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
      assert.deepEqual(rows,['TP','FP','TN','FN'].map(k=>{const xs=expected.classification.scores.filter(x=>(x.score>=.5?(x.actual?'TP':'FP'):(x.actual?'FN':'TN'))===k);return[k,xs.map(x=>x.sourceRow).join(', ')||'Tidak ada',String(xs.length)];}));
     }else{assert.equal(await audit.locator('table').count(),0);assert.match(await audit.innerText(),/Minta artefak/);}
     assert.match(await audit.innerText(),/rerun oleh rekan belum diamati/);
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='refine'){
     const valid=value==='validation',chosen=valid?'A':'B',values=valid?[20,60]:[40,10];
     const trace=await page.locator('#af-viz [data-aifn-selection-trace]').evaluate(el=>({...el.dataset}));
     assert.deepEqual([trace.rule,trace.chosen,Number(trace.validation),Number(trace.test)],[value,chosen,...values]);
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),values.map(x=>x/Math.max(...values)*250));
     assert.ok(feedback[valid?0:1].startsWith('Alasan pilihan tepat.'));assert.match(text,/Fixture sintetis/);
     const audit=page.locator('#af-viz [data-aifn-selection-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     const rows=await audit.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
     assert.deepEqual(rows,[['validation 1',100,120,20,140,40],['validation 2',300,280,20,260,40],['test 1',200,260,60,210,10],['test 2',400,340,60,390,10]].map(r=>r.map(String)));
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='data'){
     assert.ok(feedback[['valid','zero'].includes(value)?0:1].startsWith('Alasan pilihan tepat.'));
     assert.match(feedback[0],value==='valid'?/400 unit latihan/:value==='zero'?/SUM 1000 \/ COUNT 3/:value==='empty'?/COUNT = 0/:/1000 \/ 3/);
    }
    if(l.kind==='evaluation'){
     const m=metricsAt(expected.classification.scores,Number(value)),audit=page.locator('#af-viz [data-aifn-denominator-audit]');
     if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     const trace=await audit.locator('[data-aifn-denominator-trace]').evaluate(el=>({...el.dataset}));
     assert.deepEqual([Number(trace.review),Number(trace.bad),Number(trace.good)],[m.TP+m.FP,m.TP+m.FN,m.FP+m.TN]);
     assert.deepEqual([trace.precision,trace.recall,trace.fpr],[m.precision,m.recall,m.fpr].map(x=>x===null?'unavailable':String(x)));
     assert.deepEqual(await audit.locator('[data-aifn-denominator-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),[m.precision??0,m.recall??0,m.fpr??0].map(x=>x*250));
     const marker=await page.locator('#af-viz [data-course-visual] circle').evaluate(el=>[Number(el.getAttribute('cx')),Number(el.getAttribute('cy'))]);
     assert.deepEqual(marker,[65+m.fpr*430,230-m.recall*190]);
     assert.ok(feedback[m.recall>=.5?0:1].startsWith('Alasan pilihan tepat.'));
     if(m.precision===null)assert.match(await audit.innerText(),/tidak terdefinisi/);
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));
     assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='sentiment'){
     const trace=await page.locator('#af-viz [data-aifn-sentiment-trace]').evaluate(el=>({...el.dataset}));
     const headline=l.control.options.find(([id])=>id===value)[1],tokens=headline.toLowerCase().match(/[a-z]+/g),up=tokens.filter(x=>x==='naik').length,down=tokens.filter(x=>x==='turun').length;
     assert.equal(trace.case,value);assert.equal(Number(trace.up),up);assert.equal(Number(trace.down),down);assert.equal(Number(trace.score),up-down);
     assert.equal(trace.label,{positive:'positif',negative:'negatif',ambiguous:'perlu konteks'}[value]);
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),[up,down].map(x=>x/Math.max(1,up,down)*250));
     const quotes=await page.locator('#af-viz > div > .af-table-wrap tbody tr td:first-child').allTextContents();assert.equal(quotes.length,2);quotes.forEach(q=>assert.ok(headline.includes(q)));
     assert.ok(feedback[value==='negative'?0:1].startsWith('Alasan pilihan tepat.'));assert.match(text,/Tidak ada panggilan Claude otomatis/);
    }
    if(l.kind==='split'){
     const pooled=value!=='train',same=value==='same',median=value==='all'?600:200;
     const trace=await page.locator('#af-viz [data-aifn-imputation]').evaluate(el=>({...el.dataset}));
     assert.equal(Number(trace.median),median);assert.equal(Number(trace.fitCount),pooled?4:2);assert.equal(Number(trace.testFit),pooled?2:0);
     assert.match(text,/Fixture sintetis/);assert.match(text,/Model nyata tetap fit train/);
     const rows=await page.locator('#af-viz tbody tr').allTextContents();assert.equal(rows.length,5);
     assert.match(rows[1],new RegExp(`T2 / train\\[kosong\\]Tidak: nilai hilang${median}$`));
     assert.match(rows[3],new RegExp((pooled?'YA: bocor dari test':'Tidak: test ditahan')+(same?100:900)+'$'));
     assert.match(rows[4],new RegExp((pooled?'YA: bocor dari test':'Tidak: test ditahan')+(same?300:1100)+'$'));
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),[200/median*250,250,250,pooled?250:0]);
     assert.ok(feedback[pooled?1:0].startsWith('Alasan pilihan tepat.'));assert.match(feedback[0],same?/Median tetap 200.*E1\/E2/:pooled?/600.*Dua nilai test/:/200.*transform train dan test/);
    }
    if(l.kind==='target'){
     const amount=value==='amount',reg=expected.regression,metric=metricsAt(expected.classification.scores,.5);
     const trace=await page.locator('#af-viz [data-aifn-target]').evaluate(el=>({...el.dataset}));
     assert.equal(trace.aifnTarget,amount?'amount':'risk');assert.equal(Number(trace.holdout),expected.split.testCount);assert.equal(Number(trace.metric),amount?reg.mae:metric.accuracy);
     const counts=amount?[reg.mae,reg.baselineMae]:[metric.TP,metric.FP,metric.TN,metric.FN],max=Math.max(...counts);
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),counts.map(x=>x/max*250));
     await page.locator('#af-viz summary').filter({hasText:'Telusuri tiga baris'}).click();
     const rows=await page.locator('#af-viz .af-diagram-surface details').first().locator('tbody tr').allTextContents();assert.equal(rows.length,3);
     for(let i=0;i<3;i++){assert.ok(rows[i].startsWith(String(expected.split.testRows[i])));assert.ok(rows[i].includes((amount?reg.rows[i].predicted:expected.classification.scores[i].score).toLocaleString('id-ID',{maximumFractionDigits:3})));}
     const audit=page.locator('#af-viz [data-aifn-role-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     const role=await audit.locator('[data-aifn-role-trace]').evaluate(el=>({...el.dataset}));
     const sourceRow=source.records.find(r=>r.sourceRow===expected.split.testRows[0]),values=amount?[3,2,1]:[4,1,1];
     assert.deepEqual([role.target,+role.sourceRow,+role.features,+role.forbidden,+role.unused,+role.amount,+role.logAmount],[amount?'amount':'risk',sourceRow.sourceRow,...values,sourceRow.amount,Math.log1p(sourceRow.amount)]);
     assert.deepEqual(await audit.locator('[data-aifn-role-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),values.map(x=>x/Math.max(...values)*250));
     const roleRows=await audit.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
     assert.deepEqual(roleRows.map(r=>r[0]),['duration','amount','log1p(amount)','installmentRate','existingCredits','risk']);
     assert.deepEqual(roleRows.map(r=>r[2]),amount?['X: kandidat model','DILARANG di X: target / turunannya','DILARANG di X: target / turunannya','X: kandidat model','X: kandidat model','Tidak dipakai oleh model ini']:['X: kandidat model','Tidak dipakai oleh model ini','X: kandidat model','X: kandidat model','X: kandidat model','DILARANG di X: target / turunannya']);
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
     assert.ok(feedback[amount?0:1].startsWith('Alasan pilihan tepat.'));assert.match(feedback[0],amount?/MAE tidak dapat dibandingkan langsung/:/waktu ketersediaannya belum terverifikasi/);
    }
    if(l.kind==='regression'){
     const residuals=expected.regression.rows.map(r=>r.actual-r.predicted*Number(value)),count=residuals.length;
     const signedSum=residuals.reduce((s,x)=>s+x,0),absoluteSum=residuals.reduce((s,x)=>s+Math.abs(x),0),mae=absoluteSum/count;
     const trace=await page.locator('#af-viz [data-aifn-residual-trace]').evaluate(el=>({...el.dataset}));
     const near=(x,y)=>assert.ok(Math.abs(Number(x)-y)<1e-7,`${x} != ${y}`);
     assert.equal(Number(trace.count),count);near(trace.signedSum,signedSum);near(trace.absoluteSum,absoluteSum);near(trace.mae,mae);near(trace.meanResidual,signedSum/count);
     const audit=page.locator('#af-viz [data-aifn-residual-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     const values=[Math.abs(signedSum/count),mae,expected.regression.baselineMae],max=Math.max(...values);
     const widths=await audit.locator('[data-aifn-residual-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));
     widths.forEach((x,i)=>near(x,values[i]/max*250));
     const rows=await audit.locator('tbody tr').allTextContents();assert.equal(rows.length,3);
     rows.forEach((row,i)=>{assert.ok(row.startsWith(String(expected.split.testRows[i])));assert.ok(row.includes(residuals[i].toLocaleString('id-ID',{maximumFractionDigits:3})));});
     assert.ok(feedback[mae<expected.regression.baselineMae?0:1].startsWith('Alasan pilihan tepat.'));assert.match(feedback[0],/bertanda dapat saling meniadakan/);
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));
     assert.ok(await page.locator('#af-viz [data-aifn-residual-audit]').evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    const tail=page.locator('#af-viz [data-aifn-tail-audit]');if(!await tail.evaluate(el=>el.open))await tail.locator('summary').click();
    const paired=expected.regression.rows.map((r,i)=>({id:expected.split.testRows[i],error:Math.abs(r.actual-r.predicted*Number(value)),base:Math.abs(r.actual-expected.regression.baseline)}));
    const wins=paired.filter(r=>r.error<r.base).length,ties=paired.filter(r=>r.error===r.base).length,worst=[...paired].sort((x,y)=>y.error-x.error||x.id-y.id).slice(0,3),maxError=Math.max(...paired.map(r=>r.error)),baselineMax=Math.max(...paired.map(r=>r.base));
    const tailTrace=await tail.locator('[data-aifn-tail-trace]').evaluate(el=>({...el.dataset}));assert.deepEqual([+tailTrace.count,+tailTrace.wins,+tailTrace.ties,+tailTrace.losses,tailTrace.worst],[count,wins,ties,count-wins-ties,worst.map(r=>r.id).join(',')]);near(tailTrace.max,maxError);near(tailTrace.baselineMax,baselineMax);
    const tailWidths=await tail.locator('[data-aifn-tail-bars] rect').evaluateAll(xs=>xs.map(x=>+x.getAttribute('width')));assert.equal(tailWidths.length,2);tailWidths.forEach((x,i)=>near(x,[maxError,baselineMax][i]/Math.max(1,maxError,baselineMax)*250));
    assert.deepEqual(await tail.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent))),worst.map(r=>[String(r.id),r.error.toLocaleString('id-ID',{maximumFractionDigits:3}),r.base.toLocaleString('id-ID',{maximumFractionDigits:3}),(r.error-r.base).toLocaleString('id-ID',{maximumFractionDigits:3})]));
    await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));assert.ok(await tail.evaluate(el=>el.open));assert.match(feedback[0],/MAE lebih kecil bukan setiap baris lebih baik/);
    }
    if(l.kind==='classification'){
     const threshold=Number(value),scores=expected.classification.scores,m=metricsAt(scores,threshold),reference=metricsAt(scores,.5);
     const crossings=scores.filter(r=>(r.score>=.5)!==(r.score>=threshold));
     const trace=await page.locator('#af-viz [data-aifn-queue-trace]').evaluate(el=>({...el.dataset}));
     assert.equal(Number(trace.threshold),threshold);assert.equal(Number(trace.count),scores.length);assert.equal(Number(trace.review),m.TP+m.FP);assert.equal(Number(trace.referenceReview),reference.TP+reference.FP);assert.equal(Number(trace.fn),m.FN);assert.equal(Number(trace.crossing),crossings.length);
     const audit=page.locator('#af-viz [data-aifn-queue-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     const values=[reference.TP+reference.FP,m.TP+m.FP,reference.FN,m.FN],max=Math.max(1,...values);
     assert.deepEqual(await audit.locator('[data-aifn-queue-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),values.map(x=>x/max*250));
     const rows=await audit.locator('tbody tr').allTextContents();assert.equal(rows.length,crossings.length?Math.min(3,crossings.length):1);
     const outcome=(r,t)=>r.score>=t?r.actual?'TP':'FP':r.actual?'FN':'TN';
     if(crossings.length)rows.forEach((row,i)=>{const r=crossings[i];assert.ok(row.startsWith(String(r.sourceRow)));assert.ok(row.endsWith(outcome(r,.5)+outcome(r,threshold)));});else assert.match(rows[0],/Tidak ada perpindahan/);
     const roundedScores=scores.map(r=>({...r,score:Math.round(r.score*10)/10})),rounded=metricsAt(roundedScores,threshold),flipped=scores.filter((r,i)=>(r.score>=threshold)!==(roundedScores[i].score>=threshold));
     const precision=page.locator('#af-viz [data-aifn-rounding-audit]');if(!await precision.evaluate(el=>el.open))await precision.locator('summary').click();
     const rounding=await precision.locator('[data-aifn-rounding-trace]').evaluate(el=>({...el.dataset}));
     assert.deepEqual([+rounding.threshold,+rounding.count,+rounding.changed,+rounding.fullReview,+rounding.roundedReview,+rounding.fullFn,+rounding.roundedFn],[threshold,scores.length,flipped.length,m.TP+m.FP,rounded.TP+rounded.FP,m.FN,rounded.FN]);
     assert.equal(rounding.changedIds,flipped.map(r=>r.sourceRow).join(','));
     const barValues=[m.TP+m.FP,rounded.TP+rounded.FP,m.FN,rounded.FN];
     assert.deepEqual(await precision.locator('[data-aifn-rounding-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),barValues.map(x=>x/Math.max(1,...barValues)*250));
     const precisionRows=await precision.locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(td=>td.textContent)));
     if(flipped.length)assert.deepEqual(precisionRows,flipped.slice(0,3).map(r=>[String(r.sourceRow),r.actual?'bad':'good',r.score.toLocaleString('id-ID',{maximumFractionDigits:9}),(Math.round(r.score*10)/10).toLocaleString('id-ID',{maximumFractionDigits:1}),outcome(r,threshold),outcome({...r,score:Math.round(r.score*10)/10},threshold)]));else assert.match(precisionRows[0][0],/Tidak ada perubahan/);
     assert.ok(feedback[flipped.length===0?0:1].startsWith('Alasan pilihan tepat.'));assert.match(feedback[0],/Skor, label dan AUC tetap/);
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));
     assert.ok(await page.locator('#af-viz [data-aifn-queue-audit]').evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='credit'){
     const ratio=Number(value),ts=[.3,.5,.7],ms=ts.map(t=>metricsAt(expected.classification.scores,t)),cost=ms.map(m=>m.FN*ratio+m.FP),minimum=Math.min(...cost);
     const trace=await page.locator('#af-viz [data-aifn-cost-trace]').evaluate(el=>({...el.dataset}));
     assert.equal(Number(trace.ratio),ratio);assert.equal(Number(trace.count),expected.classification.scores.length);assert.equal(Number(trace.minimum),minimum);assert.equal(trace.winners,ts.filter((t,i)=>cost[i]===minimum).join(','));
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),cost.map(x=>x/Math.max(1,...cost)*250));
     const audit=page.locator('#af-viz [data-aifn-cost-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     const parts=ms.flatMap(m=>[m.FN*ratio,m.FP]);assert.deepEqual(await audit.locator('[data-aifn-cost-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),parts.map(x=>x/Math.max(1,...parts)*250));
     assert.deepEqual(await audit.locator('tbody tr').evaluateAll(xs=>xs.map(row=>[...row.querySelectorAll('td')].slice(1).map(x=>Number(x.textContent)))),ms.map((m,i)=>[m.FN-ms[1].FN,m.FP-ms[1].FP,cost[i]-cost[1]]));
     assert.ok(feedback[cost[1]===minimum?0:1].startsWith('Alasan pilihan tepat.'));assert.match(feedback[0],/tidak mengubah FN\/FP, skor, label atau AUC/);
     await page.locator('#af-setting').evaluate(el=>el.dispatchEvent(new Event('input',{bubbles:true})));
     assert.ok(await page.locator('#af-viz [data-aifn-cost-audit]').evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='exam'){
     const m=metricsAt(expected.classification.scores,.5),missing=value==='missing',leaked=value==='leak',count=expected.classification.scores.length;
     const trace=await page.locator('#af-viz [data-aifn-exam-trace]').evaluate(el=>({...el.dataset}));
     assert.equal(trace.package,value);assert.equal(Number(trace.count),count);assert.equal(Number(trace.total),count-(missing?m.FN:0));assert.equal(Number(trace.reportedFn),missing?0:m.FN);assert.equal(Number(trace.actualFn),m.FN);assert.equal(Number(trace.leaked),Number(leaked));
     assert.deepEqual(await page.locator('#af-viz [data-course-visual] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width')))),[missing?0:250,leaked?0:250,250]);
     assert.deepEqual(await page.locator('#af-viz > div > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent))),['TP','FP','TN','FN'].map(k=>[k,String(missing&&k==='FN'?0:m[k]),String(m[k])]));
     const audit=page.locator('#af-viz [data-aifn-exam-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     assert.match(await audit.innerText(),new RegExp('Satu residual: baris '+expected.split.testRows[0]));
     assert.ok(feedback[value==='honest'?0:1].startsWith('Alasan pilihan tepat.'));
     await page.locator('#af-setting').dispatchEvent('input');assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='cluster'){
     const c=expected.clustering,scaled=value==='scaled',maxA=Math.max(...c.points.map(p=>p.amount)),maxD=Math.max(...c.points.map(p=>p.duration));
     const audit=page.locator('#af-viz [data-aifn-cluster-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     const trace=await audit.locator('[data-aifn-cluster-trace]').evaluate(el=>({...el.dataset}));
     assert.equal(trace.mode,value);assert.equal(Number(trace.count),c.points.length);assert.equal(Number(trace.inertia),c.inertia);assert.equal(Number(trace.iterations),c.iterations);assert.equal(trace.converged,String(c.converged));
     const format=x=>x.toLocaleString('id-ID',{maximumFractionDigits:6});
     const rows=await audit.locator('table').nth(0).locator('tbody tr').evaluateAll(xs=>xs.map(r=>[...r.querySelectorAll('td')].map(x=>x.textContent)));
     assert.deepEqual(rows,c.points.slice(0,3).map((p,i)=>[source.records[i].sourceRow,p.amount,p.duration,format(p.amount/(scaled?maxA:1)),format(p.duration/(scaled?maxD:1)),p.cluster].map(String)));
     assert.ok(feedback[scaled?1:0].startsWith('Alasan pilihan tepat.'));
     await page.locator('#af-setting').dispatchEvent('input');assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='fairness'){
     const groups=auditAt(expected.classification.scores,.2+Number(value)*.1).groups;
     const audit=page.locator('#af-viz [data-aifn-fairness-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     const trace=await audit.locator('[data-aifn-fairness-trace]').evaluate(el=>({...el.dataset}));assert.equal(Number(trace.totalFn),groups.reduce((s,g)=>s+g.FN,0));
     const cells=await page.locator('#af-viz > div > .af-table-wrap tbody tr').evaluateAll(xs=>xs.map(r=>Array.from(r.querySelectorAll('td')).map(x=>x.textContent)));
     assert.deepEqual(cells,groups.map(g=>[g.label,g.count,g.good,g.bad,g.TP,g.FP,g.TN,g.FN,g.predictedBad,g.fpr.toLocaleString('id-ID',{maximumFractionDigits:3})].map(String)));
     const widths=await page.locator('#af-viz .af-diagram-surface > svg rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));groups.forEach((g,i)=>assert.ok(Math.abs(widths[i]-g.fpr*250)<1e-10));
     assert.ok(feedback[groups.every(g=>g.fpr===0)?0:1].startsWith('Alasan pilihan tepat.'));
     await page.locator('#af-setting').dispatchEvent('input');assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(l.kind==='explain'){
     const trace=await page.locator('#af-viz [data-aifn-logit]').evaluate(el=>({score:Number(el.dataset.aifnScore),reconstructed:Number(el.dataset.aifnReconstructed),logit:Number(el.dataset.aifnLogit)}));
     const i=Math.min(expected.classification.scores.length-1,Math.floor(Number(value)*(expected.classification.scores.length-1)));assert.ok(Number.isFinite(trace.logit));assert.ok(Math.abs(trace.score-expected.classification.scores[i].score)<1e-12);assert.ok(Math.abs(trace.reconstructed-trace.score)<1e-12);
     const audit=page.locator('#af-viz [data-aifn-logit-audit]');if(!await audit.evaluate(el=>el.open))await audit.locator('summary').click();
     const t=await audit.locator('[data-aifn-logit-trace]').evaluate(el=>({...el.dataset})),b=1/(1+Math.exp(-expected.classification.weights[0]));
     assert.equal(Number(t.sourceRow),expected.classification.scores[i].sourceRow);assert.equal(Number(t.index),i);assert.ok(Math.abs(Number(t.sum)-(trace.logit-expected.classification.weights[0]))<1e-12);assert.ok(Math.abs(Number(t.baseScore)-b)<1e-12);assert.ok(Math.abs(Number(t.delta)-(trace.score-b))<1e-12);
     const widths=await audit.locator('[data-aifn-logit-bars] rect').evaluateAll(xs=>xs.map(x=>Number(x.getAttribute('width'))));assert.ok(Math.abs(widths[0]-b*250)<1e-10);assert.ok(Math.abs(widths[1]-trace.score*250)<1e-10);
     assert.ok(feedback[Number(t.sum)>=0?0:1].startsWith('Alasan pilihan tepat.'));
     await page.locator('#af-setting').dispatchEvent('input');assert.ok(await audit.evaluate(el=>el.open));assert.match(await page.locator('#af-reason-result').innerText(),/Pilih benar atau tidak/);
    }
    if(['classification','evaluation'].includes(l.kind)){const m=metricsAt(expected.classification.scores,Number(value));for(const name of ['TP','FP','TN','FN'])assert.ok(text.includes(`${name} ${m[name]}`));assert.ok(text.includes(expected.classification.auc.toLocaleString('id-ID',{maximumFractionDigits:3})));}
   }
   assert.ok(changed,`session ${l.id} control changes evidence`);await overflow(`session ${l.id}`);
   await page.locator('#af-continue').click();assert.ok(await page.locator('[data-af-pane="practice"]').isVisible());
   assert.ok(l.financeLab,`session ${l.id}: financeLab required`);assert.equal(await page.locator('[data-af-step]').count(),l.financeLab.steps.length);
   for(let i=0;i<l.financeLab.steps.length;i++){await page.locator(`[data-af-step="${i}"]`).click();assert.ok((await page.locator('[data-aifn-guided]').innerText()).includes(l.financeLab.steps[i].expectedEvidence));}
   assert.equal(await page.locator('[data-af-pane="practice"] a[download]').count(),3);await overflow(`practice ${l.id}`);
   await page.locator('#af-continue').click();assert.ok(await page.locator('[data-af-pane="quiz"]').isVisible());
   for(let i=0;i<l.quiz.options.length;i++){await page.locator(`input[name="answer"][value="${i}"]`).check();await page.locator('#af-quiz button').click();assert.equal(await page.locator('#af-quiz-result').innerText(),l.quiz.explanations[i]);}
   await page.locator('#af-notes').fill(`AiFn ${l.id}: bukti data publik dan batasan`);await page.locator('#af-done').check();
   await tab('teach');assert.ok((await page.locator(`[data-aifn-teacher="${l.id}"]`).innerText()).includes(l.teacher.probe));await page.locator('[data-af-pane="teach"] summary').click();assert.ok((await page.locator('[data-af-pane="teach"]').innerText()).includes(l.quiz.explanations[l.quiz.answer]));
   results.push({session:l.id,realEvidence:true,finite:true,controls:settings.length,guidedSteps:l.financeLab.steps.length,teacher:true,quizOptions:l.quiz.options.length});
  }
  assert.equal(results.length,16);await page.reload();await ready();await tab('quiz');assert.equal(await page.locator('#af-notes').inputValue(),'AiFn 16: bukti data publik dan batasan');assert.ok(await page.locator('#af-done').isChecked());
  await page.locator('[data-af-pane="quiz"] summary').click();const pending=page.waitForEvent('download');await page.locator('#af-export').click();const exported=JSON.parse(await fs.readFile(await(await pending).path(),'utf8'));assert.equal(Object.keys(exported.lessons).length,16);
  for(const bad of [{...exported,course:'iasd'},{...exported,version:99},{...exported,lastSession:17},{...exported,lessons:{'17':{notes:'bad',done:true}}}]){await page.locator('#af-import').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bad))});await page.waitForFunction(()=>document.querySelector('#aifn-status').textContent.includes('Impor ditolak'));}
  for(const modern of [false,true]){const valid=structuredClone(exported);delete valid.lastSession;if(modern)valid.lastSession=16;valid.lessons['16'].notes=modern?'new valid backup':'legacy valid backup';await page.locator('#af-import').setInputFiles({name:'valid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(valid))});await waitForAifnImport(page,valid.lessons['16'].notes);assert.equal(await page.locator('#af-notes').inputValue(),valid.lessons['16'].notes);await page.locator('[data-af-pane="quiz"] summary').click();}
  assert.equal(await page.evaluate(()=>localStorage.getItem('hicall-iasd-smoke-sentinel')),'untouched');
  await tab('practice');for(const [suffix,contains]of [['aifn-labs.ipynb','nbformat'],['aifn-finance.csv','duration'],['README.txt','Jupyter']]){await page.waitForTimeout(200);const d=page.waitForEvent('download');await page.locator(`a[download][href$="${suffix}"]`).click();const content=await fs.readFile(await(await d).path(),'utf8');assert.ok(content.includes(contains));if(suffix.endsWith('ipynb'))assert.equal(JSON.parse(content).nbformat,4);}
  await session(9);await tab('practice');await context.grantPermissions(['clipboard-read','clipboard-write']);await page.locator('#af-copy').click();await page.waitForFunction(()=>document.querySelector('#af-copy-status').textContent.includes('Prompt tersalin'));assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),course.lessons[8].prompt);
  await page.goto(`${baseUrl}/aifn/studio?mode=teach#1`);await ready();assert.ok(await page.locator('[data-af-pane="teach"]').isVisible());await page.locator('[data-af-tab="teach"]').focus();await page.keyboard.press('Home');assert.equal(await page.locator('[data-af-tab="concept"]').getAttribute('aria-selected'),'true');await page.keyboard.press('ArrowRight');assert.equal(await page.locator('[data-af-tab="practice"]').getAttribute('aria-selected'),'true');
  await session(5);await page.goto(`${baseUrl}/aifn`);await page.locator('#aifn-resume').click();await ready();assert.equal(new URL(page.url()).hash,'#5');
  await page.goto(`${baseUrl}/aifn/studio?resume=1`);await ready();assert.equal(new URL(page.url()).hash,'#5');
  for(let i=0;i<2;i++){await page.locator('#aifn-theme').click();await overflow(`theme ${i}`);}
  const dev=await page.locator('script[src*="@vite"]').count()>0;let offline='Production-only pack verification not run on Vite dev';
  if(!dev){
   await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});
   // A page route cannot reliably fault requests owned by the service worker. Inject a cache-write failure in the page realm instead.
   await page.evaluate(()=>{window.__aifnOriginalCachePut=Cache.prototype.put;Cache.prototype.put=function(request,response){const url=typeof request==='string'?request:request.url;if(new URL(url,location.origin).pathname==='/aifn/README.txt')return Promise.reject(new DOMException('Test fixture: storage quota exhausted','QuotaExceededError'));return window.__aifnOriginalCachePut.call(this,request,response);};});
   await page.locator('#aifn-offline-prepare').click();
   await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='error',null,{timeout:45000});
   assert.match(await page.locator('#aifn-pwa-status').innerText(),/belum siap/i);
   assert.equal(await page.evaluate(async()=>Boolean(await(await caches.open('hicall-aifn-pack-v2')).match('/aifn/offline-receipt.json'))),false);
   await page.evaluate(()=>{Cache.prototype.put=window.__aifnOriginalCachePut;delete window.__aifnOriginalCachePut;});
   await page.locator('#aifn-offline-prepare').click();
   await page.waitForFunction(()=>document.documentElement.dataset.aifnOffline==='ready',null,{timeout:45000});
   await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await ready();
   for(const l of course.lessons){await session(l.id);assert.ok(await page.locator(`[data-course-visual="${l.id}"]`).count()>=1);}
   await page.goto(`${baseUrl}/aifn`);assert.ok(await page.locator('[data-aifn-overview]').isVisible());await page.locator('#aifn-resume').click();await ready();assert.equal(new URL(page.url()).hash,'#16');await context.setOffline(false);
   offline='PASS actual prepared-cache reload, all sessions, overview and resume offline; explicit storage-failure fixture and recovery';
  }
  // Network fixtures exist only in tests; application content never replaces source records.
  const failureContext=await browser.newContext({viewport:profile.viewport,serviceWorkers:'block'}),failure=await failureContext.newPage();
  try{let release;const gate=new Promise(resolve=>release=resolve);await failure.route('**/aifn/data/credit.json',async r=>{await gate;await r.continue();});await failure.goto(`${baseUrl}/aifn/studio?fixture=loading#2`);await failure.waitForSelector('[data-aifn-data-state="loading"]');release();await failure.waitForSelector('[data-aifn-data-state="ready"]');await failure.unroute('**/aifn/data/credit.json');for(const response of [{status:503,body:'unavailable'},{status:200,body:JSON.stringify({meta:source.meta,records:[]})},{status:200,body:JSON.stringify({meta:source.meta,records:[{amount:'broken'}]})}]){await failure.route('**/aifn/data/credit.json',r=>r.fulfill({contentType:'application/json',...response}));await failure.goto(`${baseUrl}/aifn/studio?fixture=${response.status}-${response.body.length}#2`);await failure.waitForSelector(`[data-aifn-data-state="${response.body.includes('"records":[]')?'empty':'error'}"]`);await failure.unroute('**/aifn/data/credit.json');await failure.locator('#af-retry').click();await failure.waitForSelector('[data-aifn-data-state="ready"]');}}finally{await failureContext.close();}
  assert.deepEqual(errors,[],'No page errors');await fs.mkdir('output',{recursive:true});await page.screenshot({path:`output/aifn-${profile.name}.png`,fullPage:true});
  const report={profile:profile.name,sessions:results,data:{records:source.records.length,holdout:values.n,mae:values.mae,auc:values.auc},storage:'PASS legacy and optional-field backups, notes, done, isolation and rejection',keyboard:'PASS roving tabs, chart dialog Escape and focus return',downloads:'PASS actual notebook, finance CSV, README',install:'PASS manifest and manual fallback dialog',resume:'PASS overview and startup resume',recovery:'PASS gated loading, HTTP error, actual empty response, malformed response, retry',offline,errors};await fs.writeFile(`output/aifn-smoke-${profile.name}.json`,JSON.stringify(report,null,2));return report;
 }finally{await context.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const{chromium}=await import('playwright');const browser=await chromium.launch({headless:true});try{for(const profile of [{name:'desktop',viewport:{width:1365,height:900}},{name:'mobile',viewport:{width:390,height:844},isMobile:true,hasTouch:true},{name:'narrow',viewport:{width:320,height:740},isMobile:true,hasTouch:true}])console.log(JSON.stringify(await runAifnSmoke(browser,process.argv[2]??'http://127.0.0.1:4331',profile)));}finally{await browser.close();}}
