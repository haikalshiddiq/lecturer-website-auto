import assert from 'node:assert/strict';

export async function checkSourceEvidence(page) {
  const select = (key, value) => page.locator(`[data-setting="${key}"]`).selectOption(value);
  const controls = page.locator('[data-iasd-record-contract]');
  const evidence = page.locator('#sim-viz [data-iasd-s9-record]');
  const result = page.locator('[data-iasd-s9-record-feedback]');
  const button = page.locator('[data-simact="s9recordreview"]');
  for (const disclosure of [controls, evidence]) if (!await disclosure.evaluate(el => el.open)) await disclosure.locator('summary').press('Enter');
  let answers = 0;
  for (const dark of [false, true]) {
    if (await page.locator('html').evaluate(el => el.classList.contains('dark')) !== dark) await page.locator('[data-act="theme"]').click();
    for (const stock of ['1', '2', '3', 'unknown']) for (const sample of ['match', 'wrongId', 'wrongStatus']) {
      await select('s9Stock', stock); await select('s9Sample', sample);
      assert.ok(await controls.evaluate(el => el.open)); assert.ok(await evidence.evaluate(el => el.open));
      const status = stock === 'unknown' ? null : Number(stock) >= 2 ? 'diterima' : 'ditolak_stok';
      const output = status === null ? sample === 'wrongStatus' ? 'ditolak_stok' : 'diterima' : sample === 'wrongStatus' ? status === 'diterima' ? 'ditolak_stok' : 'diterima' : status;
      const expected = sample === 'wrongId' ? 'hold' : status === null ? 'request' : sample === 'match' ? 'trace' : 'hold';
      const values = await evidence.locator('tbody tr td:last-child').allTextContents();
      assert.deepEqual(values, ['R-09; P09; 2 unit', status === null ? 'Belum tersedia, bukan 0 unit' : stock + ' unit', 'Hasil yang diharapkan: ' + (status ?? 'Belum dapat dihitung'), (sample === 'wrongId' ? 'R-10' : 'R-09') + '; ' + output]);
      for (const decision of ['trace', 'hold', 'request']) {
        await select('s9RecordDecision', decision); await button.focus(); await button.press('Enter');
        const text = await result.innerText();
        assert.ok(text.includes(decision === expected ? 'Jejak rekaman tepat.' : 'Tinjau bukti rekaman.'));
        assert.ok(text.includes('AC-SUMBER') && text.includes('actual backend belum diuji'));
        assert.ok(text.includes(sample === 'wrongId' ? 'request_id R-10 bukan R-09' : status === null ? 'belum dapat dinyatakan benar atau salah' : sample === 'wrongStatus' ? 'status berlawanan' : 'ID R-09 dipertahankan'));
        assert.deepEqual(await evidence.locator('tbody tr td:last-child').allTextContents(), values);
        answers++;
      }
      const before = await result.innerText();
      for (const missing of [true, false]) {
        await page.locator('[data-setting="missing"]').setChecked(missing);
        assert.deepEqual(await evidence.locator('tbody tr td:last-child').allTextContents(), values);
        assert.equal(await result.innerText(), before);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await evidence.locator('.table-wrap').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    for (const key of ['s9Stock', 's9Sample', 's9RecordDecision']) {
      const el = page.locator(`[data-setting="${key}"]`);
      await el.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
      assert.ok(await el.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== 'none' && el.getBoundingClientRect().height >= 44 && el.getBoundingClientRect().width >= 44));
    }
    assert.ok(await button.evaluate(el => el.getBoundingClientRect().height >= 44 && el.getBoundingClientRect().width >= 44));
  }
  await select('s9Stock', 'unknown'); await select('s9Sample', 'match'); await select('s9RecordDecision', 'request'); await button.click();
  await select('s9Stock', '1'); assert.ok(await page.locator('[data-iasd-s9-record-prediction]').isVisible());
  await select('s9Stock', 'unknown'); await button.click();
  await select('s9RecordDecision', 'trace'); assert.ok(await page.locator('[data-iasd-s9-record-prediction]').isVisible());
  await select('s9RecordDecision', 'request'); await button.click();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('[data-setting="s9Stock"]').inputValue(), 'unknown');
  assert.ok((await result.innerText()).includes('Jejak rekaman tepat.'));
  return { answers, sources: 4, samples: 3, decisions: 3, themes: 2 };
}
