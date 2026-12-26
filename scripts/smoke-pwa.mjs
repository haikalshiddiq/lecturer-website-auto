import { spawn } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import net from 'node:net';
import process from 'node:process';
import { chromium } from 'playwright';
import { runIasdSmoke } from './smoke-iasd.mjs';
import { runAifnSmoke } from './smoke-aifn.mjs';

const reserveFreePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    probe.close(() => resolve(address.port));
  });
});

const port = Number(process.env.SMOKE_PORT || await reserveFreePort());
const baseUrl = process.env.SMOKE_BASE_URL || `http://127.0.0.1:${port}`;
const ownsServer = !process.env.SMOKE_BASE_URL;
let server;
let browser;

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const waitForServer = async () => {
  let lastError;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Preview did not become ready: ${lastError}`);
};

const stopServer = () => {
  if (server && !server.killed) {
    try {
      if (process.platform === 'win32') server.kill('SIGTERM');
      else process.kill(-server.pid, 'SIGTERM');
    } catch {
      server.kill('SIGTERM');
    }
  }
};

try {
  if (ownsServer) {
    server = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(port)], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32'
    });
    server.stdout.on('data', (chunk) => process.stdout.write(chunk));
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    server.once('exit', (code) => {
      if (code && code !== 0) process.stderr.write(`Preview exited with code ${code}\n`);
    });
  }

  await waitForServer();
  const manifestResponse = await fetch(`${baseUrl}/manifest.webmanifest`);
  assert(manifestResponse.ok, 'Manifest request failed');
  const manifest = await manifestResponse.json();
  assert(manifest.display === 'standalone', 'Manifest display must be standalone');
  for (const required of ['192x192', '512x512']) {
    assert(manifest.icons.some((icon) => icon.type === 'image/png' && icon.sizes === required), `Manifest PNG ${required} icon is missing`);
  }
  assert(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'), 'Manifest maskable icon is missing');

  await mkdir('output/playwright', { recursive: true });
  const representativeSlug = async (collection) => {
    const files = (await readdir(`src/content/${collection}`)).filter((name) => name.endsWith('.md')).sort();
    assert(files.length > 0, `${collection} has no representative content`);
    return files[0].replace(/\.md$/, '');
  };
  const resourceSlug = await representativeSlug('resources');
  const blogSlug = await representativeSlug('blog');
  browser = await chromium.launch({ headless: true });
  // Profiles own separate browser contexts and artifact paths; settle both before closing the shared browser.
  const profileChecks = await Promise.allSettled([
    { name: 'desktop', viewport: { width: 1440, height: 1000 } },
    { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
  ].map(async (profile) => {
    const started = performance.now();
    const results = [];
    const context = await browser.newContext({ viewport: profile.viewport, isMobile: profile.isMobile, hasTouch: profile.hasTouch });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      if (message.location().url.includes('/_vercel/speed-insights/')) return;
      errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => {
      if (response.status() >= 400 && !response.url().includes('/_vercel/speed-insights/')) {
        errors.push(`HTTP ${response.status()} ${response.url()}`);
      }
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('[data-compact-home]').waitFor({ state: 'visible' });
    const homeHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const heightBudget = profile.name === 'mobile' ? 2200 : 1400;
    assert(homeHeight <= heightBudget, `${profile.name} homepage exceeds compact scroll budget: ${homeHeight}px > ${heightBudget}px`);
    assert(await page.locator('[data-resource-card]').count() === 0, 'Homepage must not render the full resource catalog');
    await page.screenshot({ path: `output/playwright/home-${profile.name}.png`, fullPage: true });
    results.push(`${profile.name}: compact homepage ${homeHeight}px (budget ${heightBudget}px) PASS`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(overflow <= 1, `${profile.name} has ${overflow}px horizontal overflow`);

    const themeToggle = page.locator('[data-theme-toggle]');
    await themeToggle.click();
    const selectedTheme = await page.evaluate(() => localStorage.getItem('theme'));
    await page.reload({ waitUntil: 'networkidle' });
    assert(await page.evaluate((theme) => localStorage.getItem('theme') === theme && document.documentElement.dataset.theme === theme, selectedTheme), `${profile.name} theme did not persist`);

    if (profile.name === 'mobile') {
      await page.locator('.mobile-navigation summary').click();
      assert(await page.getByRole('navigation', { name: 'Mobile navigation' }).isVisible(), 'Mobile menu did not open');
      await page.locator('.mobile-navigation summary').press('Escape');
      assert(!await page.locator('.mobile-navigation').getAttribute('open'), 'Mobile menu did not close with Escape');
    }

    for (const route of ['/resources', '/blog']) {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      const catalog = page.locator('[data-paged-catalog]');
      const pageSize = Number(await catalog.getAttribute('data-page-size'));
      const visible = () => catalog.locator('[data-catalog-item]:not([hidden])');
      assert(await visible().count() === pageSize, `${route} initial page size is incorrect`);
      const firstTitle = await visible().first().innerText();
      await catalog.locator('[data-catalog-next]').click();
      assert(await visible().first().innerText() !== firstTitle, `${route} Next did not change items`);
      await catalog.locator('[data-catalog-prev]').click();
      assert(await visible().first().innerText() === firstTitle, `${route} Previous did not restore items`);
      await catalog.locator('select[data-catalog-topic]').selectOption('Artificial Intelligence');
      for (const item of await visible().all()) assert(await item.getAttribute('data-catalog-topic') === 'Artificial Intelligence', `${route} topic filter failed`);
      await catalog.locator('input[data-catalog-search]').fill('no-match-browser-regression-xyz');
      assert(await visible().count() === 0 && await catalog.locator('[data-catalog-empty]').isVisible(), `${route} empty search failed`);
      await catalog.locator('input[data-catalog-search]').fill('');
      await catalog.locator('select[data-catalog-topic]').selectOption('All');
      assert(await visible().count() === pageSize, `${route} filter reset failed`);
      assert(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, `${route} horizontal overflow`);
    }

    await page.goto(`${baseUrl}/learn`, { waitUntil: 'networkidle' });
    await page.locator('[data-learning-workspace]').waitFor({ state: 'visible' });

    const firstCheckpoint = page.locator('[data-checkpoint]').first();
    await firstCheckpoint.check();
    await page.reload({ waitUntil: 'networkidle' });
    assert(await page.locator('[data-checkpoint]').first().isChecked(), `${profile.name} checkpoint did not persist`);

    const activeQuiz = page.locator('[data-module-panel]:not([hidden]) [data-quiz]');
    const answer = await activeQuiz.getAttribute('data-answer');
    await activeQuiz.locator(`[data-quiz-option="${answer.replaceAll('"', '\\"')}"]`).click();
    await page.getByText('Correct. This outcome is published in the selected topic.').waitFor();

    for (const detail of [
      { kind: 'resource', path: `/resources/${resourceSlug}` },
      { kind: 'blog', path: `/blog/${blogSlug}` }
    ]) {
      await page.goto(`${baseUrl}${detail.path}`, { waitUntil: 'networkidle' });
      assert(await page.locator('[data-lms-workspace]').isVisible(), `${profile.name} ${detail.kind} LMS workspace is missing`);
      assert(await page.locator('[data-learning-visual]').isVisible(), `${profile.name} ${detail.kind} learning visual is missing`);
      assert(await page.locator('[data-learning-progress]').isVisible(), `${profile.name} ${detail.kind} progress marker is missing`);
      const detailOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert(detailOverflow <= 1, `${profile.name} ${detail.kind} detail has ${detailOverflow}px horizontal overflow`);
      if (detail.kind === 'resource') {
        await page.locator('[data-lesson-tab="practice"]').click();
        assert(await page.locator('[data-lesson-panel="practice"]').isVisible(), `${profile.name} resource Practice tab did not open`);
        const evidenceNote = page.locator('[data-practice-note]');
        await evidenceNote.fill('Observed evidence from the browser smoke test.');
        await page.reload({ waitUntil: 'networkidle' });
        await page.locator('[data-lesson-tab="practice"]').click();
        assert(await page.locator('[data-practice-note]').inputValue() === 'Observed evidence from the browser smoke test.', `${profile.name} resource evidence draft did not persist`);
        await page.locator('[data-section-complete="practice"]').click();
        assert(await page.locator('[data-section-complete="practice"]').getAttribute('aria-pressed') === 'true', `${profile.name} resource progress did not update`);
      } else {
        await page.locator('[data-note-complete]').click();
        assert(await page.locator('[data-note-complete]').getAttribute('aria-pressed') === 'true', `${profile.name} blog progress did not update`);
      }
    }

    const registration = await page.evaluate(async () => {
      const ready = await navigator.serviceWorker.ready;
      return Boolean(ready.active && ready.active.scriptURL.endsWith('/sw.js'));
    });
    assert(registration, `${profile.name} service worker is not active`);

    await page.screenshot({ path: `output/playwright/${profile.name}.png`, fullPage: true });
    assert(errors.length === 0, `${profile.name} console errors: ${errors.join(' | ')}`);
    results.push(`${profile.name}: homepage learning flow, resource/blog LMS details, progress, theme, service worker, overflow PASS`);
    await context.close();
    results.push(await runIasdSmoke(browser, baseUrl, profile));
    const aifnResult = await runAifnSmoke(browser, baseUrl, profile);
    assert(aifnResult.sessions.length === 16 && aifnResult.errors.length === 0, `${profile.name}: AiFn session coverage incomplete`);
    results.push(`${profile.name}: AiFn ${aifnResult.sessions.length} sessions, controls, quizzes, teacher, storage, keyboard, downloads; ${aifnResult.offline}`);
    console.log(`${profile.name}: browser profile completed in ${((performance.now() - started) / 1000).toFixed(2)}s`);
    return results;
  }));
  const failures = profileChecks.filter((check) => check.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map((check) => check.reason), 'Browser profile gates failed');
  const results = profileChecks.flatMap((check) => check.value);

  const offlineContext = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow' });
  const offlinePage = await offlineContext.newPage();
  await offlinePage.goto(baseUrl, { waitUntil: 'networkidle' });
  await offlinePage.evaluate(() => navigator.serviceWorker.ready);
  await offlineContext.setOffline(true);
  const offlineResponse = await offlinePage.goto(`${baseUrl}/offline-smoke-route`, { waitUntil: 'domcontentloaded' });
  assert(offlineResponse?.status() === 200, 'Offline fallback did not return HTTP 200');
  assert(await offlinePage.getByRole('heading', { name: 'You are offline.' }).isVisible(), 'Offline fallback page is not visible');
  results.push('offline navigation: fallback PASS');
  await offlineContext.close();
  await browser.close();
  browser = undefined;

  console.log(`PWA smoke passed (${results.length} checks)`);
  results.forEach((result) => console.log(`- ${result}`));
} finally {
  await browser?.close().catch(() => undefined);
  stopServer();
}
