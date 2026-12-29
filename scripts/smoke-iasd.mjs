import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { assertIasdKeyboardTarget } from './test-iasd-focus-helpers.mjs';
import { checkStockEvidence } from './test-iasd-stock-evidence.mjs';
import { checkElicitationEvidence } from './test-iasd-elicitation-evidence.mjs';
import { checkTaskEvidence } from './test-iasd-task-evidence.mjs';
import { checkUsecaseEvidence } from './test-iasd-usecase-evidence.mjs';
import { checkActivityResults } from './test-iasd-activity-results.mjs';
import { checkQuantityEvidence } from './test-iasd-quantity-evidence.mjs';
import { checkCancellationEvidence } from './test-iasd-cancellation-evidence.mjs';

const course = JSON.parse(await fs.readFile('src/data/iasd-course.json', 'utf8'));
const key = `hicall-iasd-studio-${course.version}`;

export async function runIasdSmoke(browser, baseUrl, profile) {
  const context = await browser.newContext({ viewport: profile.viewport, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const results = [];
  const tab = async name => { await page.locator(`#tab-${name}`).click(); assert.ok(await page.locator(`#pane-${name}`).isVisible()); };
  const checkOverflow = async label => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, `${profile.name} IASD overflow: ${label}`);
  const session = async n => {
    await page.evaluate(value => { location.hash = String(value); }, n);
    await page.waitForFunction(title => document.querySelector('#main h1')?.textContent === title, course.lessons[n - 1].title);
    await tab('concept');
  };
  const select = (name, value) => page.locator(`select[data-setting="${name}"]`).selectOption(value);
  const check = (name, value = true) => page.locator(`input[data-setting="${name}"]`).setChecked(value);
  const range = (name, value) => page.locator(`input[data-setting="${name}"]`).evaluate((el, number) => { el.value = String(number); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
  const action = (name, value) => page.locator(`[data-simact="${name}"]${value ? `[data-value="${value}"]` : ''}`).click();
  const feedback = async text => assert.ok((await page.locator('#sim-viz').innerText()).includes(text), `Simulator feedback lacks ${text}`);
  const simulator = async n => {
    switch (n) {
      case 1:
        await select('change', 'stabil'); await feedback('relatif stabil');
        for (const change of ['sering', 'stabil']) for (const access of ['ada', 'sulit']) {
          await select('change', change); await select('access', access);
          const expected = access === 'sulit' ? 'klarifikasi' : change === 'sering' ? 'iterasi' : 'bertahap';
          for (const decision of ['iterasi', 'bertahap', 'klarifikasi']) {
            await select('s1Decision', decision);
            assert.ok(await page.locator('[data-iasd-prediction]').isVisible(), 'Changed prediction must invalidate previous feedback');
            await page.locator('[data-simact="s1review"]').focus();
            await page.locator('[data-simact="s1review"]').press('Enter');
            await feedback(decision === expected ? 'Tepat untuk asumsi latihan.' : 'Tinjau alasan pilihan.');
            await feedback('pembaruan malam');
            await feedback(expected === 'bertahap' ? 'Aturan stabil bukan data stok mutakhir' : expected === 'iterasi' ? 'stok terkonfirmasi' : 'test kandidat tetap dapat disusun');
          }
        }
        assert.equal((await checkStockEvidence(page)).answers, 18);
        await page.locator('[data-iasd-supplement="1"] summary').focus();
        await page.locator('[data-iasd-supplement="1"] summary').press('Enter');
        const example1 = await page.locator('[data-iasd-supplement="1"]').innerText();
        for (const text of ['FR-STOK-v1', 'TC-STOK', 'tanpa reservasi baru', 'bukti belum tersedia', 'implementasi kelak', 'operasi kelak', 'bukan mode stok', 'AC-BUKTI', '1 - 2 = -1', '2 - 2 = 0']) assert.ok(example1.includes(text), `S01 worked example lacks ${text}`);
        await checkOverflow('S01 expanded nightly-stock example');
        for (const field of ['change', 'access', 's1Decision']) assert.ok(await page.locator(`[data-setting="${field}"]`).evaluate(el => el.getBoundingClientRect().height >= 44), `S01 tap target: ${field}`);
        await select('change', 'sering'); await select('access', 'ada'); await select('s1Decision', 'iterasi'); await action('s1review');
        await page.reload({ waitUntil: 'networkidle' });
        assert.equal(await page.locator('[data-setting="s1Decision"]').inputValue(), 'iterasi');
        await feedback('Tepat untuk asumsi latihan.');
        await tab('reflect');
        for (const text of ['ruang rapat', 'P/Q/R', 'P bukan otomatis ditolak', 'R bukan reservasi berhasil']) assert.ok((await page.locator('[data-iasd-transfer="1"]').innerText()).includes(text));
        await tab('teach'); await page.locator('[data-iasd-facilitation="1"] summary').click(); assert.ok((await page.locator('[data-iasd-facilitation="1"]').innerText()).includes('Rubrik diagnostik'));
        await tab('concept');
        break;
      case 2:
        await select('category', 'kebutuhan'); await action('classify'); await feedback('Tepat.');
        await select('quote', '1');
        assert.ok(!(await page.locator('#sim-viz .feedback').count()), 'Changed quote must invalidate classification feedback');
        await action('classify'); await feedback('Tinjau kembali.');
        await select('category', 'asumsi'); await action('classify'); await feedback('Tepat.');
        for (const [quote, expected] of ['kebutuhan', 'asumsi', 'fakta', 'pertanyaan'].entries()) {
          await select('quote', String(quote));
          for (const category of ['fakta', 'asumsi', 'kebutuhan', 'pertanyaan']) {
            await select('category', category); await action('classify');
            await feedback(category === expected ? 'Tepat.' : 'Tinjau kembali.');
          }
        }
        await page.locator('[data-iasd-elicitation] summary').focus();
        await page.locator('[data-iasd-elicitation] summary').press('Enter');
        for (const stock of ['1', '3']) for (const approval of ['belum', 'sudah']) {
          await select('s2Stock', stock); await select('s2Approval', approval);
          await select('s2Limit', approval === 'belum' ? '2' : '5');
          for (const outcome of ['tolak', 'reservasi']) for (const status of ['usulan', 'disepakati']) {
            await select('s2Outcome', outcome); await select('s2Status', status);
            await page.locator('[data-simact="s2review"]').focus();
            await page.locator('[data-simact="s2review"]').press('Enter');
            const correct = outcome === (stock === '1' ? 'tolak' : 'reservasi') && status === (approval === 'belum' ? 'usulan' : 'disepakati');
            await feedback(correct ? 'Kedua prediksi tepat.' : 'Ada prediksi yang perlu direvisi.');
            await feedback(stock === '1' ? 'tidak membuat reservasi' : 'mencatat reservasi dua');
            await feedback('bukan spinner detik satu');
            await feedback('empat pemeriksaan berbeda');
            await feedback('tetap salah terhadap FR01');
            await feedback('actual test beban belum diuji');
          }
        }
        await select('s2Limit', '2');
        assert.ok(await page.locator('[data-iasd-s2-prediction]').isVisible(), 'Changed SLA must invalidate checked prediction');
        await action('s2review'); await feedback('belum memenuhi batas');
        await select('s2Limit', '5'); await action('s2review'); await feedback('memenuhi batas');
        await page.reload({ waitUntil: 'networkidle' });
        await feedback('memenuhi batas');
        assert.equal(await page.locator('[data-setting="s2Limit"]').inputValue(), '5');
        assert.equal((await checkElicitationEvidence(page)).answers, 32);
        await page.locator('[data-iasd-supplement="2"] summary').click();
        const example2 = await page.locator('[data-iasd-supplement="2"]').innerText();
        for (const text of ['FR01-v0', 'Kartu bukti A', 'Kartu lawan B', 'AC-WAKTU-v0', 'hasil akhir', 'actual test beban', 'AC-HASIL', 'Audit dinamis']) assert.ok(example2.includes(text), `S02 worked example lacks ${text}`);
        await checkOverflow('session 2 expanded example');
        await tab('reflect');
        const transfer2 = await page.locator('[data-iasd-transfer="2"]').innerText();
        for (const text of ['peminjaman proyektor', 'Kartu P', 'kartu Q', 'tabel A/B', 'belum ada']) assert.ok(transfer2.includes(text), `S02 transfer lacks ${text}`);
        await tab('teach'); await page.locator('[data-iasd-facilitation="2"] summary').click();
        assert.ok((await page.locator('[data-iasd-facilitation="2"]').innerText()).includes('Rubrik diagnostik'));
        await tab('concept');
        for (const dark of [false, true]) {
          if ((await page.locator('html').evaluate(el => el.classList.contains('dark'))) !== dark) await page.locator('[data-act="theme"]').click();
          await page.locator('[data-iasd-elicitation]').evaluate(el => { el.open = true; });
          const appearance = await page.evaluate(() => {
            const rgb = value => (value.match(/[\d.]+/g) || []).map(Number);
            const luminance = color => rgb(color).slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
            const failures = [];
            const nodes = document.querySelectorAll('[data-iasd-supplement="2"] *, [data-iasd-elicitation] *, [data-iasd-s2-evidence-controls] *, [data-iasd-s2-evidence] *, #sim-viz .feedback *');
            for (const el of nodes) {
              if (!el.checkVisibility() || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || el.tagName === 'OPTION') continue;
              const style = getComputedStyle(el); let ancestor = el, bg;
              while (ancestor) { const color = getComputedStyle(ancestor).backgroundColor; if (rgb(color)[3] !== 0) { bg = color; break; } ancestor = ancestor.parentElement; }
              const a = luminance(style.color), b = luminance(bg || 'rgb(255,255,255)'), ratio = (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
              const size = parseFloat(style.fontSize), large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
              if (ratio < (large ? 3 : 4.5)) failures.push({ text: el.textContent.slice(0, 40), ratio });
            }
            return failures;
          });
          assert.deepEqual(appearance, [], `S02 contrast failed in ${dark ? 'dark' : 'light'} mode`);
          for (const field of ['s2Stock', 's2Approval', 's2Limit', 's2Outcome', 's2Status']) {
            const control = page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== 'none' && el.getBoundingClientRect().height >= 44), `S02 focus/tap target: ${field}`);
          }
          await checkOverflow(`S02 expanded ${dark ? 'dark' : 'light'}`);
        }
        break;
      case 3:
        await select('join', 'parallel'); for (let i = 0; i < 4; i++) await action('token'); await feedback('MACET');
        await select('join', 'exclusive'); await action('token'); await feedback('mencapai akhir');
        for (const stock of ['cukup', 'kurang']) for (const join of ['exclusive', 'parallel']) {
          await select('stock', stock); await select('join', join);
          for (const prediction of ['akhir', 'tunggu']) {
            await select('s3Outcome', prediction);
            await page.locator('[data-simact="s3review"]').focus();
            await page.locator('[data-simact="s3review"]').press('Enter');
            await feedback(prediction === (join === 'parallel' ? 'tunggu' : 'akhir') ? 'Prediksi tepat.' : 'Prediksi perlu direvisi.');
            await feedback(stock === 'cukup' ? 'Reservasi: satu token' : 'Beri tahu: satu token');
            await feedback(join === 'parallel' ? 'tidak pernah diaktifkan' : 'Tidak menunggu cabang lain');
            await feedback(stock === 'cukup' ? 'reservasi dua dan sisa tersedia satu, belum lunas' : 'penolakan tanpa reservasi baru, tersedia tetap satu');
            for (const text of ['End bukan bukti pesanan diterima', 'bukan bukti rollback', 'FR-STOK-03', 'Actual backend belum diuji']) await feedback(text);
          }
        }
        assert.equal((await checkTaskEvidence(page)).answers, 24);
        await select('stock', 'cukup'); await select('join', 'parallel');
        assert.ok(await page.locator('[data-iasd-s3-prediction]').isVisible(), 'Changed stock must invalidate BPMN prediction');
        await select('s3Outcome', 'tunggu'); await action('s3review');
        await page.reload({ waitUntil: 'networkidle' }); await feedback('Prediksi tepat.');
        await page.locator('[data-iasd-supplement="3"] summary').press('Enter');
        const example3 = await page.locator('[data-iasd-supplement="3"]').innerText();
        for (const text of ['jejak A', 'Kartu lawan C', 'Kartu D', '1 - 2 = -1', 'jangan mengisi cadangan nol', 'AC-KURANG', 'actual backend belum diuji', 'diagram tidak menunjukkan rollback']) assert.ok(example3.includes(text), `S03 example lacks ${text}`);
        await checkOverflow('S03 expanded task-contract example');
        await tab('reflect');
        const transfer3 = await page.locator('[data-iasd-transfer="3"]').innerText();
        for (const text of ['perpustakaan', 'P/Q', 'Kartu R', 'Kartu S', 'ledger tidak dicatat', 'kontrak task', 'belum membuktikan buku diserahkan']) assert.ok(transfer3.includes(text), `S03 transfer lacks ${text}`);
        await tab('teach'); await page.locator('[data-iasd-facilitation="3"] summary').click();
        assert.ok((await page.locator('[data-iasd-facilitation="3"]').innerText()).includes('Rubrik diagnostik'));
        for (const text of ['35 menit', 'P/Q/R/S', 'belum dapat dihitung', 'pemilik peminjaman']) assert.ok((await page.locator('[data-iasd-facilitation="3"]').innerText()).includes(text));
        await tab('concept');
        for (const dark of [false, true]) {
          if ((await page.locator('html').evaluate(el => el.classList.contains('dark'))) !== dark) await page.locator('[data-act="theme"]').click();
          const control = page.locator('[data-setting="s3Outcome"]'); await control.focus();
          await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
          assert.ok(await control.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== 'none' && el.getBoundingClientRect().height >= 44), 'S03 focus/tap target');
          await checkOverflow(`S03 expanded ${dark ? 'dark' : 'light'}`);
          assert.deepEqual(await page.evaluate(() => {
            const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
            const lum = c => rgb(c).slice(0,3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v+.055)/1.055)**2.4; }).reduce((s,v,i) => s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="3"] *, #control-s3Outcome, #sim-viz .feedback *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType===3 && n.textContent.trim())).flatMap(el => {
              const style=getComputedStyle(el); let ancestor=el, bg='rgb(255,255,255)';
              while(ancestor) { const color=getComputedStyle(ancestor).backgroundColor; if(rgb(color)[3]!==0){bg=color;break;} ancestor=ancestor.parentElement; }
              const a=lum(style.color),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05),size=parseFloat(style.fontSize),large=size>=24 || (size>=18.66 && Number(style.fontWeight)>=700);
              return ratio < (large?3:4.5) ? [{text:el.textContent.slice(0,40),ratio}] : [];
            });
          }), [], 'S03 scanned text must meet AA in both themes');
        }
        break;
      case 4:
        await select('actor', 'Database internal'); await feedback('bukan aktor');
        for (const actor of ['Pelanggan', 'Penyedia bayar', 'Database internal']) for (const stock of ['1', '3']) {
          await select('actor', actor); await select('s4Stock', stock);
          for (const role of ['eksternal', 'internal']) for (const outcome of ['tolak', 'reservasi', 'lunas']) {
            await select('s4Role', role); await select('s4Outcome', outcome);
            await page.locator('[data-simact="s4review"]').press('Enter');
            const correct = role === (actor === 'Database internal' ? 'internal' : 'eksternal') && outcome === (stock === '1' ? 'tolak' : 'reservasi');
            await feedback(correct ? 'Kedua prediksi tepat.' : 'Revisi prediksi dengan kontrak.');
            await feedback(stock === '1' ? 'tanpa reservasi baru' : 'reservasi dua unit');
            await feedback('belum membuktikan pembayaran berhasil');
            await feedback(stock === '1' ? 'reservasi 0 → 0' : 'reservasi 0 → 2');
            await feedback('permintaan pembayaran 0 → 0');
            await feedback('Kartu lawan C');
            await feedback('Screenshot pesan tidak membaca ledger; actual backend belum diuji');
            await feedback('jangan menghapus alternatif lewat precondition');
          }
        }
        assert.equal((await checkUsecaseEvidence(page)).answers, 24);
        await select('s4Stock', '1');
        assert.ok(await page.locator('[data-iasd-s4-prediction]').isVisible(), 'Stock change must invalidate S04 feedback');
        await select('s4Role', 'internal'); await select('s4Outcome', 'tolak'); await action('s4review');
        await page.reload({ waitUntil: 'networkidle' }); await feedback('Kedua prediksi tepat.');
        assert.equal(await page.locator('[data-setting="s4Stock"]').inputValue(), '1');
        const example4 = page.locator('[data-iasd-supplement="4"] summary'); await example4.press('Enter');
        const text4 = await page.locator('[data-iasd-supplement="4"]').innerText();
        for (const phrase of ['UC01-A', 'Kartu lawan C', 'Pesan benar, efek salah', 'terkorelasi U4', 'Histori lain tetap', 'bukti rollback']) assert.ok(text4.includes(phrase), `S04 worked example lacks ${phrase}`);
        await example4.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="4"]').getAttribute('open'), null); await example4.press('Enter');
        await tab('reflect'); assert.ok((await page.locator('[data-iasd-transfer="4"]').innerText()).includes('peminjaman kamera'));
        const transfer4 = await page.locator('[data-iasd-transfer="4"]').innerText();
        for (const phrase of ['P:', 'Q:', 'Layanan Pembayaran', 'actual belum diuji', 'peminjam tidak diasumsikan berinteraksi langsung']) assert.ok(transfer4.includes(phrase), `S04 transfer lacks ${phrase}`);
        await page.locator('[data-note="2"]').fill('Transfer kamera: boundary aplikasi; stok satu menolak dua; stok tiga reservasi dua; pembayaran belum terbukti.');
        await page.reload({ waitUntil: 'networkidle' }); await tab('reflect');
        assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer kamera'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="4"] summary').press('Enter');
        assert.ok((await page.locator('[data-iasd-facilitation="4"]').innerText()).includes('Rubrik diagnostik'));
        assert.ok((await page.locator('[data-iasd-facilitation="4"]').innerText()).includes('delta per U4'));
        await tab('concept');
        for (const dark of [false, true]) {
          if ((await page.locator('html').evaluate(el => el.classList.contains('dark'))) !== dark) await page.locator('[data-act="theme"]').click();
          await page.locator('[data-iasd-supplement="4"]').evaluate(el => { el.open = true; });
          for (const field of ['actor', 's4Stock', 's4Role', 's4Outcome']) {
            const control = page.locator(`[data-setting="${field}"]`);
            await assertIasdKeyboardTarget(page, control, `S04 keyboard/tap target ${field}`);
          }
          await checkOverflow(`S04 expanded ${dark ? 'dark' : 'light'}`);
          assert.deepEqual(await page.evaluate(() => {
            const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
            const lum = c => rgb(c).slice(0,3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v+.055)/1.055)**2.4; }).reduce((s,v,i) => s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="4"] *, #sim-controls label, #sim-controls select, #sim-viz .feedback *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType===3 && n.textContent.trim())).flatMap(el => {
              const style=getComputedStyle(el); let ancestor=el, bg='rgb(255,255,255)';
              while(ancestor) { const color=getComputedStyle(ancestor).backgroundColor; if(rgb(color)[3]!==0){bg=color;break;} ancestor=ancestor.parentElement; }
              const a=lum(style.color),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05),size=parseFloat(style.fontSize),large=size>=24 || (size>=18.66 && Number(style.fontWeight)>=700);
              return ratio < (large?3:4.5) ? [{text:el.textContent.slice(0,40),ratio}] : [];
            });
          }), [], 'S04 scanned text must meet AA in both themes');
        }
        break;
      case 5:
        for (const join of ['join', 'merge']) for (const address of [false, true]) for (const label of [false, true]) {
          await select('join', join); await check('address', address); await check('label', label);
          const released = join === 'join' ? address && label : address || label;
          const expected = !released ? 'tunggu' : address && label ? 'sah' : 'dini';
          const evidenceRows = page.locator('[data-iasd-s5-evidence] tbody tr');
          assert.equal(await evidenceRows.nth(0).locator('td').last().innerText(), `${Number(address)} token tersedia`);
          assert.equal(await evidenceRows.nth(1).locator('td').last().innerText(), `${Number(label)} token tersedia`);
          assert.equal(await evidenceRows.nth(2).locator('td').last().innerText(), `${Number(address) + Number(label)} dari 2`);
          assert.equal(await evidenceRows.nth(3).locator('td').last().innerText(), released ? 'Ya, bukan jumlah eksekusi Kirim' : 'Tidak');
          assert.equal(await evidenceRows.nth(4).locator('td').last().innerText(), 'Diasumsikan, bukan diperiksa join');
          for (const prediction of ['tunggu', 'sah', 'dini']) {
            await select('s5Outcome', prediction);
            await page.locator('[data-simact="s5review"]').press('Enter');
            await feedback(prediction === expected ? 'Prediksi dan alasan cocok.' : 'Pisahkan aliran dari izin bisnis.');
            await feedback(!released ? 'Tidak ada token keluar' : address && label ? 'kedua prasyarat terpenuhi' : 'satu prasyarat belum selesai');
            for (const text of ['Join tidak membaca isi hasil validasi', 'Kartu E tertulis', 'FR-KIRIM-v1', 'actual belum diuji', 'bukan rollback']) await feedback(text);
          }
        }
        assert.equal((await checkActivityResults(page)).answers, 18);
        await select('join', 'merge'); await check('address', true); await check('label', false);
        await select('s5Outcome', 'dini'); await action('s5review'); await feedback('Prediksi dan alasan cocok.');
        await check('label', true); assert.ok(await page.locator('[data-iasd-s5-prediction]').isVisible(), 'Task change must invalidate S05 prediction');
        await check('label', false); await action('s5review');
        await page.reload({ waitUntil: 'networkidle' }); await feedback('Prediksi dan alasan cocok.');
        const example5 = page.locator('[data-iasd-supplement="5"] summary'); await example5.press('Enter');
        for (const text of ['bypass', 'Kartu lawan E', 'FR-KIRIM-v1', 'AC-E', 'AC-F', 'alamat tidak valid', 'F bukan pengamatan alamat gagal', 'actual belum diuji']) assert.ok((await page.locator('[data-iasd-supplement="5"]').innerText()).includes(text), `S05 example lacks ${text}`);
        await example5.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="5"]').getAttribute('open'), null); await example5.press('Enter');
        await tab('reflect');
        for (const text of ['sertifikat', 'Q:', 'R:', 'S:', 'tidak boleh direlabel', 'tidak cocok', 'refund', 'actual belum diuji']) assert.ok((await page.locator('[data-iasd-transfer="5"]').innerText()).includes(text), `S05 transfer lacks ${text}`);
        await page.locator('[data-note="2"]').fill('Transfer sertifikat: pembayaran dan identitas wajib; bypass menghasilkan token selesai tanpa validasi ulang.');
        await page.reload({ waitUntil: 'networkidle' }); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer sertifikat'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="5"] summary').press('Enter');
        for (const text of ['Rubrik diagnostik', 'AC-Q', 'AC-F', '35 menit', 'FR-KIRIM-v1', 'efek tetap nol']) assert.ok((await page.locator('[data-iasd-facilitation="5"]').innerText()).includes(text), `S05 instructor lacks ${text}`); await tab('concept');
        for (const dark of [false, true]) {
          if ((await page.locator('html').evaluate(el => el.classList.contains('dark'))) !== dark) await page.locator('[data-act="theme"]').click();
          await page.locator('[data-iasd-supplement="5"]').evaluate(el => { el.open = true; });
          const prediction = page.locator('[data-setting="s5Outcome"]');
          await assertIasdKeyboardTarget(page, prediction, 'S05 keyboard/tap target');
          for (const field of ['address', 'label']) {
            const control = page.locator(`[data-setting="${field}"]`); await control.focus(); await control.press('Space'); await control.press('Space');
            assert.ok(await control.evaluate(el => el.closest('label').getBoundingClientRect().height >= 44), `S05 checkbox target ${field}`);
          }
          await checkOverflow(`S05 ${dark ? 'dark' : 'light'}`);
          assert.deepEqual(await page.evaluate(() => {
            const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
            const lum = c => rgb(c).slice(0,3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v+.055)/1.055)**2.4; }).reduce((s,v,i) => s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="5"] *, [data-iasd-s5-evidence] *, #sim-controls label, #sim-controls select, #sim-viz .feedback *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType===3 && n.textContent.trim())).flatMap(el => {
              const style=getComputedStyle(el); let ancestor=el, bg='rgb(255,255,255)';
              while(ancestor) { const color=getComputedStyle(ancestor).backgroundColor; if(rgb(color)[3]!==0){bg=color;break;} ancestor=ancestor.parentElement; }
              const a=lum(style.color),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05),size=parseFloat(style.fontSize),large=size>=24 || (size>=18.66 && Number(style.fontWeight)>=700);
              return ratio < (large?3:4.5) ? [{text:el.textContent.slice(0,40),ratio}] : [];
            });
          }), [], 'S05 scanned text AA');
        }
        break;
      case 6:
        await action('pay'); await action('pay'); await select('mode', 'baru'); await feedback('efek ganda');
        await page.locator('[data-iasd-recovery] summary').press('Enter');
        for (const status of ['unknown', 'paid', 'rejected']) for (const identity of ['match', 'mismatch', 'payload', 'missing']) {
          await select('s6Status', status); await select('s6Identity', identity);
          const expected = identity !== 'match' ? 'review' : status === 'unknown' ? 'query' : status === 'paid' ? 'record' : 'review';
          const proof6 = page.locator('[data-iasd-s6-proof] tbody tr td:nth-child(2)');
          const rows6 = ['O-AR1 / K-AR1; produk A; 2 unit', identity === 'mismatch' ? 'O-AR2 / K-AR2' : 'O-AR1 / K-AR1', identity === 'missing' ? 'Belum dicatat, bukan 0' : identity === 'payload' ? '3 unit' : '2 unit', identity === 'missing' ? 'Belum dapat dihitung' : identity === 'payload' ? '1 unit' : '0 unit', status === 'unknown' ? 'Belum ada hasil akhir diterima' : status, identity !== 'match' || status === 'unknown' ? 'Belum pasti' : status === 'paid' ? 'Berhasil terkonfirmasi' : 'Penolakan terkonfirmasi'];
          assert.deepEqual(await proof6.allTextContents(), rows6);
          for (const decision of ['query', 'record', 'review']) {
            await select('s6Decision', decision); await page.locator('[data-simact="s6review"]').press('Enter');
            await feedback(decision === expected ? 'Keputusan sesuai bukti.' : 'Revisi tindakan, bukan riwayat.');
            await feedback(identity === 'payload' ? 'Payload berbeda' : identity === 'missing' ? 'Jumlah belum dicatat' : identity === 'mismatch' ? 'Identitas tidak cocok' : status === 'unknown' ? 'Belum ada hasil otoritatif' : status === 'paid' ? 'Tercatat berhasil untuk O-AR1/K-AR1' : 'Penolakan terkonfirmasi untuk O-AR1/K-AR1');
            if (identity === 'mismatch') await feedback('hasil target tetap belum pasti');
            assert.deepEqual(await proof6.allTextContents(), rows6, 'Decision cannot rewrite message evidence');
            for (const mode of ['idempotent', 'baru']) {
              await select('mode', mode);
              assert.deepEqual(await proof6.allTextContents(), rows6, 'Retry strategy cannot rewrite independent evidence');
              assert.ok(await page.locator('[data-iasd-s6-feedback]').isVisible());
            }
          }
        }
        await select('s6Status', 'paid'); await select('s6Identity', 'match'); await select('s6Decision', 'record'); await action('s6review');
        await select('s6Status', 'unknown'); assert.ok(await page.locator('[data-iasd-s6-prediction]').isVisible(), 'S06 changed evidence invalidates feedback');
        await select('s6Status', 'paid'); await action('s6review');
        await page.reload({ waitUntil: 'networkidle' }); await feedback('Keputusan sesuai bukti.');
        const example6 = page.locator('[data-iasd-supplement="6"] summary'); await example6.press('Enter');
        const exampleText6 = await page.locator('[data-iasd-supplement="6"]').innerText();
        for (const text of ['K-AR1', 'AC-KORELASI', 'Kartu lawan E', 'actual backend belum diuji']) assert.ok(exampleText6.includes(text));
        await example6.press('Escape'); await example6.press('Enter');
        await tab('reflect');
        const transfer6 = await page.locator('[data-iasd-transfer="6"]').innerText();
        for (const text of ['tiket lokakarya', 'Kartu P', 'Q menerima', 'R memakai', 'actual belum diuji']) assert.ok(transfer6.includes(text));
        await page.locator('[data-note="2"]').fill('Transfer tiket: callback sama bukan izin efek baru; cocokkan identitas dan hasil otoritatif.');
        await page.reload({ waitUntil: 'networkidle' }); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer tiket'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="6"] summary').press('Enter');
        const teaching6 = await page.locator('[data-iasd-facilitation="6"]').innerText();
        for (const text of ['Rubrik diagnostik', '35 menit', 'AC-KORELASI', 'tagihan baru nol']) assert.ok(teaching6.includes(text));
        await tab('concept');
        for (const dark of [false, true]) {
          if ((await page.locator('html').evaluate(el => el.classList.contains('dark'))) !== dark) await page.locator('[data-act="theme"]').click();
          await page.locator('[data-iasd-supplement="6"]').evaluate(el => { el.open = true; });
          for (const field of ['mode', 's6Status', 's6Identity', 's6Decision']) {
            const control = page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== 'none' && el.getBoundingClientRect().height >= 44), `S06 focus/tap ${field}`);
          }
          await checkOverflow(`S06 ${dark ? 'dark' : 'light'}`);
          assert.deepEqual(await page.evaluate(() => {
            const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
            const lum = c => rgb(c).slice(0,3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v+.055)/1.055)**2.4; }).reduce((s,v,i) => s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="6"] *, [data-iasd-recovery] *, [data-iasd-s6-proof] *, #sim-viz [data-iasd-s6-feedback] *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType===3 && n.textContent.trim())).flatMap(el => {
              const style=getComputedStyle(el); let ancestor=el, bg='rgb(255,255,255)';
              while(ancestor) { const color=getComputedStyle(ancestor).backgroundColor; if(rgb(color)[3]!==0){bg=color;break;} ancestor=ancestor.parentElement; }
              const a=lum(style.color),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05),size=parseFloat(style.fontSize),large=size>=24 || (size>=18.66 && Number(style.fontWeight)>=700);
              return ratio < (large?3:4.5) ? [{text:el.textContent.slice(0,40),ratio}] : [];
            });
          }), [], 'S06 scanned text AA');
        }
        break;
      case 7:
        await range('qty', 0); await feedback('melanggar'); await check('draft'); await feedback('Draft boleh kosong');
        await page.locator('[data-iasd-object-contract] summary').press('Enter');
        await checkQuantityEvidence(page);
        for (const draft of [false, true]) for (const qty of [0, 1, 4]) for (const event of ['save', 'submit']) {
          await check('draft', draft); await range('qty', qty); await select('s7Event', event);
          const expected = qty > 0 || (draft && event === 'save') ? 'allow' : 'reject';
          assert.deepEqual(await page.locator('[data-iasd-s7-ledger] tbody tr').allTextContents(), [
            `Objek OrderItem${qty}`, `Total unit: objek × 3${qty * 3}`, `Operasi${event === 'save' ? 'saveDraft()' : 'submit()'}`,
            `Kebijakan draft kosong${draft ? 'Diizinkan' : 'Tidak diizinkan'}`, `Guard jumlah baris${expected === 'allow' ? 'Lolos syarat jumlah' : 'Ditolak dari jumlah'}`
          ], 'S07 ledger must follow object count, units, operation and policy');
          for (const decision of ['allow', 'reject']) for (const owner of ['Order', 'UI']) {
            await select('s7Decision', decision); await select('s7Owner', owner); await page.locator('[data-simact="s7review"]').press('Enter');
            await feedback(decision === expected && owner === 'Order' ? 'Kontrak dan owner tepat.' : 'Tinjau kontrak atau owner.');
            await feedback(expected === 'allow' ? 'Operasi diizinkan' : 'Operasi ditolak');
            await feedback('Order menjaga invariant');
            await feedback(`total ${qty * 3} unit dari ${qty} objek`); await feedback('Jejak D tertulis'); await feedback('D bukan hasil simulator ini');
          }
        }
        await check('draft', true); await range('qty', 0); await select('s7Event', 'submit'); await select('s7Decision', 'reject'); await select('s7Owner', 'Order'); await action('s7review');
        await select('s7Event', 'save'); assert.ok(await page.locator('[data-iasd-s7-prediction]').isVisible(), 'S07 event invalidates old feedback');
        await select('s7Event', 'submit'); await action('s7review');
        await range('qty', 1); assert.ok(await page.locator('[data-iasd-s7-prediction]').isVisible(), 'S07 quantity invalidates old feedback');
        await range('qty', 0); await action('s7review');
        await check('draft', false); assert.ok(await page.locator('[data-iasd-s7-prediction]').isVisible(), 'S07 policy invalidates old feedback');
        await check('draft', true); await action('s7review');
        await page.reload({ waitUntil: 'networkidle' }); await feedback('Kontrak dan owner tepat.');
        const example7 = page.locator('[data-iasd-supplement="7"] summary'); await example7.press('Enter');
        for (const text of ['O-AR7', '4 × 3 = 12', 'TC-D', 'Actual belum diuji']) assert.ok((await page.locator('[data-iasd-supplement="7"]').innerText()).includes(text)); await example7.press('Escape'); await example7.press('Enter');
        await tab('reflect'); assert.ok((await page.locator('[data-iasd-transfer="7"]').innerText()).includes('peminjaman alat'));
        for (const text of ['P:', 'Q:', 'R:', 'TC-R']) assert.ok((await page.locator('[data-iasd-transfer="7"]').innerText()).includes(text));
        await page.locator('[data-note="2"]').fill('Transfer peminjaman alat: draft kosong boleh disimpan, submit memerlukan baris; objek Permohonan menjaga invariant.');
        await page.reload({ waitUntil: 'networkidle' }); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer peminjaman alat'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="7"] summary').press('Enter');
        for (const text of ['Rubrik diagnostik', '35 menit', 'actual belum diuji']) assert.ok((await page.locator('[data-iasd-facilitation="7"]').innerText()).includes(text)); await tab('concept');
        for (const dark of [false, true]) {
          if ((await page.locator('html').evaluate(el => el.classList.contains('dark'))) !== dark) await page.locator('[data-act="theme"]').click();
          await page.locator('[data-iasd-supplement="7"]').evaluate(el => { el.open = true; });
          for (const field of ['s7Event', 's7Decision', 's7Owner']) {
            const control = page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== 'none' && el.getBoundingClientRect().height >= 44), `S07 focus/tap ${field}`);
          }
          const draftControl = page.locator('[data-setting="draft"]'); await draftControl.focus(); await draftControl.press('Space'); await draftControl.press('Space');
          assert.ok(await draftControl.evaluate(el => el.closest('label').getBoundingClientRect().height >= 44), 'S07 draft touch label');
          const qtyControl = page.locator('[data-setting="qty"]'); await qtyControl.focus(); await qtyControl.press('ArrowLeft'); await qtyControl.press('ArrowRight');
          await checkOverflow(`S07 ${dark ? 'dark' : 'light'}`);
          assert.deepEqual(await page.evaluate(() => {
            const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
            const lum = c => rgb(c).slice(0,3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v+.055)/1.055)**2.4; }).reduce((s,v,i) => s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="7"] *, [data-iasd-object-contract] *, [data-iasd-s7-ledger] *, [data-iasd-s7-feedback] *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType===3 && n.textContent.trim())).flatMap(el => {
              const style=getComputedStyle(el); let ancestor=el, bg='rgb(255,255,255)';
              while(ancestor) { const color=getComputedStyle(ancestor).backgroundColor; if(rgb(color)[3]!==0){bg=color;break;} ancestor=ancestor.parentElement; }
              const a=lum(style.color),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05),size=parseFloat(style.fontSize),large=size>=24 || (size>=18.66 && Number(style.fontWeight)>=700);
              return ratio < (large?3:4.5) ? [{text:el.textContent.slice(0,40),ratio}] : [];
            });
          }), [], 'S07 scanned text AA');
        }
        await check('draft', true); await range('qty', 0); await select('s7Event', 'submit'); await select('s7Decision', 'reject'); await action('s7review');
        break;
      case 8:
        await range('booked', 2); await feedback('melebihi kapasitas');
        await page.locator('[data-iasd-slot-contract] summary').press('Enter');
        await page.locator('[data-iasd-s8-race] summary').press('Enter');
        for (const capacity of [1, 2]) for (const booked of [0, 1, 2, 3]) for (const event of ['reserve', 'cancelActive', 'cancelClosed']) {
          await range('slotCapacity', capacity); await range('booked', booked); await select('s8Event', event);
          assert.equal(await page.locator('[data-iasd-s8-race]').evaluate(el => el.open), true, 'S08 comparison stays open after input');
          const valid = booked <= capacity, free = Math.max(0, capacity - booked), allowed = valid && free > 0;
          const rows8 = await page.locator('[data-iasd-s8-race] tbody tr').evaluateAll(rows => rows.map(row => [...row.cells].map(cell => cell.textContent)));
          assert.deepEqual(rows8, [
            ['Kapasitas / aktif awal', `${capacity} / ${booked}`, `${capacity} / ${booked}`],
            ['Angka dibaca B', valid ? String(booked) : 'Audit data awal', valid ? String(booked) : 'Audit data awal'],
            ['Angka dibaca C', valid ? String(booked) : 'Audit data awal', valid ? String(booked + Number(allowed)) : 'Audit data awal'],
            ['Hasil B / C', !valid ? 'Tidak diproyeksikan' : allowed ? 'Terima / Terima' : 'Tolak / Tolak', !valid ? 'Tidak diproyeksikan' : !allowed ? 'Tolak / Tolak' : free >= 2 ? 'Terima / Terima' : 'Terima / Tolak'],
            ['Aktif akhir gabungan', valid ? String(booked + 2 * Number(allowed)) : 'Tidak diproyeksikan', valid ? String(booked + Math.min(2, free)) : 'Tidak diproyeksikan'],
            ['Invariant akhir aktif <= kapasitas', !valid ? 'Audit, bukan perbaikan otomatis' : booked + 2 * Number(allowed) > capacity ? 'Melanggar kapasitas' : 'Terpenuhi pada contoh ini', valid ? 'Terpenuhi pada contoh ini' : 'Audit, bukan perbaikan otomatis']
          ], 'S08 two-request ledger from disclosed counts, independent of selected single operation');
          assert.match(await page.locator('[data-iasd-s8-race]').innerText(), /ID berbeda bukan retry/);
          assert.match(await page.locator('[data-iasd-s8-race]').innerText(), /actual belum diuji/);
          const expected = booked > capacity ? 'audit' : event === 'reserve' ? (booked < capacity ? 'allow' : 'reject') : event === 'cancelActive' && booked > 0 ? 'allow' : 'reject';
          for (const decision of ['allow', 'reject', 'audit']) {
            await select('s8Decision', decision); await page.locator('[data-simact="s8review"]').press('Enter');
            await feedback(decision === expected ? 'Jejak dan keputusan cocok.' : 'Revisi keputusan dari invariant.');
            await feedback('Slot menjaga kapasitas');
          }
        }
        assert.equal((await checkCancellationEvidence(page)).answers, 18);
        await range('slotCapacity', 2); await range('booked', 1); await select('s8Event', 'reserve'); await select('s8Decision', 'allow'); await action('s8review');
        await range('booked', 2); assert.ok(await page.locator('[data-iasd-s8-prediction]').isVisible()); await range('booked', 1); await action('s8review');
        await range('slotCapacity', 1); assert.ok(await page.locator('[data-iasd-s8-prediction]').isVisible()); await range('slotCapacity', 2); await action('s8review');
        await select('s8Event', 'cancelClosed'); assert.ok(await page.locator('[data-iasd-s8-prediction]').isVisible()); await select('s8Event', 'reserve'); await action('s8review');
        await page.reload({ waitUntil: 'networkidle' }); await feedback('Jejak dan keputusan cocok.');
        const example8 = page.locator('[data-iasd-supplement="8"] summary'); await example8.press('Enter');
        assert.ok((await page.locator('[data-iasd-supplement="8"]').innerText()).includes('FR-SLOT')); await example8.press('Escape'); await example8.press('Enter');
        assert.match(await page.locator('[data-iasd-supplement="8"]').textContent(), /AC-DUA-PEMOHON/);
        await tab('reflect'); assert.ok((await page.locator('[data-iasd-transfer="8"]').innerText()).includes('ruang konsultasi'));
        assert.match(await page.locator('[data-iasd-transfer="8"]').innerText(), /R-Z/);
        await page.locator('[data-note="2"]').fill('Transfer ruang konsultasi: hitung reservasi aktif, batalkan identitas aktif sekali, telusuri FR-SLOT ke guard dan Slot.');
        await page.reload({ waitUntil: 'networkidle' }); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer ruang konsultasi'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="8"] summary').press('Enter');
        assert.ok((await page.locator('[data-iasd-facilitation="8"]').innerText()).includes('Rubrik diagnostik'));
        assert.match(await page.locator('[data-iasd-facilitation="8"]').innerText(), /empat aktif/); await tab('concept');
        await page.locator('[data-iasd-s8-race] summary').press('Enter');
        assert.equal(await page.locator('[data-iasd-s8-race]').evaluate(el => el.open), true);
        for (const dark of [false, true]) {
          if ((await page.locator('html').evaluate(el => el.classList.contains('dark'))) !== dark) await page.locator('[data-act="theme"]').click();
          await page.locator('[data-iasd-supplement="8"]').evaluate(el => { el.open = true; });
          for (const field of ['s8Event', 's8Decision', 'slotCapacity', 'booked']) {
            const control = page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== 'none' && el.getBoundingClientRect().height >= 44), `S08 focus/tap ${field}`);
          }
          await checkOverflow(`S08 ${dark ? 'dark' : 'light'}`);
          assert.deepEqual(await page.evaluate(() => {
            const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
            const lum = c => rgb(c).slice(0,3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v+.055)/1.055)**2.4; }).reduce((s,v,i) => s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="8"] *, [data-iasd-slot-contract] *, [data-iasd-s8-feedback] *, [data-iasd-s8-race] *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType===3 && n.textContent.trim())).flatMap(el => {
              const style=getComputedStyle(el); let ancestor=el, bg='rgb(255,255,255)';
              while(ancestor) { const color=getComputedStyle(ancestor).backgroundColor; if(rgb(color)[3]!==0){bg=color;break;} ancestor=ancestor.parentElement; }
              const a=lum(style.color),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05),size=parseFloat(style.fontSize),large=size>=24 || (size>=18.66 && Number(style.fontWeight)>=700);
              return ratio < (large?3:4.5) ? [{text:el.textContent.slice(0,40),ratio}] : [];
            });
          }), [], 'S08 scanned text AA');
        }
        break;
      case 9:
        await check('missing'); await feedback('Tidak seimbang');
        await page.locator('[data-iasd-data-contract] summary').press('Enter');
        for (const missing of [false, true]) for (const bypass of [false, true]) for (const payload of ['complete', 'idOnly']) {
          await check('missing', missing); await check('bypass', bypass); await select('s9Payload', payload);
          for (const boundary of ['yes', 'no']) for (const routing of ['yes', 'no']) {
            await select('s9Boundary', boundary); await select('s9Routing', routing); await page.locator('[data-simact="s9review"]').press('Enter');
            const correct = boundary === (!missing && payload === 'complete' ? 'yes' : 'no') && routing === (bypass ? 'no' : 'yes');
            await feedback(correct ? 'Dua audit tepat.' : 'Pisahkan dua audit.');
            await feedback(missing ? 'Konfirmasi tidak keluar' : payload === 'idOnly' ? 'status_hasil hilang' : 'Kontrak eksternal terwakili');
            await feedback(bypass ? 'Pelanggan langsung ke D1' : 'Akses D1 melalui proses');
          }
        }
        await check('missing', false); await check('bypass', false); await select('s9Payload', 'idOnly'); await select('s9Boundary', 'no'); await select('s9Routing', 'yes'); await action('s9review');
        await select('s9Payload', 'complete'); assert.ok(await page.locator('[data-iasd-s9-prediction]').isVisible());
        await select('s9Payload', 'idOnly'); await action('s9review');
        await check('missing', true); assert.ok(await page.locator('[data-iasd-s9-prediction]').isVisible()); await check('missing', false); await action('s9review');
        await check('bypass', true); assert.ok(await page.locator('[data-iasd-s9-prediction]').isVisible()); await check('bypass', false); await action('s9review');
        await page.locator('[data-iasd-record-contract] summary').press('Enter');
        await page.locator('[data-iasd-s9-record] summary').press('Enter');
        for (const stock of ['1','2','3']) for (const sample of ['match','wrongId','wrongStatus']) {
          await select('s9Stock', stock); await select('s9Sample', sample);
          assert.ok(await page.locator('[data-iasd-record-contract]').evaluate(el => el.open));
          assert.ok(await page.locator('[data-iasd-s9-record]').evaluate(el => el.open));
          const expected = Number(stock) >= 2 ? 'diterima' : 'ditolak_stok';
          const output = sample === 'wrongStatus' ? (expected === 'diterima' ? 'ditolak_stok' : 'diterima') : expected;
          const rows = await page.locator('[data-iasd-s9-record] tbody tr').allTextContents();
          assert.equal(rows.length, 4); assert.ok(rows[1].includes(stock+' unit')); assert.ok(rows[2].includes('Hasil yang diharapkan: '+expected));
          assert.ok(rows[3].includes((sample === 'wrongId' ? 'R-10' : 'R-09')+'; '+output));
          for (const decision of ['trace','hold']) {
            await select('s9RecordDecision', decision); await page.locator('[data-simact="s9recordreview"]').press('Enter');
            const message = await page.locator('[data-iasd-s9-record-feedback]').innerText();
            assert.ok(message.includes(decision === (sample === 'match' ? 'trace' : 'hold') ? 'Jejak rekaman tepat.' : 'Tinjau bukti rekaman.'));
            assert.ok(message.includes(sample === 'wrongId' ? 'request_id R-10 bukan R-09' : sample === 'wrongStatus' ? 'status berlawanan' : 'ID R-09 dipertahankan'));
          }
        }
        await select('s9Stock','1'); assert.ok(await page.locator('[data-iasd-s9-record-prediction]').isVisible());
        await action('s9recordreview'); await select('s9Sample','match'); assert.ok(await page.locator('[data-iasd-s9-record-prediction]').isVisible());
        await select('s9RecordDecision','trace'); await action('s9recordreview');
        const recordBefore = await page.locator('[data-iasd-s9-record] tbody').innerText();
        await check('missing',true); assert.equal(await page.locator('[data-iasd-s9-record] tbody').innerText(),recordBefore);
        await check('missing',false); await action('s9review');
        await page.reload({ waitUntil: 'networkidle' }); await feedback('Dua audit tepat.');
        await feedback('Jejak rekaman tepat.'); assert.equal(await page.locator('[data-setting="s9Stock"]').inputValue(),'1');
        await page.locator('[data-iasd-record-contract] summary').press('Enter');
        await page.locator('[data-iasd-s9-record] summary').press('Enter');
        await page.locator('[data-iasd-supplement="9"] summary').press('Enter');
        assert.ok((await page.locator('[data-iasd-supplement="9"]').innerText()).includes('status_hasil'));
        await page.keyboard.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="9"]').getAttribute('open'), null);
        await page.locator('[data-iasd-supplement="9"] summary').press('Enter');
        await tab('reflect'); assert.ok((await page.locator('[data-iasd-transfer="9"]').innerText()).includes('peminjaman alat'));
        await page.locator('[data-note="2"]').fill('Transfer peminjaman alat: kontrak, dua audit, perubahan retur dan batas bukti.');
        await page.reload({ waitUntil: 'networkidle' }); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer peminjaman alat'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="9"] summary').press('Enter'); assert.ok((await page.locator('[data-iasd-facilitation="9"]').innerText()).includes('Rubrik diagnostik'));
        await tab('concept'); await page.locator('[data-iasd-supplement="9"] summary').press('Enter');
        for (const dark of [false, true]) {
          if ((await page.locator('html').evaluate(el => el.classList.contains('dark'))) !== dark) await page.locator('[data-act="theme"]').click();
          await page.locator('[data-iasd-data-contract]').evaluate(el => { el.open = true; });
          await page.locator('[data-iasd-record-contract]').evaluate(el => { el.open = true; });
          await page.locator('[data-iasd-s9-record]').evaluate(el => { el.open = true; });
          for (const field of ['s9Payload', 's9Boundary', 's9Routing', 's9Stock', 's9Sample', 's9RecordDecision', 'missing', 'bypass']) {
            const control = page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== 'none' && (el.type === 'checkbox' ? el.closest('label') : el).getBoundingClientRect().height >= 44), `S09 focus/tap target: ${field}`);
          }
          await checkOverflow(`S09 expanded ${dark ? 'dark' : 'light'}`);
          assert.deepEqual(await page.evaluate(() => {
            const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
            const lum = c => rgb(c).slice(0,3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v+.055)/1.055)**2.4; }).reduce((s,v,i) => s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="9"] *, [data-iasd-data-contract] *, [data-iasd-record-contract] *, [data-iasd-s9-record] *, [data-iasd-s9-record-feedback] *, [data-iasd-s9-feedback] *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType===3 && n.textContent.trim())).flatMap(el => {
              const style=getComputedStyle(el); let ancestor=el, bg='rgb(255,255,255)';
              while(ancestor) { const color=getComputedStyle(ancestor).backgroundColor; if(rgb(color)[3]!==0){bg=color;break;} ancestor=ancestor.parentElement; }
              const a=lum(style.color),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05),size=parseFloat(style.fontSize),large=size>=24 || (size>=18.66 && Number(style.fontWeight)>=700);
              return ratio < (large?3:4.5) ? [{text:el.textContent.slice(0,40),ratio}] : [];
            });
          }), [], 'S09 scanned text must meet AA in both themes');
        }
        break;
      case 10:
        await check('snapshot', false); await feedback('Nilai lama ikut harga baru');
        await page.locator('[data-iasd-price-contract] summary').press('Enter');
        await page.locator('[data-iasd-s10-probe] summary').press('Enter');
        for (const price of [50, 100, 150, 300]) for (const snapshot of [false, true]) for (const discount of ['locked', 'live']) for (const parent of ['exists', 'missing']) {
          await range('price', price); await check('snapshot', snapshot); await select('s10Discount', discount); await select('s10Parent', parent);
          const totalNow = 2 * ((snapshot ? 100 : price) - (discount === 'locked' ? 10 : 20));
          const probePrice = price === 300 ? 290 : price + 10;
          const totalProbe = 2 * ((snapshot ? 100 : probePrice) - (discount === 'locked' ? 10 : 20));
          assert.ok(await page.locator('[data-iasd-s10-probe]').evaluate(el => el.open), 'Probe must stay open after input changes');
          assert.deepEqual(await page.locator('[data-iasd-s10-probe] tbody tr td:last-child').allTextContents(), ['180', String(totalNow), String(totalProbe), totalNow === 180 ? 'Ya' : 'Tidak', totalProbe === totalNow ? 'Ya' : 'Tidak', snapshot && discount === 'locked' ? 'Ya' : 'Tidak']);
          for (const history of ['yes', 'no']) for (const row of ['allow', 'reject']) {
            await select('s10History', history); await select('s10Row', row); await page.locator('[data-simact="s10review"]').press('Enter');
            const correct = history === (snapshot && discount === 'locked' ? 'yes' : 'no') && row === (parent === 'exists' ? 'allow' : 'reject');
            await feedback(correct ? 'Dua alasan tepat.' : 'Pisahkan histori dan integritas.');
            const total = 2 * ((snapshot ? 100 : price) - (discount === 'locked' ? 10 : 20));
            assert.ok((await page.locator('[data-iasd-s10-ledger]').innerText()).includes(String(total)), 'Discount arithmetic must match the snapshot');
            await feedback(parent === 'missing' ? 'Order O-10 tidak ditemukan' : 'Order O-10 dan Product P-10 ada');
            await feedback(snapshot && discount === 'live' ? 'Stabil bukan berarti benar' : !snapshot ? 'Cocok sekali bukan jaminan histori' : 'Keduanya dikunci');
          }
        }
        await check('snapshot', true); await select('s10Discount', 'locked'); await select('s10Parent', 'missing'); await select('s10History', 'yes'); await select('s10Row', 'reject'); await action('s10review');
        for (const [field, value, restore] of [['s10Discount','live','locked'],['s10Parent','exists','missing']]) {
          await select(field,value); assert.ok(await page.locator('[data-iasd-s10-prediction]').isVisible()); await select(field,restore); await action('s10review');
        }
        await check('snapshot', false); assert.ok(await page.locator('[data-iasd-s10-prediction]').isVisible()); await check('snapshot', true); await action('s10review');
        await range('price', 150); assert.ok(await page.locator('[data-iasd-s10-prediction]').isVisible()); await action('s10review');
        await page.reload({ waitUntil: 'networkidle' }); await feedback('Dua alasan tepat.');
        await page.locator('[data-iasd-supplement="10"] summary').press('Enter');
        assert.ok((await page.locator('[data-iasd-supplement="10"]').innerText()).includes('OI-10'));
        assert.match(await page.locator('[data-iasd-supplement="10"]').innerText(), /Uji pembeda E/);
        await page.keyboard.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="10"]').getAttribute('open'), null);
        await tab('reflect'); assert.ok((await page.locator('[data-iasd-transfer="10"]').innerText()).includes('pemesanan buku'));
        assert.match(await page.locator('[data-iasd-transfer="10"]').innerText(), /transfer P/);
        await page.locator('[data-note="2"]').fill('Transfer pemesanan buku: harga dan diskon dikunci, FK diperiksa terpisah, draft bukan submitted.');
        await page.reload({ waitUntil: 'networkidle' }); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer pemesanan buku'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="10"] summary').press('Enter'); assert.ok((await page.locator('[data-iasd-facilitation="10"]').innerText()).includes('Rubrik diagnostik'));
        assert.match(await page.locator('[data-iasd-facilitation="10"]').innerText(), /35 menit/);
        await tab('concept'); await page.locator('[data-iasd-supplement="10"] summary').press('Enter');
        await page.locator('[data-iasd-s10-probe] summary').press('Enter');
        assert.ok(await page.locator('[data-iasd-s10-probe]').evaluate(el => el.open));
        for (const dark of [false,true]) {
          if ((await page.locator('html').evaluate(el => el.classList.contains('dark'))) !== dark) await page.locator('[data-act="theme"]').click();
          for (const field of ['price','snapshot','s10Discount','s10Parent','s10History','s10Row']) {
            const control = page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== 'none' && (el.type==='checkbox'?el.closest('label'):el).getBoundingClientRect().height >= 44), `S10 focus/tap: ${field}`);
          }
          await checkOverflow('S10 expanded both themes');
          assert.deepEqual(await page.evaluate(() => {
            const rgb=c=>(c.match(/[\d.]+/g)||[]).map(Number),lum=c=>rgb(c).slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="10"] *, [data-iasd-price-contract] *, [data-iasd-s10-feedback] *, [data-iasd-s10-ledger] *, [data-iasd-s10-probe] *')].filter(el=>el.checkVisibility()&&el.tagName!=='OPTION'&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())).flatMap(el=>{
              const st=getComputedStyle(el);let a=el,bg='rgb(255,255,255)';while(a){const c=getComputedStyle(a).backgroundColor;if(rgb(c)[3]!==0){bg=c;break;}a=a.parentElement;}
              const x=lum(st.color),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(st.fontSize)>=24||(parseFloat(st.fontSize)>=18.66&&Number(st.fontWeight)>=700);
              return ratio<(large?3:4.5)?[{text:el.textContent.slice(0,40),ratio}]:[];
            });
          }), [], 'S10 scanned text AA');
        }
        break;
      case 11:
        await action('event', 'submit'); await action('event', 'timeout'); await action('event', 'pay'); await feedback('ditolak dari Cancelled');
        await page.locator('[data-iasd-lifecycle-contract] summary').press('Enter');
        await page.locator('[data-iasd-s11-audit] summary').press('Enter');
        const s11Rows={
          normal:[['Draft','submit [item valid]','AwaitingPayment','Belum mencatat pembayaran'],['AwaitingPayment','payment_verified [P-AR11 cocok]','Paid','Catat efek pembayaran satu kali']],
          late:[['Draft','submit [item valid]','AwaitingPayment','Belum mencatat pembayaran'],['AwaitingPayment','timeout [masih menunggu]','Cancelled','Catat pembatalan Order'],['Cancelled','payment_verified [P-AR11 cocok]','Cancelled','Tolak transisi; buka rekonsiliasi, bukan refund selesai']],
          duplicate:[['Draft','submit [item valid]','AwaitingPayment','Belum mencatat pembayaran'],['AwaitingPayment','payment_verified [P-AR11 cocok]','Paid','Catat efek pembayaran satu kali'],['Paid','payment_verified [P-AR11 sama]','Paid','Catat duplikat; nol efek pembayaran tambahan']],
          unverified:[['Draft','submit [item valid]','AwaitingPayment','Belum mencatat pembayaran'],['AwaitingPayment','notifikasi [belum terverifikasi]','AwaitingPayment','Tahan keputusan; verifikasi bukti']],
          paidTimeout:[['Draft','submit [item valid]','AwaitingPayment','Belum mencatat pembayaran'],['AwaitingPayment','payment_verified [P-AR11 cocok]','Paid','Catat efek pembayaran satu kali'],['Paid','timeout [bukan lagi menunggu]','Paid','Tolak timeout; nol efek pembayaran tambahan']]
        };
        for (const trace of ['normal','late','duplicate','unverified','paidTimeout']) for (const state of ['Draft','AwaitingPayment','Paid','Cancelled']) for (const follow of ['record','reconcile','verify']) {
          await select('s11Trace',trace); await select('s11State',state); await select('s11Follow',follow);
          assert.ok(await page.locator('[data-iasd-s11-audit]').evaluate(el=>el.open),'S11 audit must stay open after each input');
          assert.deepEqual(await page.locator('[data-iasd-s11-audit] tbody tr').evaluateAll(rows=>rows.map(row=>[...row.querySelectorAll('td')].map(cell=>cell.textContent))),s11Rows[trace],'S11 complete transition/effect rows');
          await page.locator('[data-simact="s11review"]').press('Enter');
          const correct=state===({normal:'Paid',late:'Cancelled',duplicate:'Paid',unverified:'AwaitingPayment',paidTimeout:'Paid'}[trace])&&follow===({normal:'record',late:'reconcile',duplicate:'record',unverified:'verify',paidTimeout:'record'}[trace]);
          await feedback(correct?'Lifecycle dan tindak lanjut tepat.':'Pisahkan state dan dampak pembayaran.');
          if(trace==='paidTimeout') await feedback('aturan timeout hanya berlaku saat AwaitingPayment');
          assert.equal(await page.locator('#sim-viz .big-number').innerText(),'Cancelled','Snapshot must not mutate basic lifecycle');
        }
        await select('s11Trace','late'); await select('s11State','Cancelled'); await select('s11Follow','reconcile'); await action('s11review');
        for (const [field,value,restore] of [['s11Trace','normal','late'],['s11State','Paid','Cancelled'],['s11Follow','record','reconcile']]) {
          await select(field,value); assert.ok(await page.locator('[data-iasd-s11-prediction]').isVisible()); await select(field,restore); await action('s11review');
        }
        await page.reload({waitUntil:'networkidle'}); await feedback('Lifecycle dan tindak lanjut tepat.');
        await page.locator('[data-iasd-supplement="11"] summary').press('Enter');
        for(const text of ['O-AR11','Jejak E','Contoh lawan F','AC-URUTAN','Actual backend belum diuji']) assert.ok((await page.locator('[data-iasd-supplement="11"]').innerText()).includes(text),`S11 example lacks ${text}`);
        await page.keyboard.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="11"]').getAttribute('open'),null);
        await tab('reflect'); for(const text of ['tiket lokakarya','P-TIK','P/Q/R','AC-URUTAN']) assert.ok((await page.locator('[data-iasd-transfer="11"]').innerText()).includes(text),`S11 transfer lacks ${text}`);
        await page.locator('[data-note="2"]').fill('Transfer tiket lokakarya: Cancelled tetap, bukti uang direkonsiliasi, duplikat tidak mengulang efek.');
        await page.reload({waitUntil:'networkidle'}); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer tiket lokakarya'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="11"] summary').press('Enter'); assert.ok((await page.locator('[data-iasd-facilitation="11"]').innerText()).includes('Rubrik diagnostik'));
        assert.ok((await page.locator('[data-iasd-facilitation="11"]').innerText()).includes('Total 35 menit'));
        await tab('concept'); await page.locator('[data-iasd-supplement="11"] summary').press('Enter');
        await page.locator('[data-iasd-s11-audit] summary').press('Enter');
        for (const dark of [false,true]) {
          if ((await page.locator('html').evaluate(el=>el.classList.contains('dark')))!==dark) await page.locator('[data-act="theme"]').click();
          for (const field of ['s11Trace','s11State','s11Follow']) {
            const control=page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el=>document.activeElement===el&&getComputedStyle(el).outlineStyle!=='none'&&el.getBoundingClientRect().height>=44),`S11 focus/tap: ${field}`);
          }
          await checkOverflow('S11 expanded both themes');
          assert.deepEqual(await page.evaluate(()=>{
            const rgb=c=>(c.match(/[\d.]+/g)||[]).map(Number),lum=c=>rgb(c).slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="11"] *, [data-iasd-lifecycle-contract] *, [data-iasd-s11-feedback] *, [data-iasd-s11-audit] *')].filter(el=>el.checkVisibility()&&el.tagName!=='OPTION'&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())).flatMap(el=>{
              const st=getComputedStyle(el);let a=el,bg='rgb(255,255,255)';while(a){const c=getComputedStyle(a).backgroundColor;if(rgb(c)[3]!==0){bg=c;break;}a=a.parentElement;}
              const x=lum(st.color),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(st.fontSize)>=24||(parseFloat(st.fontSize)>=18.66&&Number(st.fontWeight)>=700);
              return ratio<(large?3:4.5)?[{text:el.textContent.slice(0,40),ratio}]:[];
            });
          }),[],'S11 scanned text AA');
        }
        await page.locator('[data-iasd-s11-audit] summary').press('Enter');
        assert.equal(await page.locator('[data-iasd-s11-audit]').evaluate(el=>el.open),false,'S11 audit closes by keyboard');
        break;
      case 12:
        await select('owner','UI'); await feedback('tidak boleh');
        await page.locator('[data-iasd-reserve-contract] summary').press('Enter');
        await page.locator('[data-iasd-s12-audit] summary').press('Enter');
        for (const trace of ['reserved','stock','lost','denied','mismatch']) for (const known of ['reserved','rejected','unknown']) for (const next of ['continue','revise','query','access','new']) {
          await select('s12Trace',trace); await select('s12Known',known); await select('s12Next',next); await page.locator('[data-simact="s12review"]').press('Enter');
          const correct=known===({reserved:'reserved',stock:'rejected',lost:'unknown',denied:'rejected',mismatch:'unknown'}[trace])&&next===({reserved:'continue',stock:'revise',lost:'query',denied:'access',mismatch:'query'}[trace]);
          await feedback(correct?'Bukti dan pemulihan tepat.':'Pisahkan hasil diketahui dan tindakan.');
          assert.equal(await page.locator('[data-setting="owner"]').inputValue(),'UI','Reserve snapshot must not change payment owner');
          assert.equal(await page.locator('[data-iasd-s12-audit]').evaluate(el=>el.open),true,'S12 evidence stays open across every input');
          const received={reserved:'reserved; R12; O-AR12/K-R12/P12; qty=2',stock:'insufficient_stock; O-AR12/K-R12; tanpa reservasi baru',lost:'Tidak ada hasil akhir yang diterima',denied:'unauthorized; tanpa mutasi permintaan ini',mismatch:'reserved; R12; O-AR12/K-R12/P12; qty=1'};
          const verdict={reserved:'Dua unit terkonfirmasi; belum Paid',stock:'Penolakan stok terkonfirmasi',lost:'Belum diketahui; mungkin sudah dicatat Inventori',denied:'Penolakan akses; kecukupan stok belum diketahui',mismatch:'Konflik payload; dua unit belum terkonfirmasi'};
          assert.deepEqual(await page.locator('[data-iasd-s12-audit] tbody tr td:last-child').allTextContents(),['O-AR12/K-R12/P12; qty=2',received[trace],verdict[trace],'Inventori: stok/hasil; Order: referensi; UI bukan otoritas. Expected kelas, bukan log backend.']);
          if(trace==='mismatch') for(const text of ['ID sama belum berarti payload cocok','Tahan kelanjutan','jangan menimpa qty=2','rekonsiliasi konflik']) await feedback(text);
        }
        await select('s12Trace','lost'); await select('s12Known','unknown'); await select('s12Next','query'); await action('s12review');
        for (const [field,value,restore] of [['s12Trace','stock','lost'],['s12Known','rejected','unknown'],['s12Next','new','query']]) {
          await select(field,value); assert.ok(await page.locator('[data-iasd-s12-prediction]').isVisible()); await select(field,restore); await action('s12review');
        }
        await page.reload({waitUntil:'networkidle'}); await feedback('Bukti dan pemulihan tepat.');
        await page.locator('[data-iasd-supplement="12"] summary').press('Enter');
        const example12=await page.locator('[data-iasd-supplement="12"]').innerText();
        for(const text of ['queryReservation','Jejak E','AC-PAYLOAD','qty=1','Actual backend belum diuji','tidak memulai pembayaran baru']) assert.ok(example12.includes(text),`S12 example lacks ${text}`);
        await page.keyboard.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="12"]').getAttribute('open'),null);
        await tab('reflect'); assert.ok((await page.locator('[data-iasd-transfer="12"]').innerText()).includes('peminjaman kamera'));
        for(const text of ['Kartu P','qty=3','qty=2','AC-Q','mengganti permintaan tiga menjadi dua']) assert.ok((await page.locator('[data-iasd-transfer="12"]').innerText()).includes(text),`S12 transfer lacks ${text}`);
        await page.locator('[data-note="2"]').fill('Transfer kamera S12: hasil unknown, telusuri K-CAM ke modul aset; unauthorized perlu review akses.');
        await page.reload({waitUntil:'networkidle'}); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer kamera S12'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="12"] summary').press('Enter'); assert.ok((await page.locator('[data-iasd-facilitation="12"]').innerText()).includes('Rubrik diagnostik'));
        assert.ok((await page.locator('[data-iasd-facilitation="12"]').innerText()).includes('35 menit'));
        await tab('concept'); await page.locator('[data-iasd-supplement="12"] summary').press('Enter');
        await page.locator('[data-iasd-s12-audit] summary').press('Enter');
        for (const dark of [false,true]) {
          if ((await page.locator('html').evaluate(el=>el.classList.contains('dark')))!==dark) await page.locator('[data-act="theme"]').click();
          for (const field of ['owner','s12Trace','s12Known','s12Next']) {
            const control=page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el=>document.activeElement===el&&getComputedStyle(el).outlineStyle!=='none'&&el.getBoundingClientRect().height>=44),`S12 focus/tap: ${field}`);
          }
          await checkOverflow('S12 expanded both themes');
          assert.deepEqual(await page.evaluate(()=>{
            const rgb=c=>(c.match(/[\d.]+/g)||[]).map(Number),lum=c=>rgb(c).slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="12"] *, [data-iasd-reserve-contract] *, [data-iasd-s12-feedback] *, [data-iasd-s12-proof] *')].filter(el=>el.checkVisibility()&&el.tagName!=='OPTION'&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())).flatMap(el=>{
              const st=getComputedStyle(el);let a=el,bg='rgb(255,255,255)';while(a){const c=getComputedStyle(a).backgroundColor;if(rgb(c)[3]!==0){bg=c;break;}a=a.parentElement;}
              const x=lum(st.color),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(st.fontSize)>=24||(parseFloat(st.fontSize)>=18.66&&Number(st.fontWeight)>=700);
              return ratio<(large?3:4.5)?[{text:el.textContent.slice(0,40),ratio}]:[];
            });
          }),[],'S12 scanned text AA');
        }
        await page.locator('[data-iasd-s12-audit] summary').press('Enter');
        assert.equal(await page.locator('[data-iasd-s12-audit]').evaluate(el=>el.open),false,'S12 trace closes by keyboard');
        break;
      case 13:
        await action('screen','Pesanan');
        await page.getByRole('button',{name:'Lanjut checkout',exact:true}).click(); await action('checkout'); await feedback('Tugas navigasi selesai');
        await check('available', false); await action('screen', 'Pesanan');
        await page.getByRole('button',{name:'Lanjut checkout',exact:true}).press('Enter'); await action('checkout'); await feedback('Stok Berubah');
        await page.getByRole('button',{name:'Tinjau pesanan',exact:true}).press('Enter');
        assert.equal(await page.locator('#sim-viz .screen h3').innerText(),'Pesanan');
        await page.getByRole('button',{name:'Lanjut checkout',exact:true}).click(); await action('checkout');
        await page.locator('[data-iasd-task-evidence] summary').press('Enter');
        await page.locator('[data-iasd-s13-audit] summary').press('Enter');
        for (const trace of ['assisted','independent','repeat','misunderstood']) for (const finding of ['assisted','independent','universal','incomplete']) for (const next of ['revise','retain','isolate']) {
          await select('s13Trace',trace); await select('s13Finding',finding); await select('s13Next',next); await page.locator('[data-simact="s13review"]').press('Enter');
          const correct=finding===({assisted:'assisted',independent:'independent',repeat:'independent',misunderstood:'incomplete'}[trace])&&next===({assisted:'revise',independent:'retain',repeat:'isolate',misunderstood:'revise'}[trace]);
          await feedback(correct?'Kesimpulan dan uji lanjut tepat.':'Pisahkan observasi, tafsir dan klaim.');
          assert.equal(await page.locator('#sim-viz .screen h3').innerText(),'Stok Berubah','Evidence exercise must not mutate prototype screen');
          assert.ok((await page.locator('[data-iasd-s13-feedback]').innerText()).includes('bukan bukti backend'));
          assert.ok(await page.locator('[data-iasd-s13-audit]').evaluate(el=>el.open),'S13 audit stays open across input changes');
          assert.deepEqual(await page.locator('[data-iasd-s13-audit] tbody tr td:last-child').allTextContents(),['Teramati pada kartu ini',trace==='assisted'?'Tidak; fasilitator menunjuk tombol':'Ya pada percobaan ini',trace==='assisted'?'Belum dicatat':trace==='misunderstood'?'Tidak; mengatakan dua sudah berhasil':'Ya, teramati',String({assisted:40,independent:25,repeat:25,misunderstood:15}[trace])]);
          if(trace==='misunderstood') await feedback('Lima belas detik bukan keberhasilan');
        }
        await select('s13Trace','independent'); await select('s13Finding','independent'); await select('s13Next','retain'); await action('s13review');
        for (const [field,value,restore] of [['s13Trace','assisted','independent'],['s13Finding','universal','independent'],['s13Next','revise','retain']]) {
          await select(field,value); assert.ok(await page.locator('[data-iasd-s13-prediction]').isVisible()); await select(field,restore); await action('s13review');
        }
        await page.reload({waitUntil:'networkidle'}); await feedback('Kesimpulan dan uji lanjut tepat.');
        await page.locator('[data-iasd-supplement="13"] summary').press('Enter');
        for(const text of ['FR01','Jejak D','AC-PAHAM','lebih cepat 10 detik','actual uji manusia belum dilakukan']) assert.ok((await page.locator('[data-iasd-supplement="13"]').innerText()).includes(text));
        await page.keyboard.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="13"]').getAttribute('open'),null);
        await tab('reflect'); for(const text of ['peminjaman proyektor','P kembali','Q 22','R 9','belum cukup']) assert.ok((await page.locator('[data-iasd-transfer="13"]').innerText()).includes(text));
        await page.locator('[data-note="2"]').fill('Transfer proyektor S13: catat bantuan, jangan klaim sebab revisi dari peserta yang mengulang.');
        await page.reload({waitUntil:'networkidle'}); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer proyektor S13'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="13"] summary').press('Enter'); for(const text of ['Rubrik diagnostik','35 menit','AC-PAHAM','R belum cukup']) assert.ok((await page.locator('[data-iasd-facilitation="13"]').innerText()).includes(text));
        await tab('concept'); await page.locator('[data-iasd-supplement="13"] summary').press('Enter');
        for (const dark of [false,true]) {
          if ((await page.locator('html').evaluate(el=>el.classList.contains('dark')))!==dark) await page.locator('[data-act="theme"]').click();
          for (const field of ['s13Trace','s13Finding','s13Next']) {
            const control=page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el=>document.activeElement===el&&getComputedStyle(el).outlineStyle!=='none'&&el.getBoundingClientRect().height>=44),`S13 focus/tap: ${field}`);
          }
          await checkOverflow('S13 expanded both themes');
          assert.deepEqual(await page.evaluate(()=>{
            const rgb=c=>(c.match(/[\d.]+/g)||[]).map(Number),lum=c=>rgb(c).slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="13"] *, [data-iasd-task-evidence] *, [data-iasd-s13-feedback] *, [data-iasd-s13-proof] *, [data-iasd-s13-audit] *')].filter(el=>el.checkVisibility()&&el.tagName!=='OPTION'&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())).flatMap(el=>{
              const st=getComputedStyle(el);let a=el,bg='rgb(255,255,255)';while(a){const c=getComputedStyle(a).backgroundColor;if(rgb(c)[3]!==0){bg=c;break;}a=a.parentElement;}
              const x=lum(st.color),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(st.fontSize)>=24||(parseFloat(st.fontSize)>=18.66&&Number(st.fontWeight)>=700);
              return ratio<(large?3:4.5)?[{text:el.textContent.slice(0,40),ratio}]:[];
            });
          }),[],'S13 scanned text AA');
        }
        break;
      case 14:
        await select('change','warna'); await check('impact3'); await check('impact5'); await action('impact'); await feedback('Acuan kasus: UI, Test');
        await page.locator('[data-iasd-version-audit] summary').press('Enter');
        await page.locator('[data-iasd-s14-boundary] summary').press('Enter');
        for(const trace of ['stale','boundary','pending','coherent','gap']) for(const verdict of ['revise','confirm','ready']) for(const next of ['version','boundary','approval','review']) {
          await select('s14Trace',trace); await select('s14Verdict',verdict); await select('s14Next',next); await page.locator('[data-simact="s14review"]').press('Enter');
          const correct=verdict===({stale:'revise',boundary:'revise',pending:'confirm',coherent:'ready',gap:'revise'}[trace])&&next===({stale:'version',boundary:'boundary',pending:'approval',coherent:'review',gap:'boundary'}[trace]);
          await feedback(correct?'Audit dan tindak lanjut tepat.':'Buka isi artefak, bukan hanya sel.');
          assert.ok((await page.locator('[data-iasd-s14-feedback]').innerText()).includes('bukan bukti eksekusi'));
          assert.equal(await page.locator('[data-setting="change"]').inputValue(),'warna');
          assert.equal(await page.locator('[data-iasd-s14-boundary]').evaluate(el=>el.open),true,'S14 comparison stays open');
          const rows=await page.locator('[data-iasd-s14-boundary] tbody tr').evaluateAll(els=>els.map(el=>[...el.children].map(cell=>cell.textContent)));
          const atTen=trace==='boundary'||trace==='gap'?'Aktif':'Kedaluwarsa';
          assert.deepEqual(rows.map(row=>row.slice(0,4)),[['9','Aktif','Aktif','Cocok'],['10','Kedaluwarsa',atTen,atTen==='Aktif'?'Berbeda':'Cocok'],['11','Kedaluwarsa','Kedaluwarsa','Cocok']]);
          assert.equal(rows[1][4],trace==='stale'?'v1: aktif; acuan lama':trace==='gap'?'Belum dicakup TC':'Dicakup TC kandidat');
          if(trace==='gap') assert.ok((await page.locator('[data-iasd-s14-feedback]').innerText()).includes('Jangan menyalin hasil model'));
        }
        await page.locator('[data-iasd-s14-boundary] summary').press('Enter');
        assert.equal(await page.locator('[data-iasd-s14-boundary]').evaluate(el=>el.open),false);
        await page.locator('[data-iasd-s14-boundary] summary').press('Enter');
        await select('s14Trace','coherent'); await select('s14Verdict','ready'); await select('s14Next','review'); await action('s14review');
        for(const [field,value,restore] of [['s14Trace','stale','coherent'],['s14Verdict','revise','ready'],['s14Next','version','review']]) {
          await select(field,value); assert.ok(await page.locator('[data-iasd-s14-prediction]').isVisible()); await select(field,restore); await action('s14review');
        }
        await page.reload({waitUntil:'networkidle'}); await feedback('Audit dan tindak lanjut tepat.');
        await page.locator('[data-iasd-supplement="14"] summary').press('Enter');
        assert.ok((await page.locator('[data-iasd-supplement="14"]').innerText()).includes('TC-RES-v2'));
        assert.ok((await page.locator('[data-iasd-supplement="14"]').innerText()).includes('Jejak E, cakupan terlewat'));
        await page.keyboard.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="14"]').getAttribute('open'),null);
        await tab('reflect'); assert.ok((await page.locator('[data-iasd-transfer="14"]').innerText()).includes('batas lima unit'));
        await page.locator('[data-note="2"]').fill('Transfer S14: batas lima unit, uji 4/5/6; versi sama belum membuktikan guard benar.');
        await page.reload({waitUntil:'networkidle'}); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer S14'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="14"] summary').press('Enter'); assert.ok((await page.locator('[data-iasd-facilitation="14"]').innerText()).includes('Rubrik diagnostik'));
        await tab('concept'); await page.locator('[data-iasd-supplement="14"] summary').press('Enter');
        for(const dark of [false,true]) {
          if((await page.locator('html').evaluate(el=>el.classList.contains('dark')))!==dark) await page.locator('[data-act="theme"]').click();
          for(const field of ['s14Trace','s14Verdict','s14Next']) {
            const control=page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el=>document.activeElement===el&&getComputedStyle(el).outlineStyle!=='none'&&el.getBoundingClientRect().height>=44),`S14 focus/tap: ${field}`);
          }
          await page.locator('[data-iasd-s14-boundary]').evaluate(el=>{el.open=true;});
          await checkOverflow('S14 expanded both themes');
          assert.deepEqual(await page.evaluate(()=>{
            const rgb=c=>(c.match(/[\d.]+/g)||[]).map(Number),lum=c=>rgb(c).slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="14"] *, [data-iasd-version-audit] *, [data-iasd-s14-feedback] *, [data-iasd-s14-proof] *, [data-iasd-s14-boundary] *')].filter(el=>el.checkVisibility()&&el.tagName!=='OPTION'&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())).flatMap(el=>{
              const st=getComputedStyle(el);let a=el,bg='rgb(255,255,255)';while(a){const c=getComputedStyle(a).backgroundColor;if(rgb(c)[3]!==0){bg=c;break;}a=a.parentElement;}
              const x=lum(st.color),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(st.fontSize)>=24||(parseFloat(st.fontSize)>=18.66&&Number(st.fontWeight)>=700);
              return ratio<(large?3:4.5)?[{text:el.textContent.slice(0,40),ratio}]:[];
            });
          }),[],'S14 scanned text AA');
        }
        break;
      case 15:
        await select('change','warna'); await check('impact3'); await check('impact5'); await action('impact'); await feedback('Acuan kasus: UI, Test');
        await page.locator('[data-iasd-review-defense] summary').press('Enter');
        await page.locator('[data-iasd-s15-ledger] summary').press('Enter');
        for(const trace of ['partial','conflict','contrast','concurrent']) for(const scope of ['domain','decision','visual']) for(const next of ['model','clarify','ui']) {
          await select('s15Trace',trace); await select('s15Scope',scope); await select('s15Next',next); await page.locator('[data-simact="s15review"]').press('Enter');
          const correct=scope===({partial:'domain',conflict:'decision',contrast:'visual',concurrent:'domain'}[trace])&&next===({partial:'model',conflict:'clarify',contrast:'ui',concurrent:'model'}[trace]);
          await feedback(correct?'Lingkup dan respons tepat.':'Pisahkan kritik, keputusan dan revisi.');
          assert.ok((await page.locator('[data-iasd-s15-feedback]').innerText()).includes('bukan bukti eksekusi'));
          assert.equal(await page.locator('[data-setting="change"]').inputValue(),'warna');
          assert.equal(await page.locator('[data-iasd-s15-ledger]').getAttribute('open'),'','S15 ledger stays open after every input');
          const ledger=await page.locator('[data-iasd-s15-ledger] tbody tr').evaluateAll(rows=>rows.map(row=>[...row.cells].slice(1,3).map(cell=>cell.textContent)));
          assert.deepEqual(ledger,trace==='concurrent'?[['4','5'],['2','3']]:trace==='partial'?[['2','3']]:[['Belum ditetapkan','Belum ditetapkan']],'S15 local versus shared cumulative ledger');
          if(trace==='concurrent') for(const text of ['1+2+2=5','ID berbeda bukan retry','AC-RET-BERSAMA','actual backend belum diuji']) await feedback(text);
        }
        await select('s15Trace','partial'); await select('s15Scope','domain'); await select('s15Next','model'); await action('s15review'); await feedback('q=0/3 ditolak');
        for(const [field,value,restore] of [['s15Trace','conflict','partial'],['s15Scope','visual','domain'],['s15Next','ui','model']]) {
          await select(field,value); assert.ok(await page.locator('[data-iasd-s15-prediction]').isVisible()); await select(field,restore); await action('s15review');
        }
        await page.reload({waitUntil:'networkidle'}); await feedback('Lingkup dan respons tepat.');
        await page.locator('[data-iasd-supplement="15"] summary').press('Enter');
        assert.ok((await page.locator('[data-iasd-supplement="15"]').innerText()).includes('ReturnLine'));
        for(const text of ['Kartu D','AC-RET-BERSAMA','1+2+2=5','Actual backend belum diuji']) assert.ok((await page.locator('[data-iasd-supplement="15"]').innerText()).includes(text),`S15 example lacks ${text}`);
        await page.keyboard.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="15"]').getAttribute('open'),null);
        await tab('reflect'); assert.ok((await page.locator('[data-iasd-transfer="15"]').innerText()).includes('peminjaman alat'));
        assert.ok((await page.locator('[data-iasd-transfer="15"]').innerText()).includes('hanya q=1 per permohonan'));
        await page.locator('[data-note="2"]').fill('Transfer S15: pengelola memutuskan konflik; histori tetap, dua unit tersisa, permohonan bukan penerimaan.');
        await page.reload({waitUntil:'networkidle'}); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer S15'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="15"] summary').press('Enter'); assert.ok((await page.locator('[data-iasd-facilitation="15"]').innerText()).includes('Rubrik diagnostik'));
        assert.ok((await page.locator('[data-iasd-facilitation="15"]').innerText()).includes('kumulatif enam'));
        await tab('concept'); await page.locator('[data-iasd-supplement="15"] summary').press('Enter');
        await select('s15Trace','concurrent'); await select('s15Scope','domain'); await select('s15Next','model'); await action('s15review');
        await page.locator('[data-iasd-s15-ledger]').evaluate(el=>{el.open=true;});
        for(const dark of [false,true]) {
          if((await page.locator('html').evaluate(el=>el.classList.contains('dark')))!==dark) await page.locator('[data-act="theme"]').click();
          for(const field of ['s15Trace','s15Scope','s15Next']) {
            const control=page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el=>document.activeElement===el&&getComputedStyle(el).outlineStyle!=='none'&&el.getBoundingClientRect().height>=44),`S15 focus/tap: ${field}`);
          }
          await checkOverflow('S15 expanded both themes');
          assert.deepEqual(await page.evaluate(()=>{
            const rgb=c=>(c.match(/[\d.]+/g)||[]).map(Number),lum=c=>rgb(c).slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="15"] *, [data-iasd-review-defense] *, [data-iasd-s15-feedback] *, [data-iasd-s15-proof] *, [data-iasd-s15-ledger] *')].filter(el=>el.checkVisibility()&&el.tagName!=='OPTION'&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())).flatMap(el=>{
              const st=getComputedStyle(el);let a=el,bg='rgb(255,255,255)';while(a){const c=getComputedStyle(a).backgroundColor;if(rgb(c)[3]!==0){bg=c;break;}a=a.parentElement;}
              const x=lum(st.color),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(st.fontSize)>=24||(parseFloat(st.fontSize)>=18.66&&Number(st.fontWeight)>=700);
              return ratio<(large?3:4.5)?[{text:el.textContent.slice(0,40),ratio}]:[];
            });
          }),[],'S15 scanned text AA');
        }
        break;
      case 16:
        await check('cross', false); await feedback('Belum cukup'); await check('cross', true); await feedback('Jumlah cukup');
        await page.locator('[data-iasd-pickup-contract] summary').press('Enter');
        for(const trace of ['partial','duplicate','complete','allocation']) for(const status of ['partial','complete']) for(const next of ['wait','dedup','record','audit']) {
          await select('s16Trace',trace); await select('s16Status',status); await select('s16Next',next); await page.locator('[data-simact="s16review"]').press('Enter');
          const correct=status===(trace==='complete'?'complete':'partial')&&next===({partial:'wait',duplicate:'dedup',complete:'record',allocation:'audit'}[trace]);
          const candidate={partial:[2,0],duplicate:[4,0],complete:[2,1],allocation:[3,0]}[trace];
          assert.deepEqual(await page.locator('[data-iasd-s16-proof] tbody tr').evaluateAll(rows=>rows.map(r=>[...r.cells].map(c=>c.textContent))),[['A','2',String(candidate[0]),String(2-candidate[0])],['B','1',String(candidate[1]),String(1-candidate[1])]],'S16 candidate allocation arithmetic');
          assert.equal(await page.locator('[data-iasd-pickup-contract]').evaluate(el=>el.open),true,'S16 disclosure remains open');
          await feedback(correct?'Ledger dan respons tepat.':'Pisahkan alokasi, event dan penyerahan.');
          assert.ok((await page.locator('[data-iasd-s16-feedback]').innerText()).includes('bukan bukti eksekusi'));
          const rows=await page.locator('[data-iasd-s16-feedback] tbody tr').allTextContents();
          assert.ok(rows[0].includes('A22')&&rows[1].includes(trace==='complete'?'B11':'B10'),'S16 cumulative ledger');
          assert.equal(await page.locator('[data-setting="requested"]').inputValue(),'3');
        }
        await select('s16Trace','duplicate'); await select('s16Status','partial'); await select('s16Next','dedup'); await action('s16review');
        for(const [field,value,restore] of [['s16Trace','complete','duplicate'],['s16Status','complete','partial'],['s16Next','record','dedup']]) {
          await select(field,value); assert.ok(await page.locator('[data-iasd-s16-prediction]').isVisible()); await select(field,restore); await action('s16review');
        }
        await page.reload({waitUntil:'networkidle'}); await feedback('Ledger dan respons tepat.');
        await page.locator('[data-iasd-supplement="16"] summary').press('Enter');
        assert.ok((await page.locator('[data-iasd-supplement="16"]').innerText()).includes('FR-WH-v1'));
        for(const term of ['AC-ALOKASI','Kartu D','3 > 2','actual backend belum diuji']) assert.ok((await page.locator('[data-iasd-supplement="16"]').innerText()).includes(term),`S16 worked example ${term}`);
        await page.keyboard.press('Escape'); assert.equal(await page.locator('[data-iasd-supplement="16"]').getAttribute('open'),null);
        await tab('reflect'); assert.ok((await page.locator('[data-iasd-transfer="16"]').innerText()).includes('peminjaman kamera'));
        for(const term of ['P/Q','4/0','3/1','AC-ALOKASI']) assert.ok((await page.locator('[data-iasd-transfer="16"]').innerText()).includes(term),`S16 transfer ${term}`);
        await page.locator('[data-note="2"]').fill('Transfer S16: kamera 3/0, duplikat tetap 3/0, event baru 3/1; satu lokasi menolak empat.');
        await page.reload({waitUntil:'networkidle'}); await tab('reflect'); assert.ok((await page.locator('[data-note="2"]').inputValue()).includes('Transfer S16'));
        await tab('teach'); await page.locator('[data-iasd-facilitation="16"] summary').press('Enter'); assert.ok((await page.locator('[data-iasd-facilitation="16"]').innerText()).includes('Rubrik diagnostik'));
        for(const term of ['35 menit','-1/1','AC-ALOKASI']) assert.ok((await page.locator('[data-iasd-facilitation="16"]').innerText()).includes(term),`S16 instructor ${term}`);
        await tab('concept'); await page.locator('[data-iasd-supplement="16"] summary').press('Enter');
        for(const dark of [false,true]) {
          if((await page.locator('html').evaluate(el=>el.classList.contains('dark')))!==dark) await page.locator('[data-act="theme"]').click();
          await page.locator('[data-iasd-pickup-contract]').evaluate(el=>{el.open=true;});
          for(const field of ['s16Trace','s16Status','s16Next']) {
            const control=page.locator(`[data-setting="${field}"]`); await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
            assert.ok(await control.evaluate(el=>document.activeElement===el&&getComputedStyle(el).outlineStyle!=='none'&&el.getBoundingClientRect().height>=44),`S16 focus/tap: ${field}`);
          }
          await checkOverflow('S16 expanded both themes');
          assert.deepEqual(await page.evaluate(()=>{
            const rgb=c=>(c.match(/[\d.]+/g)||[]).map(Number),lum=c=>rgb(c).slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
            return [...document.querySelectorAll('[data-iasd-supplement="16"] *, [data-iasd-pickup-contract] *, [data-iasd-s16-feedback] *, [data-iasd-s16-proof] *')].filter(el=>el.checkVisibility()&&el.tagName!=='OPTION'&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())).flatMap(el=>{
              const st=getComputedStyle(el);let a=el,bg='rgb(255,255,255)';while(a){const c=getComputedStyle(a).backgroundColor;if(rgb(c)[3]!==0){bg=c;break;}a=a.parentElement;}
              const x=lum(st.color),y=lum(bg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05),large=parseFloat(st.fontSize)>=24||(parseFloat(st.fontSize)>=18.66&&Number(st.fontWeight)>=700);
              return ratio<(large?3:4.5)?[{text:el.textContent.slice(0,40),ratio}]:[];
            });
          }),[],'S16 scanned text AA');
        }
        break;
    }
  };
  const downloadText = async locator => {
    const pending = page.waitForEvent('download'); await locator.click();
    const download = await pending;
    const result = { name: download.suggestedFilename(), text: await fs.readFile(await download.path(), 'utf8') };
    // Chromium throttles rapid bursts of downloads; model deliberate user clicks.
    await page.waitForTimeout(200);
    return result;
  };
  const tool = async name => { await page.locator('.tools-menu summary').click(); return page.locator(`[data-act="${name}"]`); };
  try {
    await page.goto(`${baseUrl}/iasd`, { waitUntil: 'networkidle' });
    assert.ok(await page.locator('[data-iasd-overview]').isVisible());
    assert.equal(await page.locator('#iasd-session option').count(), 16);
    await checkOverflow('overview');
    await page.locator('[data-iasd-supplement-entry] a[href="/iasd/studio#16"]').click();
    await page.waitForFunction(() => document.querySelector('#main h1')?.textContent === 'UAS capaian menyeluruh');
    assert.ok(await page.locator('[data-iasd-pickup-contract]').isVisible());
    await page.goto(`${baseUrl}/iasd/studio#1`, { waitUntil: 'networkidle' });
    await page.locator('#sim-controls select').first().waitFor();
    assert.equal(await page.locator('#session-select option').count(), 16);
    for (const lesson of course.lessons) {
      await session(lesson.n);
      assert.equal(await page.locator('.concept-grid .concept').count(), 3);
      const conceptVisual = page.locator(`[data-course-visual="iasd"][data-lesson-id="${lesson.n}"]`);
      assert.ok(await conceptVisual.isVisible(), `Session ${lesson.n} conceptual visual missing`);
      assert.ok(await conceptVisual.getAttribute('aria-labelledby'));
      assert.ok(await conceptVisual.getAttribute('aria-describedby'));
      assert.ok(await conceptVisual.locator('figcaption').textContent());
      assert.ok(await page.locator(lesson.sim === 'prototype' ? '#sim-viz .screen' : '#sim-viz svg').isVisible(), `Session ${lesson.n} visual missing`);
      await simulator(lesson.n);
      await checkOverflow(`session ${lesson.n} visual`);
      await tab('lab'); assert.equal(await page.locator('[data-step]').count(), 8);
      await tab('reflect'); assert.equal(await page.locator('[data-note]').count(), 3);
      for (const [index, quiz] of lesson.quiz.entries()) await page.locator(`[data-question="${index}"][value="${quiz.answer}"]`).check();
      await page.locator('[data-act="grade"]').click();
      assert.ok((await page.locator('#grade-result').innerText()).includes('3 dari 3'));
      assert.equal(await page.locator('.question-feedback.correct').count(), 3);
      assert.equal(await page.locator('[data-iasd-transfer]').count(), 1, 'Session supplement vanished on grading');
      await tab('teach'); assert.ok((await page.locator('#pane-teach').innerText()).includes(lesson.hook));
      await tab('sources'); assert.equal(await page.locator('#pane-sources > ol.source-list > li').count(), lesson.refs.length);
      await checkOverflow(`session ${lesson.n} sources`);
      results.push({ session: lesson.n, visual: true, simulator: true, questions: 3, tabs: 5 });
    }
    assert.equal(results.length, 16);
    await session(1);
    await tab('reflect');
    await page.locator('[data-act="complete"]').click();
    assert.ok((await page.locator('#toast').innerText()).includes('Belum lengkap'));
    for (let i = 0; i < 3; i++) await page.locator(`[data-note="${i}"]`).fill(`Bukti individu ${i}: input, keputusan dan verifikasi telah dijelaskan dengan data kasus.`);
    await tab('lab'); for (let i = 0; i < 6; i++) await page.locator(`[data-step="${i}"]`).check();
    await tab('reflect'); await page.locator('[data-act="complete"]').click();
    assert.ok((await page.locator('#completion-status').innerText()).includes('Selesai'));
    await page.reload({ waitUntil: 'networkidle' }); await tab('reflect');
    assert.ok((await page.locator('[data-note="0"]').inputValue()).includes('Bukti individu 0'));
    const saved = await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key);
    assert.ok(saved.lessons[1].complete && saved.lessons[1].checked);
    const backup = await downloadText(await tool('export'));
    assert.equal(JSON.parse(backup.text).lessons[1].notes[0], saved.lessons[1].notes[0]);
    await page.setInputFiles('#import-file', { name: 'wrong-course.json', mimeType: 'application/json', buffer: Buffer.from('{"course":"OTHER","version":"bad","lessons":{}}') });
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('Tidak dipulihkan'));
    assert.ok((await page.locator('#toast').innerText()).includes('Tidak dipulihkan'));
    const legacy = JSON.parse(backup.text);
    for (const record of Object.values(legacy.lessons)) for (const field of Object.keys(record.sim)) if (/^s(?:16|15|14|13|12|11|10|[123456789])/.test(field)) delete record.sim[field];
    page.once('dialog', dialog => dialog.accept());
    await page.setInputFiles('#import-file', { name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(legacy)) });
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('Cadangan dipulihkan'));
    await session(4); assert.equal(await page.locator('[data-setting="s4Stock"]').inputValue(), '1');
    assert.ok(await page.locator('[data-iasd-s4-prediction]').isVisible(), 'Legacy backup must start S04 unreviewed without losing notes');
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[4].notes[2].includes('Transfer kamera'));
    await session(5); assert.ok(await page.locator('[data-iasd-s5-prediction]').isVisible(), 'Legacy S05 must be unreviewed');
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[5].notes[2].includes('Transfer sertifikat'));
    await session(6); assert.ok(await page.locator('[data-iasd-s6-prediction]').isVisible(), 'Legacy S06 must be unreviewed');
    await session(7); assert.ok(await page.locator('[data-iasd-s7-prediction]').isVisible(), 'Legacy S07 must be unreviewed');
    await session(8); assert.ok(await page.locator('[data-iasd-s8-prediction]').isVisible(), 'Legacy S08 must be unreviewed');
    await session(12); assert.ok(await page.locator('[data-iasd-s12-prediction]').isVisible(), 'Legacy S12 must be unreviewed');
    await session(13); assert.ok(await page.locator('[data-iasd-s13-prediction]').isVisible(), 'Legacy S13 must be unreviewed');
    await session(14); assert.ok(await page.locator('[data-iasd-s14-prediction]').isVisible(), 'Legacy S14 must be unreviewed');
    await session(15); assert.ok(await page.locator('[data-iasd-s15-prediction]').isVisible(), 'Legacy S15 must be unreviewed');
    await session(16); assert.ok(await page.locator('[data-iasd-s16-prediction]').isVisible(), 'Legacy S16 must be unreviewed');
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[16].notes[2].includes('Transfer S16'));
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[15].notes[2].includes('Transfer S15'));
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[14].notes[2].includes('Transfer S14'));
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[13].notes[2].includes('Transfer proyektor S13'));
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[12].notes[2].includes('Transfer kamera S12'));
    await session(11); assert.ok(await page.locator('[data-iasd-s11-prediction]').isVisible(), 'Legacy S11 must be unreviewed');
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[11].notes[2].includes('Transfer tiket lokakarya'));
    await session(10); assert.ok(await page.locator('[data-iasd-s10-prediction]').isVisible(), 'Legacy S10 must be unreviewed');
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[10].notes[2].includes('Transfer pemesanan buku'));
    await session(9); assert.ok(await page.locator('[data-iasd-s9-prediction]').isVisible(), 'Legacy S09 must be unreviewed');
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[9].notes[2].includes('Transfer peminjaman alat'));
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[8].notes[2].includes('Transfer ruang konsultasi'));
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[7].notes[2].includes('Transfer peminjaman alat'));
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[6].notes[2].includes('Transfer tiket'));
    await session(2); assert.equal(await page.locator('[data-setting="s2Stock"]').inputValue(), '1');
    const restoredLegacy = await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key);
    assert.deepEqual(restoredLegacy.lessons[1].notes, saved.lessons[1].notes);
    page.once('dialog', dialog => dialog.accept());
    await page.setInputFiles('#import-file', { name: 'restored.json', mimeType: 'application/json', buffer: Buffer.from(backup.text) });
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('Cadangan dipulihkan'));
    await session(6); await feedback('Keputusan sesuai bukti.');
    await session(7); await feedback('Kontrak dan owner tepat.');
    await session(8); await feedback('Jejak dan keputusan cocok.');
    await session(12); await feedback('Bukti dan pemulihan tepat.');
    await session(13); await feedback('Kesimpulan dan uji lanjut tepat.');
    await session(14); await feedback('Audit dan tindak lanjut tepat.');
    await session(15); await feedback('Lingkup dan respons tepat.');
    await session(16); await feedback('Ledger dan respons tepat.');
    await session(11); await feedback('Lifecycle dan tindak lanjut tepat.');
    await session(10); await feedback('Dua alasan tepat.');
    await session(9); await feedback('Dua audit tepat.');
    await session(5); await feedback('Prediksi dan alasan cocok.');
    await session(4); await feedback('Kedua prediksi tepat.');
    assert.ok((await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key)).lessons[4].notes[2].includes('Transfer kamera'));
    await session(1);
    await tab('lab'); await page.locator('.materials summary').click();
    assert.equal(await page.locator('[data-file]').count(), 13);
    if (profile.name === 'desktop') for (const [name, text] of Object.entries(course.files)) {
      console.log(`IASD download check: ${name}`);
      const asset = await downloadText(page.locator(`[data-file="${name}"]`)); assert.equal(asset.name, name); assert.equal(asset.text, text);
    }
    await tab('reflect'); const worksheet = await downloadText(page.locator('[data-act="worksheet"]'));
    assert.ok(worksheet.text.includes(saved.lessons[1].notes[0]));
    const csv = await downloadText(await tool('report')); assert.ok(csv.text.includes('LATIHAN_MANDIRI_BUKAN_NILAI_RESMI'));
    await tab('concept'); const svg = await downloadText(page.locator('[data-act="svg"]')); assert.ok(svg.text.includes('<svg'));
    await page.locator('[data-act="focus"]').click(); assert.ok(await page.locator('body').evaluate(el => el.classList.contains('fullfocus')));
    await page.locator('[data-act="focus"]').click();
    await page.locator('[data-act="theme"]').click();
    const theme = await page.locator('html').getAttribute('data-theme');
    await page.reload({ waitUntil: 'networkidle' }); assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
    await page.screenshot({ path: `output/playwright/iasd-${profile.name}.png`, fullPage: true });
    await page.goto(`${baseUrl}/iasd/studio?mode=teach#16`, { waitUntil: 'networkidle' });
    assert.ok(await page.locator('#pane-teach').isVisible());
    await page.locator('[data-iasd-facilitation="16"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-facilitation="16"]').innerText()).includes('Prediksi:'));
    await page.goto(`${baseUrl}/iasd/studio?mode=teach#15`, { waitUntil: 'networkidle' });
    assert.ok(await page.locator('#pane-teach').isVisible());
    await page.locator('[data-iasd-facilitation="15"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-facilitation="15"]').innerText()).includes('Prediksi:'));
    assert.ok(await page.locator('#pane-teach').isVisible());
    await page.locator('#tab-teach').press('ArrowLeft'); assert.ok(await page.locator('#pane-reflect').isVisible());
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    // Warm the normalized studio route before switching the browser offline.
    await page.goto(`${baseUrl}/iasd/studio#3`, { waitUntil: 'networkidle' });
    await context.setOffline(true);
    await page.reload({ waitUntil: 'networkidle' });
    assert.ok(await page.locator('#sim-viz svg').isVisible());
    await select('join', 'parallel'); for (let i = 0; i < 4; i++) await action('token'); await feedback('MACET');
    await select('s3Outcome', 'tunggu'); await action('s3review'); await feedback('Prediksi tepat.');
    await session(1); await select('access', 'sulit'); await select('s1Decision', 'klarifikasi'); await action('s1review'); await feedback('Tepat untuk asumsi latihan.');
    if (await page.locator('[data-iasd-stock-evidence]').getAttribute('open') === null) await page.locator('[data-iasd-stock-evidence] summary').press('Enter');
    await select('s1Evidence','one'); await select('s1StockDecision','reject'); await action('s1stockreview');
    assert.ok((await page.locator('[data-iasd-s1-stock-feedback]').innerText()).includes('Kesimpulan stok tepat.'));
    await session(2); if (await page.locator('[data-iasd-elicitation]').getAttribute('open') === null) await page.locator('[data-iasd-elicitation] summary').click();
    await select('s2Stock', '1'); await select('s2Approval', 'belum'); await select('s2Outcome', 'tolak'); await select('s2Status', 'usulan'); await action('s2review'); await feedback('Kedua prediksi tepat.');
    await session(4); await select('actor', 'Pelanggan'); await select('s4Stock', '3'); await select('s4Role', 'eksternal'); await select('s4Outcome', 'reservasi'); await action('s4review'); await feedback('Kedua prediksi tepat.');
    await page.locator('[data-iasd-supplement="4"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="4"]').innerText()).includes('UC01-A'));
    await page.screenshot({ path: `output/playwright/iasd-s04-${profile.name}.png`, fullPage: true });
    await session(5); await select('join', 'merge'); await check('address', true); await check('label', false);
    await select('s5Outcome', 'dini'); await action('s5review'); await feedback('Prediksi dan alasan cocok.');
    await page.locator('[data-iasd-supplement="5"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="5"]').innerText()).includes('bypass'));
    await page.screenshot({ path: `output/playwright/iasd-s05-${profile.name}.png`, fullPage: true });
    await session(6); if (await page.locator('[data-iasd-recovery]').getAttribute('open') === null) await page.locator('[data-iasd-recovery] summary').press('Enter');
    await select('s6Status', 'unknown'); await select('s6Identity', 'match'); await select('s6Decision', 'query'); await action('s6review'); await feedback('Keputusan sesuai bukti.');
    await select('s6Status', 'paid');
    for (const identity of ['payload', 'missing']) {
      await select('s6Identity', identity); await select('s6Decision', 'review'); await action('s6review'); await feedback('Keputusan sesuai bukti.');
      await feedback(identity === 'payload' ? 'Payload berbeda' : 'Jumlah belum dicatat');
    }
    await page.locator('[data-iasd-supplement="6"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="6"]').innerText()).includes('K-AR1'));
    await page.screenshot({ path: `output/playwright/iasd-s06-${profile.name}.png`, fullPage: true });
    await session(7); if (await page.locator('[data-iasd-object-contract]').getAttribute('open') === null) await page.locator('[data-iasd-object-contract] summary').press('Enter');
    await check('draft', true); await range('qty', 0); await select('s7Event', 'submit'); await select('s7Decision', 'reject'); await select('s7Owner', 'Order'); await action('s7review'); await feedback('Kontrak dan owner tepat.');
    await page.locator('[data-iasd-supplement="7"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="7"]').innerText()).includes('O-AR7'));
    await page.screenshot({ path: `output/playwright/iasd-s07-${profile.name}.png`, fullPage: true });
    await session(8); if (await page.locator('[data-iasd-slot-contract]').getAttribute('open') === null) await page.locator('[data-iasd-slot-contract] summary').press('Enter');
    await range('slotCapacity', 2); await range('booked', 1); await select('s8Event', 'cancelClosed'); await select('s8Decision', 'reject'); await action('s8review'); await feedback('Jejak dan keputusan cocok.');
    await page.locator('[data-iasd-supplement="8"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="8"]').innerText()).includes('FR-SLOT'));
    await page.screenshot({ path: `output/playwright/iasd-s08-${profile.name}.png`, fullPage: true });
    await session(10); await page.locator('[data-iasd-price-contract]').evaluate(el => { el.open = true; });
    await check('snapshot', true); await select('s10Discount', 'locked'); await select('s10Parent', 'missing'); await select('s10History', 'yes'); await select('s10Row', 'reject'); await action('s10review'); await feedback('Dua alasan tepat.');
    await page.locator('[data-iasd-supplement="10"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="10"]').innerText()).includes('OI-10'));
    await page.screenshot({ path: `output/playwright/iasd-s10-${profile.name}.png`, fullPage: true });
    await session(9); await page.locator('[data-iasd-data-contract]').evaluate(el => { el.open = true; });
    await check('missing', false); await check('bypass', true); await select('s9Payload', 'complete'); await select('s9Boundary', 'yes'); await select('s9Routing', 'no'); await action('s9review'); await feedback('Dua audit tepat.');
    await page.locator('[data-iasd-supplement="9"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="9"]').innerText()).includes('status_hasil'));
    await page.screenshot({ path: `output/playwright/iasd-s09-${profile.name}.png`, fullPage: true });
    await session(11); await page.locator('[data-iasd-lifecycle-contract]').evaluate(el=>{el.open=true;});
    await select('s11Trace','late'); await select('s11State','Cancelled'); await select('s11Follow','reconcile'); await action('s11review'); await feedback('Lifecycle dan tindak lanjut tepat.');
    await page.locator('[data-iasd-s11-audit] summary').press('Enter');
    await select('s11Trace','paidTimeout'); await select('s11State','Paid'); await select('s11Follow','record'); await action('s11review'); await feedback('aturan timeout hanya berlaku saat AwaitingPayment');
    assert.equal(await page.locator('[data-iasd-s11-audit] tbody tr:last-child td:nth-child(3)').innerText(),'Paid','Offline E retains Paid after timeout');
    await page.locator('[data-iasd-supplement="11"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="11"]').innerText()).includes('O-AR11'));
    await page.screenshot({path:`output/playwright/iasd-s11-${profile.name}.png`,fullPage:true});
    await session(12); await page.locator('[data-iasd-reserve-contract]').evaluate(el=>{el.open=true;});
    await select('s12Trace','lost'); await select('s12Known','unknown'); await select('s12Next','query'); await action('s12review'); await feedback('Bukti dan pemulihan tepat.');
    await page.locator('[data-iasd-supplement="12"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="12"]').innerText()).includes('K-R12'));
    await page.screenshot({path:`output/playwright/iasd-s12-${profile.name}.png`,fullPage:true});
    await session(13); await page.locator('[data-iasd-task-evidence]').evaluate(el=>{el.open=true;});
    await select('s13Trace','repeat'); await select('s13Finding','independent'); await select('s13Next','isolate'); await action('s13review'); await feedback('Kesimpulan dan uji lanjut tepat.');
    await page.locator('[data-iasd-supplement="13"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="13"]').innerText()).includes('usability.csv'));
    await page.screenshot({path:`output/playwright/iasd-s13-${profile.name}.png`,fullPage:true});
    await session(14); await page.locator('[data-iasd-version-audit]').evaluate(el=>{el.open=true;});
    await select('s14Trace','boundary'); await select('s14Verdict','revise'); await select('s14Next','boundary'); await action('s14review'); await feedback('Audit dan tindak lanjut tepat.');
    await page.locator('[data-iasd-supplement="14"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="14"]').innerText()).includes('TC-RES-v2'));
    await page.screenshot({path:`output/playwright/iasd-s14-${profile.name}.png`,fullPage:true});
    await session(15); await page.locator('[data-iasd-review-defense]').evaluate(el=>{el.open=true;});
    await select('s15Trace','conflict'); await select('s15Scope','decision'); await select('s15Next','clarify'); await action('s15review'); await feedback('Lingkup dan respons tepat.');
    await page.locator('[data-iasd-supplement="15"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="15"]').innerText()).includes('CR-RET'));
    await page.screenshot({path:`output/playwright/iasd-s15-${profile.name}.png`,fullPage:true});
    await session(16); await page.locator('[data-iasd-pickup-contract]').evaluate(el=>{el.open=true;});
    await select('s16Trace','allocation'); await select('s16Status','partial'); await select('s16Next','audit'); await action('s16review'); await feedback('Ledger dan respons tepat.'); await feedback('AC-ALOKASI');
    await page.locator('[data-iasd-supplement="16"] summary').press('Enter');
    assert.ok((await page.locator('[data-iasd-supplement="16"]').innerText()).includes('FR-WH-v1'));
        for(const term of ['AC-ALOKASI','Kartu D','3 > 2','actual backend belum diuji']) assert.ok((await page.locator('[data-iasd-supplement="16"]').innerText()).includes(term),`S16 worked example ${term}`);
    await page.screenshot({path:`output/playwright/iasd-s16-${profile.name}.png`,fullPage:true});
    assert.equal(errors.length, 0, `IASD browser errors: ${errors.join(' | ')}`);
    await fs.writeFile(`output/playwright/iasd-${profile.name}-results.json`, JSON.stringify(results, null, 2));
    return `${profile.name}: IASD 16 sessions, 48 quiz answers, simulators, lecturer tabs, persistence, backup, downloads and offline PASS`;
  } finally { await context.close(); }
}
