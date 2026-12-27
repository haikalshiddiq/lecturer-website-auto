import assert from 'node:assert/strict';
import { assertIasdKeyboardTarget } from './test-iasd-focus-helpers.mjs';

export async function checkQuantityEvidence(page) {
  const select = (key, value) => page.locator(`[data-setting="${key}"]`).selectOption(value);
  const controls = page.locator('[data-iasd-s7-quantity-controls]');
  const evidence = page.locator('[data-iasd-s7-quantity-evidence]');
  const result = page.locator('[data-iasd-s7-quantity-feedback]');
  const button = page.locator('[data-simact="s7quantityreview"]');
  if (!await controls.evaluate(el => el.open)) await controls.locator('summary').press('Enter');
  const values = () => evidence.locator('tbody tr td:nth-child(2)').allTextContents();
  let answers = 0;
  for (const dark of [false, true]) {
    if (await page.locator('html').evaluate(el => el.classList.contains('dark')) !== dark) await page.locator('[data-act="theme"]').click();
    for (const card of ['G', 'H', 'I']) {
      await select('s7QuantityCard', card);
      const rows = ['2', { G: '1 unit', H: '0 unit', I: 'Belum dicatat, bukan 0' }[card], card === 'G' ? '5 unit' : '6 unit', card === 'I' ? 'Belum dapat dihitung' : '6 unit', 'Lolos', { G: 'Terpenuhi', H: 'Dilanggar oleh OI-71', I: 'Belum dapat dipastikan' }[card]];
      assert.deepEqual(await values(), rows);
      assert.ok(await controls.evaluate(el => el.open));
      const expected = { G: 'allow', H: 'reject', I: 'unknown' }[card];
      for (const decision of ['allow', 'reject', 'unknown']) {
        await select('s7QuantityDecision', decision); await button.focus(); await button.press('Enter');
        const text = await result.innerText();
        assert.ok(text.includes(decision === expected ? 'Audit qty tepat.' : 'Revisi alasan qty.'));
        assert.ok(text.includes({ G: '1 + 5 = 6', H: '0 + 6 = 6', I: 'Total belum dapat dihitung' }[card]));
        assert.ok(text.includes('actual backend belum diuji'));
        assert.deepEqual(await values(), rows, 'Prediction cannot rewrite qty evidence'); answers++;
      }
      for (const draft of [false, true]) for (const event of ['save', 'submit']) {
        await page.locator('[data-setting="draft"]').setChecked(draft);
        await select('s7Event', event);
        assert.deepEqual(await values(), rows, 'Base policy/operation cannot rewrite independent card');
        assert.ok(await result.isVisible());
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await evidence.locator('.table-wrap').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    for (const target of [page.locator('[data-setting="s7QuantityCard"]'), page.locator('[data-setting="s7QuantityDecision"]'), button, controls.locator('summary')]) {
      const diagnostic = await assertIasdKeyboardTarget(page, target, 'S07 qty');
      assert.ok(diagnostic.rect.width >= 44);
    }
    await page.waitForFunction(() => {
      const signature = [...document.querySelectorAll('[data-iasd-s7-quantity-controls] *,[data-iasd-s7-quantity-evidence] *,[data-iasd-s7-quantity-feedback] *')].filter(el => el.checkVisibility()).map(el => { const s = getComputedStyle(el); return s.color + s.backgroundColor; }).join('|');
      const stable = window.quantityColors === signature; window.quantityColors = signature; return stable;
    }, null, { polling: 'raf' });
    assert.deepEqual(await page.evaluate(() => {
      const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = c => rgb(c).slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      return [...document.querySelectorAll('[data-iasd-s7-quantity-controls] *,[data-iasd-s7-quantity-evidence] *,[data-iasd-s7-quantity-feedback] *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())).flatMap(el => {
        const style = getComputedStyle(el); let ancestor = el, background = 'rgb(255,255,255)';
        while (ancestor) { const c = getComputedStyle(ancestor).backgroundColor; if (rgb(c)[3] !== 0) { background = c; break; } ancestor = ancestor.parentElement; }
        const a = lum(style.color), b = lum(background), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
        return ratio < (large ? 3 : 4.5) ? [{ text: el.textContent.slice(0, 40), ratio }] : [];
      });
    }), [], 'Scanned steady-state text contrast');
  }
  await select('s7QuantityCard', 'H'); assert.ok(await page.locator('[data-iasd-s7-quantity-prediction]').isVisible());
  await select('s7QuantityDecision', 'reject'); await button.click();
  await select('s7QuantityDecision', 'unknown'); assert.ok(await page.locator('[data-iasd-s7-quantity-prediction]').isVisible());
  await select('s7QuantityCard', 'I'); await button.click();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('[data-setting="s7QuantityCard"]').inputValue(), 'I');
  assert.ok((await result.innerText()).includes('Audit qty tepat.'));
  return { answers, cards: 3, fields: 6, themes: 2, reload: true };
}
