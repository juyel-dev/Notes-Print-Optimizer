import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const FIXTURES = path.resolve(__dirname, '../fixtures/pdf');
const A = path.join(FIXTURES, 'text.pdf');
const B = path.join(FIXTURES, 'mixed.pdf');

test('Dark Print batch: two PDFs processed separately through the real engine -> ZIP with one print-ready PDF each', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tools/dark-print/');
  await page.locator('input[type="file"]').first().setInputFiles([A, B]);

  // The batch option only exists for 2+ files and is collapsed by default.
  const summary = page.locator('summary', { hasText: /Process each file separately/ });
  await expect(summary).toBeVisible({ timeout: 60_000 });
  await summary.click();
  await page.locator('button', { hasText: /^Process 2 files separately$/ }).click();

  await expect(page.getByText('2 of 2 done')).toBeVisible({ timeout: 200_000 });
  // The normal merge workflow is available again afterwards.
  await expect(page.locator('button', { hasText: /^Whiten PDF/ })).toBeEnabled();

  const zipButton = page.locator('button', { hasText: /Download all \(2 PDFs, ZIP\)/ });
  const [download] = await Promise.all([page.waitForEvent('download'), zipButton.click()]);
  expect(download.suggestedFilename()).toBe('Batch-PrintReady.zip');

  const zip = fs.readFileSync((await download.path())!);
  expect(zip.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04])); // "PK\x03\x04"
  const names = zip.toString('latin1');
  expect(names).toContain('text-PrintReady.pdf');
  expect(names).toContain('mixed-PrintReady.pdf');
  // Each entry is a real PDF (STORE method: the bytes are plain).
  expect(names.match(/%PDF-/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
});
