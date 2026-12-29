import assert from 'node:assert/strict';
import { assertIasdKeyboardTarget } from './test-iasd-focus-helpers.mjs';

export async function checkCancellationEvidence(page) {
  const select = (key, value) => page.locator(`[data-setting="${key}"]`).selectOption(value);
  const controls = page.locator('[data-iasd-s8-cancel-controls]');
  const evidence = page.locator('[data-iasd-s8-cancel-evidence]');
  const result = page.locator('[data-iasd-s8-cancel-feedback]');
  const button = page.locator('[data-simact="s8cancelreview"]');
  for (const item of [controls, evidence]) if (!await item.evaluate(el => el.open)) await item.locator('summary').press('Enter');
  const values = () => evidence.locator('tbody tr td:nth-child(2)').allTextContents();
  let answers = 0, contrastChecks = 0;
  for (const dark of [false, true]) {
    if (await page.locator('html').evaluate(el => el.classList.contains('dark')) !== dark) await page.locator('[data-act="theme"]').click();
    for (const card of ['F', 'G', 'H']) {
      await select('s8CancelCard', card);
      const rows = ['K-A / T-08 / 2', 'R-A / R-A, R-B (2 aktif)', card === 'F' ? 'R-A' : card === 'G' ? 'R-X' : 'Belum dicatat', card === 'F' ? 'T-08; aktif sebelum pembatalan' : card === 'G' ? 'T-09; sudah batal sebelum permintaan' : 'Belum dapat dikorelasikan', 'R-B (1 aktif); histori R-A tetap', '1 - 2 = -1; sama pada F/G/H'];
      assert.deepEqual(await values(), rows);
      for (const item of [controls, evidence]) assert.ok(await item.evaluate(el => el.open));
      const expected = { F: 'valid', G: 'violation', H: 'unknown' }[card];
      for (const decision of ['valid', 'violation', 'unknown']) {
        await select('s8CancelDecision', decision); await button.focus(); await button.press('Enter');
        const text = await result.innerText();
        assert.ok(text.includes(decision === expected ? 'Audit identitas tepat.' : 'Revisi audit identitas.'));
        assert.ok(text.includes({ F: 'R-B tetap aktif', G: 'jangan relabel R-X menjadi R-A', H: 'jangan mengisi R-A secara tebakan' }[card]));
        for (const phrase of ['AC-BATAL-ID', 'actual backend', 'bukan rollback']) assert.ok(text.includes(phrase));
        assert.deepEqual(await values(), rows, 'Prediction cannot rewrite the evidence'); answers++;
      }
      for (const event of ['reserve', 'cancelActive', 'cancelClosed']) {
        await select('s8Event', event);
        for (const [capacity, booked] of [[1, 0], [2, 3]]) {
          for (const [key, value] of [['slotCapacity', capacity], ['booked', booked]]) await page.locator(`[data-setting="${key}"]`).evaluate((el, n) => { el.value = String(n); el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
          assert.deepEqual(await values(), rows, 'Base operation/counts cannot change independent audit');
          assert.ok(await result.isVisible());
        }
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await evidence.locator('.table-wrap').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    for (const key of ['s8CancelCard', 's8CancelDecision']) await assertIasdKeyboardTarget(page, page.locator(`[data-setting="${key}"]`), `S08 cancellation ${key}`);
    for (const item of [button, controls.locator('summary'), evidence.locator('summary')]) {
      await assertIasdKeyboardTarget(page, item, 'S08 cancellation action');
      assert.ok(await item.evaluate(el => el.getBoundingClientRect().width >= 44));
    }
    await page.waitForFunction(() => {
      const signature = [...document.querySelectorAll('[data-iasd-s8-cancel-controls] *,[data-iasd-s8-cancel-evidence] *,[data-iasd-s8-cancel-feedback] *')].filter(el => el.checkVisibility()).map(el => { const s = getComputedStyle(el); return s.color + s.backgroundColor; }).join('|');
      const stable = window.cancelColors === signature; window.cancelColors = signature; return stable;
    }, null, { polling: 'raf' });
    const contrast = await page.evaluate(() => {
      const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = c => rgb(c).slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      const elements = [...document.querySelectorAll('[data-iasd-s8-cancel-controls] *,[data-iasd-s8-cancel-evidence] *,[data-iasd-s8-cancel-feedback] *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
      const failures = elements.flatMap(el => {
        const style = getComputedStyle(el); let ancestor = el, background = 'rgb(255,255,255)';
        while (ancestor) { const c = getComputedStyle(ancestor).backgroundColor; if (rgb(c)[3] !== 0) { background = c; break; } ancestor = ancestor.parentElement; }
        const a = lum(style.color), b = lum(background), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
        return ratio < (large ? 3 : 4.5) ? [{ text: el.textContent.slice(0, 40), ratio }] : [];
      });
      return { checks: elements.length, failures };
    });
    assert.deepEqual(contrast.failures, [], 'Scanned steady-state text contrast'); contrastChecks += contrast.checks;
  }
  await select('s8CancelCard', 'F'); assert.ok(await page.locator('[data-iasd-s8-cancel-prediction]').isVisible());
  await select('s8CancelDecision', 'valid'); await button.click();
  await select('s8CancelDecision', 'unknown'); assert.ok(await page.locator('[data-iasd-s8-cancel-prediction]').isVisible());
  await select('s8CancelCard', 'H'); await button.click();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('[data-setting="s8CancelCard"]').inputValue(), 'H');
  assert.ok((await result.innerText()).includes('Audit identitas tepat.'));
  return { answers, cards: 3, fields: 6, themes: 2, contrastChecks, reload: true };
}
