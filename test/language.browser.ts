// Optional offline browser test. Run with node --test test/language.browser.ts.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, type Page } from 'playwright-core';
import { auditPacket, saveAudit } from '../src/audit.ts';
import { createDesk } from '../src/desk.ts';
import { proposeExperience, decideExperience } from '../src/experience.ts';
import { attachReading } from '../src/reading-copy.ts';
import { archiveReading, openVault, preview, propose, stage } from '../src/storage.ts';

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
          const lesson = proposeExperience(db, {
            title: 'Release manifest cross-check',
            topics: ['Operations/Handoffs'],
            when: 'Before handoff',
            action: 'Read the manifest twice.',
            result: 'No packages were missed.',
            exception: 'Single trial',
            refs: [{ id: doc.id, revision: preview(db, doc.id).revision, part: 1, quote }],
          });
          decideExperience(db, lesson.id, 'approved');
          await page.goto(base + '/?assistant=ask#library');
          const requests: string[] = [];
          page.on('request', (r) => {
            if (r.method() === 'POST' && r.url().endsWith('/workbench/agent'))
              requests.push(r.postDataJSON().op);
          });
          await shell.fill('manifest');
          await page.locator('[data-inspect-evidence]').click();
          const packet = page.locator('.brief-view');
          await packet.waitFor();
          assert.equal(await shell.inputValue(), 'manifest');
          for (const layer of [2, 0, 1]) {
            await packet.locator('[data-evidence-layer="' + layer + '"]').click();
            const result = packet.locator('[data-evidence-list="' + layer + '"] blockquote').first();
            assert.ok(await result.isVisible());
            assert.match(await result.innerText(), /manifest/i);
          }
          assert.deepEqual(requests, ['brief']);
          await packet.locator('[data-evidence-list="1"] [data-read-pin]').first().click();
          assert.equal(await page.locator('#read-panel .block.emphasis').first().innerText(), quote);
          await page.goBack();
          await page.locator('#read-panel').waitFor({ state: 'hidden' });
          const personal = archiveReading(db, {
            name: 'private.txt',
            bytes: Buffer.from('PrivateCanary manifest, owner only.'),
          });
          await page.locator('#sync').click();
          await packet.waitFor({ state: 'detached' });
          assert.equal(await shell.inputValue(), 'manifest');
          assert.match(await page.locator('.agent-body').innerText(), /library.*(changed|updated)/i);
          await page.locator('.entry[data-id="' + personal.id + '"]').click();
          await page.locator('[data-private-hint]').waitFor();
          await page.locator('[data-agent-tab="research"]').click();
          await page.locator('[name=goal]').fill('How to verify the manifest?');
          await page.locator('[data-brief]').click();
          const copy = page.locator('[data-copy-brief]');
          await copy.waitFor();
          assert.ok(await copy.isDisabled());
          const panel = await page.locator('[data-brief-result]').innerText();
          assert.match(panel, /manifest/i);
          assert.doesNotMatch(panel, /PrivateCanary/);
          await page.locator('.entry[data-id="' + doc.id + '"]').click();
          await page.waitForFunction(
            () => !document.querySelector<HTMLButtonElement>('[data-copy-brief]')?.disabled,
          );
          assert.ok(await copy.isEnabled());
          assert.deepEqual(requests, ['brief', 'brief']);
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

