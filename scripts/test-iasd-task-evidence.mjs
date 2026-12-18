import assert from 'node:assert/strict';

export async function checkTaskEvidence(page) {
  const select = (key, value) => page.locator(`[data-setting="${key}"]`).selectOption(value);
  const disclosure = page.locator('[data-iasd-s3-task-controls]');
  const evidence = page.locator('[data-iasd-s3-task-evidence]');
  const result = page.locator('[data-iasd-s3-task-feedback]');
  const button = page.locator('[data-simact="s3taskreview"]');
  for (const container of [disclosure, evidence]) if (!await container.evaluate(el => el.open)) await container.locator('summary').press('Enter');
  const values = () => evidence.locator('tbody tr td:nth-child(2)').allTextContents();
  let answers = 0;
  for (const dark of [false, true]) {
    if (await page.locator('html').evaluate(el => el.classList.contains('dark')) !== dark) await page.locator('[data-act="theme"]').click();
    for (const card of ['A', 'B', 'C', 'D']) {
      await select('s3Card', card);
      assert.ok(await disclosure.evaluate(el => el.open));
      assert.ok(await evidence.evaluate(el => el.open));
      const stock = card === 'A' ? 3 : 1;
      const reserved = { A: 2, B: 0, C: 2, D: null }[card];
      const expected = card === 'D' ? 'unknown' : card === 'C' ? 'violation' : 'valid';
      const rows = [
        `${stock} / 2 unit`, stock === 3 ? 'Reservasi' : 'Beri tahu pelanggan',
        'End melalui exclusive merge',
        card === 'D' ? 'Belum dicatat' : card === 'B' ? 'Stok satu, permintaan ditolak' : 'Reservasi dua berhasil',
        reserved === null ? 'Belum dicatat' : `0 → ${reserved} unit`,
        reserved === null ? 'Belum dapat dihitung' : `${stock} - ${reserved} = ${stock - reserved} unit`
      ];
      assert.deepEqual(await values(), rows);
      for (const decision of ['valid', 'violation', 'unknown']) {
        await select('s3TaskDecision', decision); await button.focus(); await button.press('Enter');
        const text = await result.innerText();
        assert.ok(text.includes(decision === expected ? 'Audit kontrak tepat.' : 'Revisi kesimpulan kontrak.'));
        assert.ok(text.includes('actual backend belum diuji'));
        assert.ok(text.includes({ A: '3 - 2 = 1', B: '1 - 0 = 1', C: '1 - 2 = -1', D: 'Jangan mengisi nol' }[card]));
        assert.deepEqual(await values(), rows, 'Answer cannot rewrite disclosed evidence');
        answers++;
      }
      for (const stockSetting of ['cukup', 'kurang']) for (const join of ['exclusive', 'parallel']) {
        await select('stock', stockSetting); await select('join', join);
        await page.locator('[data-simact="token"]').click();
        assert.deepEqual(await values(), rows, 'Independent token strategy cannot rewrite card evidence');
        assert.ok(await result.isVisible());
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await evidence.locator('.table-wrap').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    for (const locator of [page.locator('[data-setting="s3Card"]'), page.locator('[data-setting="s3TaskDecision"]'), button, evidence.locator('summary'), disclosure.locator('summary')]) {
      await locator.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
      const dimensions = await locator.evaluate(el => ({ focused: document.activeElement === el, outline: getComputedStyle(el).outlineStyle, width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height }));
      assert.ok(dimensions.focused && dimensions.outline !== 'none' && dimensions.width >= 44 && dimensions.height >= 44, JSON.stringify(dimensions));
    }
    await page.waitForFunction(() => {
      const signature = [...document.querySelectorAll('[data-iasd-s3-task-evidence] *,[data-iasd-s3-task-controls] *,[data-iasd-s3-task-feedback] *')].filter(el => el.checkVisibility()).map(el => { const s = getComputedStyle(el); return s.color + s.backgroundColor; }).join('|');
      const stable = window.taskColors === signature; window.taskColors = signature; return stable;
    }, null, { polling: 'raf' });
    const contrastFailures = await page.evaluate(() => {
      const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = c => rgb(c).slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      return [...document.querySelectorAll('[data-iasd-s3-task-evidence] *,[data-iasd-s3-task-controls] *,[data-iasd-s3-task-feedback] *')].filter(el => el.checkVisibility() && el.tagName !== 'OPTION' && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())).flatMap(el => {
        const style = getComputedStyle(el); let ancestor = el, background = 'rgb(255,255,255)';
        while (ancestor) { const c = getComputedStyle(ancestor).backgroundColor; if (rgb(c)[3] !== 0) { background = c; break; } ancestor = ancestor.parentElement; }
        const a = lum(style.color), b = lum(background), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
        return ratio < (large ? 3 : 4.5) ? [{ text: el.textContent.slice(0, 40), ratio }] : [];
      });
    });
    assert.deepEqual(contrastFailures, [], 'Steady-state scanned text contrast');
  }
  await select('s3Card', 'C'); assert.ok(await page.locator('[data-iasd-s3-task-prediction]').isVisible());
  await select('s3TaskDecision', 'violation'); await button.click();
  await select('s3TaskDecision', 'unknown'); assert.ok(await page.locator('[data-iasd-s3-task-prediction]').isVisible());
  await select('s3Card', 'D'); await button.click();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('[data-setting="s3Card"]').inputValue(), 'D');
  assert.ok((await result.innerText()).includes('Audit kontrak tepat.'));
  return { answers, cards: 4, themes: 2, fields: 6, reload: true };
}
