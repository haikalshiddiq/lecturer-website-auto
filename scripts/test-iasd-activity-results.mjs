import assert from 'node:assert/strict';
import { assertIasdKeyboardTarget } from './test-iasd-focus-helpers.mjs';

export async function checkActivityResults(page) {
  const select = (key, value) => page.locator(`[data-setting="${key}"]`).selectOption(value);
  const controls = page.locator('[data-iasd-s5-result-controls]');
  const evidence = page.locator('[data-iasd-s5-result-evidence]');
  const result = page.locator('[data-iasd-s5-result-feedback]');
  const button = page.locator('[data-simact="s5resultreview"]');
  for (const item of [controls, evidence]) if (!await item.evaluate(el => el.open)) await item.locator('summary').press('Enter');
  const values = () => evidence.locator('tbody tr td:nth-child(2)').allTextContents();
  let answers = 0;
  for (const dark of [false, true]) {
    if (await page.locator('html').evaluate(el => el.classList.contains('dark')) !== dark) await page.locator('[data-act="theme"]').click();
    for (const card of ['C', 'E', 'F']) {
      await select('s5Result', card);
      const rows = ['1 / 1, keduanya tiba', 'Ya, bukan validasi isi', { C: 'Sah', E: 'Tidak valid', F: 'Belum dicatat' }[card], 'Sesuai', { C: 'Terpenuhi', E: 'Tidak terpenuhi', F: 'Belum dapat dipastikan' }[card], '0 / belum diuji'];
      assert.deepEqual(await values(), rows);
      assert.ok(await controls.evaluate(el => el.open)); assert.ok(await evidence.evaluate(el => el.open));
      const expected = { C: 'allow', E: 'hold', F: 'unknown' }[card];
      for (const decision of ['allow', 'hold', 'unknown']) {
        await select('s5ResultDecision', decision); await button.focus(); await button.press('Enter');
        const text = await result.innerText();
        assert.ok(text.includes(decision === expected ? 'Audit hasil tepat.' : 'Revisi kesimpulan hasil.'));
        assert.ok(text.includes({ C: 'Sah DAN Sesuai', E: 'Tidak valid DAN Sesuai', F: 'bukan Tidak valid dan bukan Sah' }[card]));
        assert.ok(text.includes('actual backend belum diuji'));
        assert.deepEqual(await values(), rows, 'Prediction cannot rewrite disclosed results'); answers++;
      }
      for (const join of ['join', 'merge']) for (const address of [false, true]) for (const label of [false, true]) {
        await select('join', join);
        await page.locator('[data-setting="address"]').setChecked(address);
        await page.locator('[data-setting="label"]').setChecked(label);
        assert.deepEqual(await values(), rows, 'Base token experiment cannot change the independent result card');
        assert.ok(await result.isVisible());
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await evidence.locator('.table-wrap').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    for (const key of ['s5Result', 's5ResultDecision']) {
      const diagnostic = await assertIasdKeyboardTarget(page, page.locator(`[data-setting="${key}"]`), `S05 result ${key}`);
      assert.ok(diagnostic.rect.width >= 44);
    }
    for (const item of [button, controls.locator('summary'), evidence.locator('summary')]) {
      const diagnostic = await assertIasdKeyboardTarget(page, item, 'S05 result action');
      assert.ok(diagnostic.rect.width >= 44);
    }
    await page.waitForFunction(() => {
      const signature = [...document.querySelectorAll('[data-iasd-s5-result-controls] *,[data-iasd-s5-result-evidence] *,[data-iasd-s5-result-feedback] *')].filter(el => el.checkVisibility()).map(el => { const s = getComputedStyle(el); return s.color + s.backgroundColor; }).join('|');
      const stable = window.activityResultColors === signature; window.activityResultColors = signature; return stable;
    }, null, { polling: 'raf' });
    const contrastFailures = await page.evaluate(() => {
      const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = c => rgb(c).slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      return [...document.querySelectorAll('[data-iasd-s5-result-controls] *,[data-iasd-s5-result-evidence] *,[data-iasd-s5-result-feedback] *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())).flatMap(el => {
        const style = getComputedStyle(el); let ancestor = el, background = 'rgb(255,255,255)';
        while (ancestor) { const c = getComputedStyle(ancestor).backgroundColor; if (rgb(c)[3] !== 0) { background = c; break; } ancestor = ancestor.parentElement; }
        const a = lum(style.color), b = lum(background), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
        return ratio < (large ? 3 : 4.5) ? [{ text: el.textContent.slice(0, 40), ratio }] : [];
      });
    });
    assert.deepEqual(contrastFailures, [], 'Scanned steady-state text contrast');
  }
  await select('s5Result', 'E'); assert.ok(await page.locator('[data-iasd-s5-result-prediction]').isVisible());
  await select('s5ResultDecision', 'hold'); await button.click();
  await select('s5ResultDecision', 'unknown'); assert.ok(await page.locator('[data-iasd-s5-result-prediction]').isVisible());
  await select('s5Result', 'F'); await button.click();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('[data-setting="s5Result"]').inputValue(), 'F');
  assert.ok((await result.innerText()).includes('Audit hasil tepat.'));
  return { answers, cards: 3, fields: 6, themes: 2, reload: true };
}
