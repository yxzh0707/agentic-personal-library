// Optional offline browser test. Run with node --test test/language.browser.ts.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, type Page } from 'playwright-core';
import { createDesk } from '../src/desk.ts';
import { attachReading } from '../src/reading-copy.ts';
import { openVault, preview, propose, stage } from '../src/storage.ts';

async function settings(page: Page, language: string, reply: string, refresh: boolean) {
  await page.locator('[data-language]:visible').last().click();
  const dialog = page.locator('#language-settings');
  await dialog.locator('#language-interface').selectOption(language);
  await dialog.locator('#language-reply').selectOption(reply);
  const load = refresh ? page.waitForEvent('load') : Promise.resolve();
  await dialog.locator('button[type=submit]').click();
  await load;
  await dialog.waitFor({ state: 'hidden' });
}
async function fits(page: Page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
}

test('switch languages in place, follow an exact citation and review a disposable draft', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-browser-'));
  const db = openVault(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  try {
    const clip = await stage(db, {
      name: 'report.clip.json',
      kind: 'web',
      bytes: Buffer.from(
        JSON.stringify({
          url: 'https://example.test/report',
          title: 'Workshop notes',
          author: 'Example Research and Development Department',
          accessed: '2025-09-30',
          excerpts: ['Record each step.'],
        }),
      ),
    });
    attachReading(
      db,
      clip.id,
      Buffer.from(
        '<link rel="canonical" href="/report"><main><article><h2>Workshop notes</h2><p>Record each step.</p><p>Include the dates of each review.</p></article></main>',
      ),
    );
    const quote = 'Check the release manifest before handoff. Reference QA-172.';
    const doc = await stage(db, {
      name: 'handoff.md',
      title: '原文',
      kind: 'note',
      bytes: Buffer.from(quote),
      topics: ['Operations/Handoffs'],
    });
    propose(db, doc.id, doc.token, {
      brief: 'Handoff',
      summary: 'Review the manifest.',
      claims: [{ part: 1, kind: 'decision', quote }],
    });
    for (const writable of [true, false]) {
      const server = createDesk(dir, writable);
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      try {
        const address = server.address();
        assert.ok(address && typeof address === 'object');
        const base = 'http://127.0.0.1:' + address.port;
        const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1360, height: 900 } });
        page.setDefaultTimeout(7500);
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.route('**/*', (r) =>
          new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
        );
        await page.goto(base + (writable ? '/?assistant=ask#library' : '/'));
        const shell = page.locator(writable ? '#agent-question' : '#shelf');
        const lang = () => page.locator('html').getAttribute('lang');
        await shell.waitFor();
        assert.equal(await lang(), 'en');
        await settings(page, 'zh', 'auto', true);
        await shell.waitFor();
        assert.equal(await lang(), 'zh-CN');
        await page.reload();
        if (writable) await page.locator('.agent-launch:visible').first().click();
        await shell.waitFor();
        assert.equal(await lang(), 'zh-CN');
        await settings(page, 'auto', 'auto', true);
        await shell.waitFor();
        assert.equal(await lang(), 'en');
        await fits(page);
        if (writable) {
          await shell.fill('manifest');
          await settings(page, 'auto', 'zh', false);
          assert.equal(await shell.inputValue(), 'manifest');
          const submitted = page.waitForRequest(
            (r) => r.method() === 'POST' && r.url().endsWith('/api/workbench/tool'),
          );
          await page.locator('.agent-send').click();
          const headers = (await submitted).headers();
          assert.equal(headers['x-library-language'], 'en');
          assert.equal(headers['x-library-reply'], 'zh');
          const hit = page.locator('[data-evidence]').first();
          assert.equal(await hit.locator('blockquote').first().innerText(), quote);
          assert.match(await page.locator('.agent-body').innerText(), /Found 1 match\./);
          await hit.locator('[data-read-pin]').first().click();
          assert.equal(await page.locator('#read-panel .block.emphasis').first().innerText(), quote);
          await page.goto(base + '/#pending');
          const approve = page.locator('[data-decision=approve]:visible').first();
          const dialog = page.locator('.decision-dialog');
          await approve.click();
          await dialog.locator('[data-cancel]').last().click();
          assert.equal(preview(db, doc.id).status, 'pending');
          await approve.click();
          const saved = page.waitForResponse((r) => r.url().endsWith('/review-confirm'));
          await dialog.locator('[data-confirm]').click();
          assert.ok((await saved).ok());
          assert.equal(preview(db, doc.id).status, 'approved');
          await page.goto(base + '/#feed');
          const byline = page.locator('[data-feed-id="' + clip.id + '"] .post-byline');
          await byline.waitFor();
          assert.match(await byline.locator('.post-source').innerText(), /reading copy/i);
          for (const width of [390, 375, 320, 480, 960]) {
            await page.setViewportSize({ width, height: 800 });
            assert.ok(
              await byline.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
              'Source line at ' + width,
            );
            for (const selector of ['.post-source', 'time', '.post-reader']) {
              const box = await byline.locator(selector).boundingBox();
              assert.ok(box && box.x >= 0 && box.x + box.width <= width, selector + ' at ' + width);
            }
          }
          await page.setViewportSize({ width: 1360, height: 900 });
          await page.goto(base + '/?assistant=ask#library');
          await shell.waitFor();
        }
        await page.setViewportSize({ width: 360, height: 800 });
        await settings(page, 'en', 'auto', true);
        await (writable ? shell : page.locator('[data-language]:visible')).waitFor();
        assert.equal(await lang(), 'en');
        await fits(page);
        if (writable) {
          const range = page.locator('[data-agent-scope]');
          assert.equal(await range.locator('option:checked').innerText(), 'All sources');
          assert.match((await range.getAttribute('title')) ?? '', /approved knowledge/);
          assert.ok(
            await range.evaluate((e) => e.clientWidth >= 100),
            'Mobile scope name must have room to display',
          );
        }
        assert.equal(page.context().pages().length, 1);
        assert.deepEqual(errors, []);
        await page.close();
      } finally {
        server.close();
        server.closeAllConnections();
        await once(server, 'close');
      }
    }
  } finally {
    await browser.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
