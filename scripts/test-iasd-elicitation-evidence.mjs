import assert from 'node:assert/strict';

export async function checkElicitationEvidence(page) {
  const select = (key, value) => page.locator(`[data-setting="${key}"]`).selectOption(value);
  const audit = page.locator('[data-iasd-s2-evidence]');
  const result = page.locator('[data-iasd-s2-evidence-feedback]');
  const button = page.locator('[data-simact="s2evidencereview"]');
  const disclosure = page.locator('[data-iasd-s2-evidence-controls]');
  if (!await disclosure.evaluate(el => el.open)) await disclosure.locator('summary').press('Enter');
  let answers = 0;
  for (const dark of [false, true]) {
    if (await page.locator('html').evaluate(el => el.classList.contains('dark')) !== dark) await page.locator('[data-act="theme"]').click();
    for (const card of ['A', 'B']) for (const limit of ['2', '5']) {
      await select('s2Card', card); await select('s2Limit', limit);
      assert.ok(await disclosure.evaluate(el => el.open));
      const duration = card === 'A' ? 3 : 1;
      const expected = card === 'B' ? 'time' : limit === '2' ? 'fr' : 'both';
      const values = await audit.locator('tbody tr td:nth-child(2)').allTextContents();
      assert.deepEqual(values, [
        '0 detik',
        card === 'A' ? 'Spinner 1 detik; penolakan benar 3 detik' : 'Hasil akhir 1 detik: reservasi dua diklaim berhasil',
        card === 'A' ? 'Sesuai: penolakan tanpa reservasi baru (asumsi kartu)' : 'Tidak sesuai: mengaku reservasi dua',
        `${duration} - 0 = ${duration} detik`,
        `${duration} <= ${limit}: ${duration <= Number(limit) ? 'dalam batas' : 'melampaui batas'}`,
        'Belum diuji pada kedua kartu'
      ]);
      for (const decision of ['fr', 'time', 'both', 'neither']) {
        await select('s2EvidenceDecision', decision);
        await button.focus(); await button.press('Enter');
        assert.ok((await result.innerText()).includes(decision === expected ? 'Audit bukti tepat.' : 'Revisi audit dua pemeriksaan.'));
        assert.ok((await result.innerText()).includes('actual backend belum diuji'));
        assert.deepEqual(await audit.locator('tbody tr td:nth-child(2)').allTextContents(), values);
        answers++;
      }
      for (const stock of ['1', '3']) for (const approval of ['belum', 'sudah']) {
        await select('s2Stock', stock); await select('s2Approval', approval);
        assert.deepEqual(await audit.locator('tbody tr td:nth-child(2)').allTextContents(), values);
        assert.ok(await result.isVisible(), 'Unrelated strategy inputs must preserve evidence-only review');
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await audit.locator('.table-wrap').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    for (const key of ['s2Card', 's2EvidenceDecision']) {
      const control = page.locator(`[data-setting="${key}"]`);
      await control.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
      assert.ok(await control.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== 'none' && el.getBoundingClientRect().height >= 44));
    }
    assert.ok(await button.evaluate(el => el.getBoundingClientRect().height >= 44));
  }
  await select('s2Card', 'A');
  assert.ok(await page.locator('[data-iasd-s2-evidence-prediction]').isVisible());
  await select('s2EvidenceDecision', 'both'); await button.click();
  await select('s2Limit', '2');
  assert.ok(await page.locator('[data-iasd-s2-evidence-prediction]').isVisible());
  await select('s2EvidenceDecision', 'fr'); await button.click();
  await select('s2EvidenceDecision', 'time');
  assert.ok(await page.locator('[data-iasd-s2-evidence-prediction]').isVisible());
  await select('s2EvidenceDecision', 'fr'); await button.click();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('[data-setting="s2Card"]').inputValue(), 'A');
  assert.ok((await result.innerText()).includes('Audit bukti tepat.'));
  return { answers, cards: 2, limits: 2, themes: 2 };
}
