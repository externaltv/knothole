import { test, expect } from '@playwright/test';
import { gzipSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';

function makeBufferFile(name, text, mimeType = 'text/plain') {
  return { name, mimeType, buffer: Buffer.from(text, 'utf8') };
}

async function waitForReportReady(page) {
  await expect(page.locator('#report-root')).toBeVisible();
  await expect(page.locator('#progress-panel')).toBeHidden({ timeout: 30_000 });
  await expect(page.locator('#report-root')).not.toHaveClass(/is-dimmed/);
}

test.describe('Knothole browser suite', () => {
  test('first visit loads pair example with zero errors, CSP violations, or external requests', async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    const cspViolations = [];
    const externalRequests = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url);
      }
    });

    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (ev) => {
        window.__cspViolations.push(`${ev.violatedDirective}: ${ev.blockedURI}`);
      });
    });

    await page.goto('./');
    await waitForReportReady(page);

    const violations = await page.evaluate(() => window.__cspViolations);
    cspViolations.push(...violations);

    await expect(page.locator('#example-banner')).toBeVisible();
    await expect(page.locator('#example-banner-text')).toContainText('Good and bad run');
    await expect(page.locator('#summary-text')).toContainText('bad run');
    await expect(page.locator('#findings-list .finding-card').first()).toBeVisible();
    await expect(page.locator('#divergence-strip')).toBeVisible();
    await expect(page.locator('#log-lines-container .log-row').first()).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(cspViolations).toEqual([]);
    expect(externalRequests).toEqual([]);
  });

  test('loads one file and two files via input, supports swap and clear', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    const goodLog = [
      '2026-03-01 10:00:01 INFO startup version=1',
      '2026-03-01 10:00:02 INFO worker ready jobs=10',
      '2026-03-01 10:00:03 INFO worker ready jobs=12',
      '2026-03-01 10:00:04 INFO cache warm status=ok',
      '2026-03-01 10:00:05 INFO done code=0',
    ].join('\n');

    const badLog = [
      '2026-03-01 10:00:01 INFO startup version=1',
      '2026-03-01 10:00:02 INFO worker ready jobs=10',
      '2026-03-01 10:00:03 INFO worker ready jobs=12',
      '2026-03-01 10:00:04 ERROR disk full device=/dev/sda1',
      '2026-03-01 10:00:05 FATAL abort code=2',
    ].join('\n');

    // Load single file into b
    await page.locator('#file-input-b').setInputFiles(makeBufferFile('broken-run.log', badLog));
    await waitForReportReady(page);

    await expect(page.locator('#example-banner')).toBeHidden();
    await expect(page.locator('#slot-name-b')).toHaveText('broken-run.log');
    await expect(page.locator('#log-side-tabs')).toBeHidden();

    // Add good run into a
    await page.locator('#file-input-a').setInputFiles(makeBufferFile('healthy-run.log', goodLog));
    await waitForReportReady(page);

    await expect(page.locator('#slot-name-a')).toHaveText('healthy-run.log');
    await expect(page.locator('#log-side-tabs')).toBeVisible();
    await expect(page.locator('#divergence-strip')).toBeVisible();
    await expect(page.locator('#summary-text')).toContainText('bad run');

    // Swap slots
    await page.locator('#swap-slots').click();
    await waitForReportReady(page);
    await expect(page.locator('#slot-name-b')).toHaveText('healthy-run.log');
    await expect(page.locator('#slot-name-a')).toHaveText('broken-run.log');

    // Clear good slot -> returns to single mode
    await page.locator('#clear-a').click();
    await waitForReportReady(page);
    await expect(page.locator('#slot-name-b')).toHaveText('healthy-run.log');
    await expect(page.locator('#log-side-tabs')).toBeHidden();

    // Clear bad slot -> shows empty state
    await page.locator('#clear-b').click();
    await expect(page.locator('#empty-state')).toBeVisible();
    await expect(page.locator('#report-root')).toBeHidden();
  });

  test('dropping two files guesses good vs bad from filenames', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    await page.evaluate(() => {
      const badContent = '2026-03-01 10:00:01 INFO boot\n2026-03-01 10:00:02 ERROR crash reason=oom\n';
      const goodContent = '2026-03-01 10:00:01 INFO boot\n2026-03-01 10:00:02 INFO ok status=200\n';
      const f1 = new File([badContent], 'ci-fail-after.log', { type: 'text/plain' });
      const f2 = new File([goodContent], 'ci-pass-before.log', { type: 'text/plain' });
      const dt = new DataTransfer();
      dt.items.add(f1);
      dt.items.add(f2);
      window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });

    await waitForReportReady(page);
    await expect(page.locator('#slot-name-a')).toHaveText('ci-pass-before.log');
    await expect(page.locator('#slot-name-b')).toHaveText('ci-fail-after.log');
  });

  test('cancel during load preserves the previous report', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    const beforeSummary = await page.locator('#summary-text').textContent();

    await page.locator('[data-example="big"]').click();
    await expect(page.locator('#progress-panel')).toBeVisible();
    await page.locator('#cancel-load').click();

    await expect(page.locator('#progress-panel')).toBeHidden();
    await expect(page.locator('#report-root')).not.toHaveClass(/is-dimmed/);
    await expect(page.locator('#summary-text')).toHaveText(beforeSummary);
    await expect(page.locator('#example-banner-text')).toContainText('Good and bad run');
  });

  test('finding selection, occurrence navigation, and overview map click jump to raw log lines', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    const cards = page.locator('#findings-list .finding-card');
    const count = await cards.count();
    expect(count).toBeGreaterThan(1);

    // Select second finding and verify selection state updates
    await cards.nth(1).click();
    await expect(cards.nth(1)).toHaveClass(/is-selected/);

    // Find a finding with multiple occurrences (Next button enabled) and step forward/back
    for (let i = 0; i < Math.min(count, 6); i += 1) {
      await cards.nth(i).click();
      const nextBtn = page.locator('[data-role="occ-next"]');
      if (await nextBtn.isVisible() && await nextBtn.isEnabled()) {
        const beforePos = await page.locator('[data-role="occ-pos"]').textContent();
        await nextBtn.click();
        await expect(page.locator('[data-role="occ-pos"]')).not.toHaveText(beforePos);
        const prevBtn = page.locator('[data-role="occ-prev"]');
        await expect(prevBtn).toBeEnabled();
        await prevBtn.click();
        await expect(page.locator('[data-role="occ-pos"]')).toHaveText(beforePos);
        break;
      }
    }

    // Click near the right side of the bad plank on the overview canvas
    const canvas = page.locator('#overview-canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box.x + box.width * 0.78, box.y + box.height * 0.72);
    await expect(page.locator('#log-status-range')).toContainText('Lines ');
    const highlighted = page.locator('#log-lines-container .log-row.is-highlighted-bad, #log-lines-container .log-row.is-highlighted-good');
    await expect(highlighted).toHaveCount(1);
    const lineNum = Number(await highlighted.getAttribute('data-line'));
    expect(lineNum).toBeGreaterThan(100);
  });

  test('raw viewer go-to-line shows exact text on a large generated file', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    const totalLines = 120_000;
    const targetLine = 98_765;
    const chunks = [];
    for (let i = 1; i <= totalLines; i += 1) {
      if (i === targetLine) {
        chunks.push(`2026-03-01 12:00:00 ERROR unique-needle-line-${targetLine} code=999\n`);
      } else {
        chunks.push(`2026-03-01 12:00:00 INFO steady-tick seq=${i}\n`);
      }
    }

    await page.locator('#file-input-b').setInputFiles(makeBufferFile('large-120k.log', chunks.join('')));
    await waitForReportReady(page);

    await page.locator('#goto-line-input').fill(String(targetLine));
    await page.locator('#goto-form button[type="submit"]').click();

    const targetRow = page.locator(`#log-lines-container .log-row[data-line="${targetLine}"]`);
    await expect(targetRow).toBeVisible();
    await expect(targetRow).toContainText(`unique-needle-line-${targetLine}`);
  });

  test('pattern filter searches and filters all patterns', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    await page.locator('#tab-patterns').click();
    await expect(page.locator('#panel-patterns')).toBeVisible();

    const initialCountText = await page.locator('#pattern-match-count').textContent();
    await page.locator('#pattern-level').selectOption('error');
    const errorCountText = await page.locator('#pattern-match-count').textContent();
    expect(errorCountText).not.toEqual(initialCountText);

    await page.locator('#pattern-level').selectOption('all');
    await page.locator('#pattern-filter').fill('zzzz-unlikely-match-xyz');
    await expect(page.locator('#patterns-rows')).toContainText('No patterns match');
  });

  test('brief dialog updates mask, copies text, and returns focus on Escape', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    const openBtn = page.locator('#open-brief');
    await openBtn.focus();
    await openBtn.click();

    const dialog = page.locator('#brief-dialog');
    await expect(dialog).toBeVisible();
    const preview = page.locator('#brief-preview');
    await expect(preview).not.toHaveValue('Building brief...');
    const unmasked = await preview.inputValue();
    expect(unmasked.length).toBeGreaterThan(40);

    await page.locator('#brief-mask').check();
    await expect(preview).not.toHaveValue('Building brief...');
    const masked = await preview.inputValue();
    expect(masked.length).toBeGreaterThan(40);
    expect(masked).not.toEqual(unmasked);

    await page.locator('#brief-copy').click();
    await expect(page.locator('#brief-feedback')).not.toHaveText('');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(openBtn).toBeFocused();
  });

  test('HTML in a log is rendered as plain text with zero script execution (XSS)', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    const xssLog = [
      '2026-03-01 10:00:01 INFO normal line 1',
      '2026-03-01 10:00:02 INFO normal line 2',
      '2026-03-01 10:00:03 ERROR <img src=x onerror="window.__xssRan=1"><script>window.__xssRan=2</script><b>bold</b>',
    ].join('\n');

    await page.locator('#file-input-b').setInputFiles(makeBufferFile('xss.log', xssLog));
    await waitForReportReady(page);

    const ran = await page.evaluate(() => window.__xssRan || 0);
    expect(ran).toBe(0);

    const imgCount = await page.locator('#report-root img').count();
    expect(imgCount).toBe(0);

    await expect(page.locator('#log-lines-container')).toContainText('<img src=x onerror=');
  });

  test('empty and one-line files render cleanly without errors', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('./');
    await waitForReportReady(page);

    await page.locator('#file-input-b').setInputFiles(makeBufferFile('empty.log', ''));
    await waitForReportReady(page);
    await expect(page.locator('#summary-text')).toContainText('0 lines');

    await page.locator('#file-input-b').setInputFiles(makeBufferFile('one.log', '2026-03-01 10:00:01 INFO hello single line\n'));
    await waitForReportReady(page);
    await expect(page.locator('#summary-text')).toContainText('1 line');
    await expect(page.locator('#log-lines-container')).toContainText('hello single line');

    expect(errors).toEqual([]);
  });

  test('pasting text loads as a log and steady log with no findings shows cheerful message', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    const steady = Array.from({ length: 40 }, (_, i) => `2026-03-01 10:00:${String(i % 60).padStart(2, '0')} INFO heartbeat ok seq=${i + 1}`).join('\n');

    await page.evaluate((text) => {
      const ev = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'clipboardData', {
        value: { getData: (type) => (type === 'text/plain' ? text : '') },
      });
      document.body.dispatchEvent(ev);
    }, steady);

    await waitForReportReady(page);
    await expect(page.locator('#slot-name-b')).toHaveText('pasted-log.txt');
    await expect(page.locator('#findings-empty')).toBeVisible();
    await expect(page.locator('#findings-empty')).toContainText('Nothing looks unusual');
    await page.locator('#jump-to-patterns').click();
    await expect(page.locator('#panel-patterns')).toBeVisible();
    await expect(page.locator('#patterns-rows')).toContainText('heartbeat ok');
  });

  test('cancelling a second load goes back to the last finished report', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);
    const before = await page.locator('#summary-text').textContent();
    // All in one go, so that neither load can finish before the cancel, however fast the computer.
    await page.evaluate(() => {
      document.querySelector('[data-example="big"]').click();
      document.querySelector('[data-example="single"]').click();
      document.querySelector('#cancel-load').click();
    });
    await expect(page.locator('#progress-panel')).toBeHidden();
    await expect(page.locator('#report-root')).not.toHaveClass(/is-dimmed/);
    await expect(page.locator('#summary-text')).toHaveText(before);
    await expect(page.locator('#example-banner-text')).toContainText('Good and bad run');
    await expect(page.locator('#slot-b')).toContainText('tickets-tuesday.log');
  });

  test('the drop overlay goes away when a file lands on a slot', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);
    const data = await page.evaluateHandle(() => {
      const d = new DataTransfer();
      d.items.add(new File(['INFO one\nINFO two\n'], 'dropped.log', { type: 'text/plain' }));
      return d;
    });
    await page.dispatchEvent('body', 'dragenter', { dataTransfer: data });
    await expect(page.locator('#drop-overlay')).toBeVisible();
    await page.dispatchEvent('#slot-b', 'drop', { dataTransfer: data });
    await expect(page.locator('#drop-overlay')).toBeHidden();
    await expect(page.locator('#slot-b')).toContainText('dropped.log');
  });

  test('a gzipped log opens like a plain one', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);
    const text = Array.from({ length: 500 }, (_, i) => `INFO job ${i} finished`).join('\n') + '\nERROR disk full on volume 7\n';
    await page.locator('#file-input-b').setInputFiles({ name: 'run.log.gz', mimeType: 'application/gzip', buffer: gzipSync(text) });
    await expect(page.locator('#slot-b')).toContainText('run.log.gz');
    await waitForReportReady(page);
    await expect(page.locator('#findings-list')).toContainText('disk full');
  });

  test('the wheel moves the log and lets the page scroll on at the end', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);
    await page.locator('#log-viewport').scrollIntoViewIfNeeded();
    await page.locator('#goto-line-input').fill('60000');
    await page.locator('#goto-line-input').press('Enter');
    const first = () => page.locator('#log-lines-container .log-row').first().getAttribute('data-line');
    const top = await first();
    await page.locator('#log-viewport').hover();
    await page.mouse.wheel(0, -400);
    await expect.poll(first).not.toBe(top);
    await page.mouse.wheel(0, 20_000);
    await expect.poll(async () => Number(await first())).toBeGreaterThan(59_900);
    const y = await page.evaluate(() => scrollY);
    await page.mouse.wheel(0, -100_000_000);
    await expect.poll(async () => Number(await first())).toBe(1);
    await page.mouse.wheel(0, -200);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(y);
  });

  test('360 px viewport has no horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('./');
    await waitForReportReady(page);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('axe accessibility passes in light and dark themes across states', async ({ page }) => {
    await page.goto('./');
    await waitForReportReady(page);

    // 1. Light theme - compare mode (Findings)
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
    let res = await new AxeBuilder({ page }).analyze();
    expect(res.violations).toEqual([]);

    // 2. Light theme - All patterns tab
    await page.locator('#tab-patterns').click();
    res = await new AxeBuilder({ page }).analyze();
    expect(res.violations).toEqual([]);

    // 3. Light theme - Brief dialog open
    await page.locator('#open-brief').click();
    await expect(page.locator('#brief-dialog')).toBeVisible();
    await expect(page.locator('#brief-preview')).not.toHaveValue('Building brief...');
    res = await new AxeBuilder({ page }).analyze();
    expect(res.violations).toEqual([]);
    await page.keyboard.press('Escape');

    // 4. Dark theme - single mode
    await page.locator('#theme-toggle').click();
    await page.locator('[data-example="single"]').click();
    await waitForReportReady(page);
    res = await new AxeBuilder({ page }).analyze();
    expect(res.violations).toEqual([]);
  });
});