test('a large shelf keeps its ordering, keyboard boundaries, search and mobile place', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-window-'));
  const db = openVault(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  const server = createDesk(dir, true);
  try {
    let first = '';
    for (let i = 0; i < 257; i++) {
      const saved = await stage(db, {
        name: 'batch-' + i + '.md',
        title:
          i === 117
            ? 'Other QB-81790'
            : 'Record ' + i + (i % 2 ? '' : ' · 某个需要换行的非常长的标题'.repeat(3)),
        bytes: Buffer.from(
          'Workshop ' + i + '\n\n' + (i === 122 ? 'Target QB-8179.' : 'Check manifest. See Record 1.'),
        ),
      });
      if (i === 1) first = saved.id;
    }
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1360, height: 860 } });
    page.setDefaultTimeout(6500);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === base &&
      (r.request().method() === 'GET' ||
        (r.request().url().endsWith('/workbench/reading') &&
          ['list', 'previews'].includes(r.request().postDataJSON().op)))
        ? r.continue()
        : r.abort(),
    );
    await page.goto(base + '/#library');
    const list = page.locator('#entries');
    const row = (i: number) => list.locator('.entry[data-index="' + i + '"]');
    const selected = (i: number) => row(i).and(page.locator('.chosen')).waitFor();
    await selected(0);
    assert.ok((await list.locator('.entry').count()) < 100);
    await row(0).press('End');
    await selected(256);
    await row(256).press('ArrowUp');
    await selected(255);
    await row(255).press('Home');
    await selected(0);
    await row(23).press('ArrowDown');
    await selected(24);
    await row(24).press('ArrowUp');
    await selected(23);
    await list.evaluate((el) => (el.scrollTop = el.scrollHeight / 2));
    await row(128).waitFor();
    await page.setViewportSize({ width: 390, height: 812 });
    await row(128).click();
    await page.locator('#main.detail-open .panel-body').waitFor();
    const id = await row(128).getAttribute('data-id');
    await page.locator('#preview [data-do="back"]').click();
    await selected(128);
    assert.equal(await page.locator('.entry.chosen').getAttribute('data-id'), id);
    assert.ok(
      await row(128).evaluate(
        (el) =>
          el.getBoundingClientRect().top < window.innerHeight && el.getBoundingClientRect().bottom > 0,
      ),
    );
    await page.locator('#look').fill('QB-8179');
    await list.locator('.entry.chosen').filter({ hasText: 'QB-8179' }).waitFor();
    assert.equal(await list.locator('.entry').count(), 1);
    await page.setViewportSize({ width: 1360, height: 860 });
    await page.locator('#look').fill('Record 1');
    await list.locator('.entry.chosen[data-id="' + first + '"]').waitFor();
    await page.goto(base + '/#feed');
    await page.locator('#look').fill('');
    const lead = page.locator('.feed-post').first();
    await lead.waitFor();
    const latest = await lead.getAttribute('data-feed-id');
    assert.notEqual(latest, first);
    await page.locator('#look').fill('Record 1');
    await page.locator('.feed-query').waitFor();
    await lead.waitFor();
    assert.equal(await lead.getAttribute('data-feed-id'), first);
    await page.locator('.feed-query [data-do=clear]').click();
    await page.locator('.feed-query').waitFor({ state: 'detached' });
    await lead.waitFor();
    assert.equal(await lead.getAttribute('data-feed-id'), latest);
    assert.deepEqual(errors, []);
  } finally {
    server.close();
    server.closeAllConnections();
    await browser.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('working sources stay searchable, reversible filing leaves raw approval intact on desktop and mobile', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-filing-'));
  const db = openVault(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  const server = createDesk(dir, true);
  try {
    const add = (path: string, body: string) =>
      stage(db, {
        name: path.split('/').at(-1)!,
        bytes: Buffer.from(body),
        topics: ['Newsletter'],
        linked: { project: 'paper', path },
      });
    const draft = await add('Volume 3/Work logs/note.md', 'Record XY-4198 for the intermediate run.');
    const final = await add('Volume 3/release.md', 'Final instructions for the printer.');
    const original = preview(db, draft.id);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
    );
    const entry = (id: string) => page.locator('.entry[data-id="' + id + '"]');
    const click = (s: string) => page.locator(s).click();
    await page.goto(base + '/#feed');
    await page.locator('[data-feed-id="' + final.id + '"]').waitFor();
    assert.equal(await page.locator('[data-feed-id]').count(), 1);
    await click('[data-feed=fold]');
    await page.locator('[data-feed-id="' + draft.id + '"]').waitFor();
    await click('[data-feed=fold]');
    await page.locator('#look').fill('XY-4198');
    await page.locator('[data-feed-id="' + draft.id + '"]').waitFor();
    await page.locator('#look').fill('');
    await click('#navigation a[href="#library"]');
    await entry(final.id).waitFor();
    assert.equal(await entry(draft.id).count(), 0);
    await click('[data-file=folders]');
    await page.locator('[data-branch]').filter({ hasText: 'paper' }).click();
    await page.locator('[data-branch]').filter({ hasText: 'Newsletter' }).click();
    await click('[data-show]');
    await click('[data-file=view][data-view=working]');
    await entry(draft.id).click();
    await click('[data-file=edit]');
    await page.locator('[data-path-value]').fill('Newsletter/Archive');
    await click('#modal [data-view=read]');
    await page.locator('[data-file=undo]').waitFor();
    await click('[data-file=undo]');
    await entry(draft.id).waitFor();
    await click('[data-file=audit]');
    assert.match(await page.locator('.filing-dialog').innerText(), /No agent connected/);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 375, height: 750 });
    await entry(draft.id).click();
    await click('[data-file=edit]');
    await fits(page);
    assert.equal(
      await page.locator('[data-path-value]').inputValue(),
      'paper/Newsletter/Volume 3/Work logs',
    );
    assert.deepEqual(preview(db, draft.id), original);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('large flag batches allow exceptions and both sides of a conflict open at the source passage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-checks-'));
  const db = openVault(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  const server = createDesk(dir, true);
  try {
    for (const n of [13, 41]) {
      await stage(db, {
        name: 'count-' + n + '.md',
        topics: ['Counts'],
        bytes: Buffer.from('Inventory log\n\nThe same crate contains ' + n + ' tickets.'),
      });
    }
    const packet = auditPacket(db, dir)!;
    const quotes = packet.items.map((item) => item.sample.excerpts.find((p) => p.n === 2)!.text);
    saveAudit(db, dir, packet, {
      findings: quotes.map((quote, i) => ({
        document: i + 1,
        code: 'conflict',
        part: 2,
        quote,
        reason: 'Compare the recorded counts.',
        target: '',
        other: 2 - i,
        otherPart: 2,
        otherQuote: quotes[1 - i],
      })),
    });
    for (let i = 0; i < 202; i++) {
      const doc = await stage(db, {
        name: 'memo-' + i + '.md',
        topics: ['Memos'],
        bytes: Buffer.from('Trial memo number ' + i + '.'),
      });
      propose(db, doc.id, doc.token, { summary: 'A note to verify.' });
    }
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1300, height: 860 } });
    page.setDefaultTimeout(7500);
    const loc = (selector: string) => page.locator(selector);
    await page.goto('http://127.0.0.1:' + address.port + '/#library');
    await loc('[data-file=view][data-view=issues]').click();
    const groups = loc('[data-group=uncited]');
    assert.equal(await groups.count(), 2);
    await groups.nth(1).click();
    assert.equal(await loc('[data-file-pick]').count(), 2);
    await loc('[data-file-pick-all]').uncheck();
    const apply = loc('#modal [data-view=working]');
    assert.ok(await apply.isDisabled());
    await loc('[data-file-pick]').first().check();
    assert.equal(await loc('[data-file-picked]').innerText(), '1/2 selected');
    await apply.click();
    await loc('[data-file=undo]').waitFor();
    assert.equal(await loc('[data-view=working] small').innerText(), '1');
    assert.equal(await loc('[data-view=issues] small').innerText(), '203');
    await loc('[data-file=undo]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-view=issues] small')?.textContent === '204',
    );
    await loc('[data-file=group][data-group=conflict]').click();
    assert.equal(await loc('[data-file-pick]').count(), 2);
    await loc('[data-file-pick]').first().uncheck();
    await loc('[data-file-locate="' + packet.items[0].id + '"]').click();
    await loc('.entry.chosen[data-id="' + packet.items[0].id + '"]').waitFor();
    const links = loc('.file-note [data-file=read]');
    for (const i of [1, 0]) {
      await links.nth(i).click();
      assert.equal(await loc('#read-panel .block.emphasis').first().innerText(), quotes[i]);
      assert.ok(page.url().includes('#read/' + packet.items[i].id + '/text/2'));
      await page.goBack();
    }
    await loc('[data-file=group][data-group=conflict]').click();
    assert.equal(await loc('[data-file-picked]').innerText(), '1/2 selected');
    assert.equal(preview(db, packet.items[0].id).status, 'pending');
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
