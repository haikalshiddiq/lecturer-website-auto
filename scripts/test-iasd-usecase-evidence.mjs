import assert from 'node:assert/strict';
import { assertIasdKeyboardTarget } from './test-iasd-focus-helpers.mjs';

export async function checkUsecaseEvidence(page) {
  const select = (key, value) => page.locator(`[data-setting="${key}"]`).selectOption(value);
  const controls = page.locator('[data-iasd-s4-evidence-controls]');
  const evidence = page.locator('[data-iasd-s4-evidence]');
  const result = page.locator('[data-iasd-s4-evidence-feedback]');
  const button = page.locator('[data-simact="s4evidencereview"]');
  for (const item of [controls, evidence]) if (!await item.evaluate(el => el.open)) await item.locator('summary').press('Enter');
  const values = () => evidence.locator('tbody tr td:nth-child(2)').allTextContents();
  let answers = 0;
  for (const dark of [false, true]) {
    if (await page.locator('html').evaluate(el => el.classList.contains('dark')) !== dark) await page.locator('[data-act="theme"]').click();
    for (const card of ['B', 'C', 'D', 'E']) {
      await select('s4Evidence', card);
      const rows = ['U4 / 1 / 2 unit', 'Ditolak, satu tersedia', card === 'D' ? 'Belum dicatat' : card === 'E' ? 'U5' : 'U4', card === 'D' ? 'Belum dicatat' : card === 'C' ? '0 → 2 unit' : '0 → 0 unit', card === 'B' ? '0 - 0 = 0 unit' : card === 'C' ? '2 - 0 = 2 unit' : 'Belum dapat dihitung untuk U4'];
      assert.deepEqual(await values(), rows);
      assert.ok(await controls.evaluate(el => el.open)); assert.ok(await evidence.evaluate(el => el.open));
      const expected = card === 'B' ? 'valid' : card === 'C' ? 'violation' : 'unknown';
      for (const decision of ['valid', 'violation', 'unknown']) {
        await select('s4EvidenceDecision', decision); await button.focus(); await button.press('Enter');
        const text = await result.innerText();
        assert.ok(text.includes(decision === expected ? 'Audit bukti tepat.' : 'Revisi kesimpulan bukti.'));
        assert.ok(text.includes({ B: '0 - 0 = 0', C: '2 - 0 = 2', D: 'jangan mengisi nol', E: 'jangan mengganti label U5 menjadi U4' }[card]));
        for (const phrase of ['actual backend belum diuji', 'bukti pembayaran tetap diperlukan terpisah']) assert.ok(text.includes(phrase));
        assert.deepEqual(await values(), rows, 'Prediction cannot rewrite evidence'); answers++;
      }
      for (const actor of ['Pelanggan', 'Database internal']) for (const stock of ['1', '3']) {
        await select('actor', actor); await select('s4Stock', stock);
        assert.deepEqual(await values(), rows, 'Base strategy cannot rewrite independent audit');
        assert.ok(await result.isVisible());
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await evidence.locator('.table-wrap').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    for (const key of ['s4Evidence', 's4EvidenceDecision']) await assertIasdKeyboardTarget(page, page.locator(`[data-setting="${key}"]`), `S04 evidence ${key}`);
    for (const item of [button, controls.locator('summary'), evidence.locator('summary')]) await assertIasdKeyboardTarget(page, item, 'S04 evidence action');
    await page.waitForFunction(() => {
      const signature = [...document.querySelectorAll('[data-iasd-s4-evidence-controls] *,[data-iasd-s4-evidence] *,[data-iasd-s4-evidence-feedback] *')].filter(el => el.checkVisibility()).map(el => { const s = getComputedStyle(el); return s.color + s.backgroundColor; }).join('|');
      const stable = window.usecaseColors === signature; window.usecaseColors = signature; return stable;
    }, null, { polling: 'raf' });
    const contrastFailures = await page.evaluate(() => {
      const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = c => rgb(c).slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      return [...document.querySelectorAll('[data-iasd-s4-evidence-controls] *,[data-iasd-s4-evidence] *,[data-iasd-s4-evidence-feedback] *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())).flatMap(el => {
        const style = getComputedStyle(el); let ancestor = el, background = 'rgb(255,255,255)';
        while (ancestor) { const c = getComputedStyle(ancestor).backgroundColor; if (rgb(c)[3] !== 0) { background = c; break; } ancestor = ancestor.parentElement; }
        const a = lum(style.color), b = lum(background), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
        return ratio < (large ? 3 : 4.5) ? [{ text: el.textContent.slice(0, 40), ratio }] : [];
      });
    });
    assert.deepEqual(contrastFailures, [], 'Scanned steady-state text contrast');
  }
  await select('s4Evidence', 'C'); assert.ok(await page.locator('[data-iasd-s4-evidence-prediction]').isVisible());
  await select('s4EvidenceDecision', 'violation'); await button.click();
  await select('s4EvidenceDecision', 'unknown'); assert.ok(await page.locator('[data-iasd-s4-evidence-prediction]').isVisible());
  await select('s4Evidence', 'E'); await button.click();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('[data-setting="s4Evidence"]').inputValue(), 'E');
  assert.ok((await result.innerText()).includes('Audit bukti tepat.'));
  return { answers, cards: 4, fields: 5, themes: 2, reload: true };
}
