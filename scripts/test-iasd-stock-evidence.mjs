import assert from 'node:assert/strict';

export async function checkStockEvidence(page) {
  const select = (name, value) => page.locator(`[data-setting="${name}"]`).selectOption(value);
  const open = async selector => {
    if (await page.locator(selector).getAttribute('open') === null) await page.locator(`${selector} > summary`).press('Enter');
  };
  const values = () => page.locator('[data-iasd-s1-audit] tbody tr td:nth-child(2)').allTextContents();
  const originalDark = await page.locator('html').evaluate(el => el.classList.contains('dark'));
  let answers = 0;
  for (const dark of [false, true]) {
    if (await page.locator('html').evaluate(el => el.classList.contains('dark')) !== dark) await page.locator('[data-act="theme"]').click();
    await open('[data-iasd-stock-evidence]');
    await open('[data-iasd-s1-audit]');
    for (const [evidence, expected, count, difference] of [
      ['night', 'unknown', 'Belum tersedia', 'Belum dapat dihitung'],
      ['one', 'reject', '1 unit', '-1'],
      ['two', 'quantity', '2 unit', '0']
    ]) {
      await select('s1Evidence', evidence);
      assert.ok(await page.locator('[data-iasd-stock-evidence]').evaluate(el => el.open));
      assert.ok(await page.locator('[data-iasd-s1-audit]').evaluate(el => el.open));
      const expectedRows = ['Dua unit', 'Dua unit', count, difference, 'Petugas stok / pemilik (asumsi)'];
      assert.deepEqual(await values(), expectedRows);
      for (const decision of ['unknown', 'reject', 'quantity']) {
        await select('s1StockDecision', decision);
        assert.ok(await page.locator('[data-iasd-s1-stock-prediction]').isVisible());
        await page.locator('[data-simact="s1stockreview"]').press('Enter');
        const text = await page.locator('[data-iasd-s1-stock-feedback]').innerText();
        assert.ok(text.includes(decision === expected ? 'Kesimpulan stok tepat.' : 'Revisi kesimpulan dari bukti.'));
        assert.ok(text.includes('actual backend'));
        assert.ok(text.includes(evidence === 'night' ? 'bukan nol' : evidence === 'one' ? 'Satu - dua = -1' : 'Dua - dua = 0'));
        assert.deepEqual(await values(), expectedRows, 'Prediction must not change evidence');
        answers++;
      }
      for (const change of ['stabil', 'sering']) for (const access of ['sulit', 'ada']) {
        await select('change', change); await select('access', access);
        assert.deepEqual(await values(), expectedRows, 'Method conditions cannot create stock evidence');
      }
      assert.ok(await page.locator('[data-iasd-s1-stock-feedback]').isVisible(), 'Independent method changes retain stock review');
    }
    for (const name of ['change', 'access', 's1Decision', 's1Evidence', 's1StockDecision']) {
      const control = page.locator(`[data-setting="${name}"]`);
      await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
      const measured = await control.evaluate(el => ({ focused: document.activeElement === el, outline: getComputedStyle(el).outlineStyle, width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height }));
      assert.ok(measured.focused && measured.outline !== 'none' && measured.width >= 44 && measured.height >= 44, JSON.stringify({ name, measured }));
    }
    const button = page.locator('[data-simact="s1stockreview"]');
    assert.ok(await button.evaluate(el => el.getBoundingClientRect().height >= 44 && el.getBoundingClientRect().width >= 44));
    await page.waitForFunction(() => {
      const nodes = [...document.querySelectorAll('[data-iasd-stock-evidence] *,[data-iasd-s1-audit] *,[data-iasd-s1-stock-feedback] *')];
      const signature = nodes.filter(el => el.checkVisibility()).map(el => { const s = getComputedStyle(el); return s.color + s.backgroundColor; }).join('|');
      const stable = window.stockColorSignature === signature; window.stockColorSignature = signature; return stable;
    }, null, { polling: 'raf' });
    const appearance = await page.evaluate(() => {
      const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = c => rgb(c).slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
      const failures = [];
      for (const el of document.querySelectorAll('[data-iasd-stock-evidence] *,[data-iasd-s1-audit] *,[data-iasd-s1-stock-feedback] *')) {
        if (!el.checkVisibility() || el.tagName === 'OPTION' || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
        const style = getComputedStyle(el); let ancestor = el, bg = 'rgb(255,255,255)';
        while (ancestor) { const c = getComputedStyle(ancestor).backgroundColor; if (rgb(c)[3] !== 0) { bg = c; break; } ancestor = ancestor.parentElement; }
        const a = lum(style.color), b = lum(bg), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
        if (ratio < (large ? 3 : 4.5)) failures.push({ text: el.textContent.slice(0, 40), ratio });
      }
      const table = document.querySelector('[data-iasd-s1-audit] .table-wrap');
      return { failures, tableOverflow: table.scrollWidth - table.clientWidth, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    assert.deepEqual(appearance.failures, [], 'S01 scanned text AA');
    assert.ok(appearance.overflow <= 1 && appearance.tableOverflow <= 1, JSON.stringify(appearance));
  }
  await select('s1Evidence', 'night');
  assert.ok(await page.locator('[data-iasd-s1-stock-prediction]').isVisible(), 'Changed evidence invalidates feedback');
  await select('s1StockDecision', 'unknown'); await page.locator('[data-simact="s1stockreview"]').press('Enter');
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('[data-setting="s1Evidence"]').inputValue(), 'night');
  assert.ok((await page.locator('[data-iasd-s1-stock-feedback]').innerText()).includes('Kesimpulan stok tepat.'));
  if (await page.locator('html').evaluate(el => el.classList.contains('dark')) !== originalDark) await page.locator('[data-act="theme"]').click();
  return { answers, themes: 2, snapshots: 6, fields: 5, reload: true };
}
