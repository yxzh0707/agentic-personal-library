// Optional offline browser test. Run with node --test test/language.browser.ts.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, type Page } from 'playwright-core';
import { auditPacket, saveAudit } from '../src/audit.ts';
import { createDesk } from '../src/desk.ts';
import { groupingPacket, saveGroups, wikiGroups } from '../src/clusters.ts';
import { proposeExperience, decideExperience } from '../src/experience.ts';
import { attachReading } from '../src/reading-copy.ts';
import { archiveReading, openVault, preview, propose, stage } from '../src/storage.ts';

import { proposeStudy, studyPacket } from '../src/studies.ts';

test('Wiki use map filters the branch, links the basis for an assignment and restores local navigation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-use-')),
    db = openVault(dir, true);
  const server = createDesk(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  try {
    const add = (title: string, text: string, channel = 'Alpha') =>
      stage(db, {
        name: title + '.md',
        title,
        bytes: Buffer.from(text),
        topics: ['Video'],
        linked: { project: 'Studio', path: 'channels/' + channel + '/EP1/' + title + '.md' },
      });
    const first = await add('One', 'Optics and distance in the studio.');
    const second = await add('Two', 'Optics and perspective under natural light.');
    const batch = groupingPacket(db, dir)!;
    saveGroups(db, dir, batch, {
      groups: batch.items.map(({ sample }) => ({
        document: sample.document,
        part: 1,
        quote: sample.parts[0].text,
        theme: 'Optics',
        use: 'idea',
      })),
    });
    await add('Channel profile', 'Who watches this series?');
    await add('AGENTS', 'Instructions for this project');
    await add('Learning template', 'An outline for future lessons.', 'Alpha/wip');
    await add('Ideas', 'Unrelated idea from another channel.', 'Beta');
    archiveReading(db, { name: 'journal.md', bytes: Buffer.from('Private journal hidden from Wiki.') });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1370, height: 890 } });
    const errors: string[] = [],
      submitted: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (r.method() === 'POST') submitted.push(r.url());
    });
    page.setDefaultTimeout(5000);
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
    );
    await page.goto(base + '/#wiki/Video?view=graph');
    const filters = page.locator('.wiki-uses:visible').first();
    await filters.waitFor();
    assert.doesNotMatch(await filters.innerText(), /\p{Script=Han}/u);
    const list = page.locator('.glance-doc');
    assert.equal(await list.count(), 6);
    await filters.locator('[data-usage=method]').click();
    assert.equal(await list.count(), 1);
    await filters.locator('[data-toggle-work]').click();
    assert.equal(await list.count(), 0);
    await filters.locator('[data-manage-wiki=""]').click();
    assert.match(await page.locator('[data-group-scope]').innerText(), /\b0\b/);
    await page.keyboard.press('Escape');
    await filters.locator('[data-clear-wiki]').click();
    assert.equal(await list.count(), 6);
    await page.locator('.map-joint[data-topic=idea]').click();
    assert.equal(await list.count(), 3);
    const nodes = page.locator('.map-joint');
    assert.equal(await nodes.count(), 2);
    await page.locator('.map-joint[data-topic=rest]').click();
    assert.equal(await list.count(), 1);
    assert.match(await list.innerText(), /Ideas/);
    await nodes.filter({ hasText: 'Optics' }).click();
    assert.doesNotMatch(await filters.innerText(), /\p{Script=Han}/u);
    assert.equal(await list.count(), 2);
    await list.first().click();
    await page.locator('[data-group-origin]').click();
    await page.waitForURL(/part=1/);
    await page.locator('.flash-part').first().waitFor();
    assert.ok(page.url().includes(first.id) || page.url().includes(second.id));
    await page.goBack();
    await filters.waitFor();
    assert.equal(await list.count(), 2);
    await page.locator('[data-center]').click();
    assert.equal(await list.count(), 6);
    await filters.locator('[data-flip-usage]').click();
    assert.equal(await page.locator('.map-joint').count(), 1);
    await filters.locator('[data-flip-usage]').click();
    assert.ok(page.url().endsWith('?view=uses'));
    await page.reload();
    await page.locator('.map-joint[data-topic=idea]').waitFor();
    await fits(page);
    // Simulate a delivery by a separate workflow while the map is in
    // the background. Regroup on return without interrupting an open source.
    await page.locator('.map-joint[data-topic=idea]').click();
    await add('Another idea', 'A new concept from the studio.');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(() => document.querySelectorAll('.glance-doc').length === 4);
    assert.equal(await filters.locator('[data-usage=idea]').getAttribute('aria-pressed'), 'true');
    // A new channel context should expose both folders without inventing a subject.
    const contexts = page.locator('.map-joint[data-topic^="folder:"]');
    assert.equal(await contexts.count(), 2);
    await contexts.filter({ hasText: 'Alpha' }).click();
    assert.equal(await list.count(), 1);
    await list.first().click();
    await page.waitForURL(/source=/);
    const addressBefore = page.url();
    await add('Last idea', 'Third delivery unrelated to the selected source.');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    assert.equal(page.url(), addressBefore);
    await page.goBack();
    await filters.waitFor();
    await page.goto(base + '/#wiki/Video');
    const branch = page.locator('.branch-doc:visible');
    await branch.first().waitFor();
    await filters.locator('[data-usage=automation]').click();
    assert.equal(await branch.count(), 1);
    assert.match(await branch.innerText(), /AGENTS/);
    await page.setViewportSize({ width: 370, height: 780 });
    await filters.locator('[data-usage=idea]').click();
    await filters.locator('[data-narrow=wikiTheme]').selectOption({ index: 1 });
    assert.equal(await branch.count(), 2);
    await fits(page);
    await filters.locator('[data-manage-wiki=reset]').click();
    const modal = page.locator('#modal');
    await modal.locator('[data-start-group]').waitFor();
    assert.doesNotMatch(await modal.innerText(), /\p{Script=Han}/u);
    assert.equal(await modal.locator('[data-file-pick]').count(), 2);
    assert.equal(await modal.locator('[data-file-pick]:checked').count(), 0);
    assert.equal(await modal.locator('[data-proof]').count(), 2);
    assert.ok(await modal.locator('[data-start-group]').isDisabled());
    assert.match(await modal.innerText(), /Local .* → Agent /);
    await modal.locator('[data-file-pick-all]').check();
    await modal.locator('[data-start-group]').click();
    await modal.waitFor({ state: 'hidden' });
    assert.equal(wikiGroups(db, dir).filter((g) => g.agent).length, 0);
    assert.deepEqual(preview(db, first.id).content.topics, ['Video']);
    await page.setViewportSize({ width: 1370, height: 890 });
    await filters.locator('[data-manage-wiki=reset]').waitFor({ state: 'hidden' });
    await filters.locator('[data-usage=automation]').click();
    assert.equal(await branch.count(), 1);
    await page.locator('.agent-launch:visible').first().click();
    const composer = page.locator('#agent-question');
    await composer.fill('wiki organize');
    await composer.press('Enter');
    await modal.waitFor();
    assert.match(await modal.locator('[data-group-scope]').innerText(), /\b1\b/);
    assert.doesNotMatch(await modal.innerText(), /Private journal|\p{Script=Han}/u);
    assert.equal(await modal.locator('[data-start-group]').count(), 0);
    assert.equal(page.context().pages().length, 1);
    assert.equal(submitted.length, 1);
    assert.ok(submitted[0].endsWith('/workbench/filing'));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Wiki updates show only verifiable old references, remain in the desk, and change no decisions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'study-updates-'));
  const db = openVault(dir, true);
  const server = createDesk(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  try {
    const topic = 'Operations/Packing';
    const add = (title: string, text: string) =>
      stage(db, { name: title + '.txt', title, bytes: Buffer.from(text), topics: [topic] });
    const old = await add('First report', 'Only large boxes have labels.');
    proposeStudy(db, dir, topic, studyPacket(db, dir, topic).token, {
      intro: 'Check the packaging before printing.',
      sections: [{ heading: 'Labels', body: 'PriorTextCompareOnly', refs: ['S1#1'] }],
    });
    const added = await add('New log', 'Small boxes now have labels as well.');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1370, height: 890 } });
    const errors: string[] = [],
      submitted: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (r.method() === 'POST') submitted.push(r.url());
    });
    page.setDefaultTimeout(4500);
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
    );
    // A same-page visit with a query string must still return to the
    // exact study after following an original passage.
    await page.goto(base + '/?from=bookmark#study');
    await page.locator('.study-filter [href="#study?updates"]').click();
    const rows = page.locator('.study-entry');
    await rows.locator('.edition-link').first().waitFor();
    assert.equal(await rows.count(), 1);
    await rows.locator('a').first().click();
    await page.locator('.study-delta').waitFor();
    assert.match(await page.locator('.study-article').innerText(), /PriorTextCompareOnly/);
    assert.doesNotMatch(await page.locator('.study').innerText(), /\p{Script=Han}/u);
    assert.equal(await page.locator('.study [data-decision][data-type="study"], #study-save').count(), 0);
    assert.equal(await page.locator('.study-sources [data-source-id]').count(), 1);
    assert.equal(
      await page
        .locator('.study-delta-row')
        .innerText()
        .then((s) => s.includes('New log')),
      true,
    );
    await fits(page);
    await page.locator('.study-delta-row').first().click();
    await page.locator('#read-panel').waitFor();
    assert.ok(page.url().includes(added.id));
    await page.goBack();
    await page.locator('#read-panel').waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 350, height: 780 });
    await fits(page);
    assert.equal(page.context().pages().length, 1);
    propose(db, old.id, old.token, { brief: 'Changed annotation' });
    await page.reload();
    await page.locator('.study-delta').waitFor();
    assert.doesNotMatch(await page.locator('.study').innerText(), /PriorTextCompareOnly/);
    assert.equal(await page.locator('.study-delta-row').count(), 2);
    await fits(page);
    await page.locator('.study a[href="#study?updates"]').click();
    await page.locator('.study-filter [aria-current][href="#study?updates"]').waitFor();
    await fits(page);
    assert.deepEqual(errors, []);
    assert.equal(submitted.length, 0);
    await page.setViewportSize({ width: 1380, height: 880 });
    await page.locator('.agent-launch:visible').first().click();
    const composer = page.locator('#agent-question');
    await composer.fill('Hold this thought');
    await page.locator('[data-check-wiki]').click();
    const changes = page.locator('.wiki-check');
    await changes.locator('[data-open-study]').waitFor();
    assert.equal(await composer.inputValue(), 'Hold this thought');
    assert.doesNotMatch(await changes.innerText(), /PriorTextCompareOnly|\p{Script=Han}/u);
    await composer.fill('wiki lint');
    await composer.press('Enter');
    await changes.nth(1).waitFor();
    assert.equal(await composer.inputValue(), '');
    await changes.nth(1).locator('[data-open-study]').click();
    await page.locator('.study-delta').waitFor();
    assert.equal(submitted.length, 2);
    assert.ok(submitted.every((url) => url.endsWith('/workbench/action')));
    assert.deepEqual(errors, []);
    assert.equal(db.prepare('SELECT count(*) n FROM studies').get()?.n, 1);
    proposeStudy(db, dir, topic, studyPacket(db, dir, topic).token, {
      intro: 'Check both types of boxes.',
      sections: [{ heading: 'Current labels', body: 'Large and small boxes', refs: ['S1#1', 'S2#1'] }],
    });
    const latest = await add('Shipping log', 'Check the carrier on each box.');
    const packet = studyPacket(db, dir, topic);
    const refs = [...packet.documents]
      .sort((a, b) => Number(a.id === latest.id) - Number(b.id === latest.id))
      .map((d) => d.key + '#1');
    proposeStudy(db, dir, topic, packet.token, {
      intro: 'Check both types of boxes and their destination.',
      sections: [{ heading: 'Current labels', body: 'Large and small boxes must name the carrier.', refs }],
    });
    await page.reload();
    const revision = page.locator('.study-revision');
    await revision.waitFor();
    assert.doesNotMatch(await revision.innerText(), /\p{Script=Han}/u);
    await revision.locator('.study-delta-row').click();
    await page.waitForURL(/part=1/);
    await page.locator('.proof[data-changed][aria-expanded="true"]').waitFor();
    assert.equal(await page.locator('#proof-view h3').innerText(), 'Shipping log');
    const next = 'Operations/Audio';
    for (const gap of [3, 5])
      await stage(db, {
        name: 'sound-' + gap + '.md',
        topics: [next],
        linked: { project: 'Studio', path: 'audio/' + gap + '.md' },
        bytes: Buffer.from('Minimum gap between confirmation cues: ' + gap + ' seconds.'),
      });
    proposeStudy(db, dir, next, studyPacket(db, dir, next).token, {
      intro: 'Compare the two requirements.',
      sections: [{ heading: 'Timing', body: 'Establish which rule applies.', refs: ['S1#1', 'S2#1'] }],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/?from=review#study/' + encodeURIComponent(next));
    const links = page.locator('.study-pair a');
    await links.first().waitFor();
    assert.equal(await links.count(), 2);
    const values = await links.allInnerTexts();
    assert.match(values.join(' '), /3 seconds/);
    assert.match(values.join(' '), /5 seconds/);
    await fits(page);
    await links.nth(1).click();
    await page.locator('#read-panel .emphasis').waitFor();
    assert.match(await page.locator('#read-panel .emphasis').first().innerText(), /confirmation cues/);
    await page.goBack();
    await links.first().waitFor();
    await page.goto(base + '/?assistant=ask#library');
    const scope = page.locator('[data-agent-scope]').first();
    await scope.selectOption(JSON.stringify({ project: 'Studio' }));
    await page
      .locator('#agent-question')
      .fill('What minimum gap applies between confirmation cues? Who signs the shipping manifest?');
    await page.locator('[data-inspect-evidence]').click();
    await page.locator('.brief-view [data-note="question_gaps"]').waitFor();
    assert.equal(await page.locator('.brief-view .passage-lead.gap').count(), 1);
    assert.equal(await page.locator('.brief-view .agent-comparison button').count(), 2);
    const raw = page.locator('.brief-view .passage-lead [data-read-pin]').first();
    assert.equal(await raw.isVisible(), true);
    assert.equal(await page.locator('.brief-view .passage-lead.gap details[open]').count(), 0);
    const lead = page.locator('.brief-view .passage-lead summary').first();
    await lead.click();
    await raw.waitFor({ state: 'hidden' });
    await lead.click();
    await raw.waitFor();
    await fits(page);
    const compose = page.locator('#agent-question');
    await compose.fill('An unsent question');
    const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/agent'));
    await page.locator('.brief-view .passage-lead.gap [data-search-question]').click();
    const request = (await sent).postDataJSON();
    assert.equal(request.op, 'brief');
    assert.equal(request.question, 'Who signs the shipping manifest');
    assert.deepEqual(request.scope, { project: 'Studio' });
    await page.locator('.brief-view').nth(1).waitFor();
    assert.equal(await compose.inputValue(), 'An unsent question');
    assert.equal(await page.locator('.brief-view .passage-lead').count(), 2);
    await fits(page);
    await raw.click();
    await page.locator('#read-panel .emphasis').waitFor();
    assert.equal(page.context().pages().length, 1);
    assert.equal(db.prepare("SELECT count(*) n FROM studies WHERE state='approved'").get()?.n, 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one-at-a-time lesson review stays local and leaves sibling decisions alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lesson-focus-'));
  const db = openVault(dir, true);
  const server = createDesk(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  try {
    const imported = await stage(db, {
      name: 'last-task.md',
      title: 'Packaging log',
      bytes: Buffer.from('A proof was checked against the revised label.'),
      linked: { project: 'dispatch', path: 'Shift 4/Work logs/last-task.md' },
    });
    const quote = 'Finish the previous handoff before exporting a new package.';
    const source = await stage(db, { name: 'handover.txt', title: 'Handoff', bytes: Buffer.from(quote) });
    const second = await stage(db, {
      name: 'audit.txt',
      title: 'Audit log',
      bytes: Buffer.from('Proof of delivery'),
    });
    for (const [name, d, text] of [
      ['A', source, quote],
      ['B', source, quote],
      ['C', second, 'Proof of delivery'],
    ] as const) {
      proposeExperience(db, {
        title: 'Dispatch ' + name,
        when: 'Before handover',
        topics: ['Operations/Handoffs'],
        action: 'Read the checklist first.',
        result: 'One export recorded.',
        exception: 'Pending signature',
        refs: [{ id: d.id, revision: preview(db, d.id).revision, part: 1, quote: text }],
      });
    }
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 930 } });
    page.setDefaultTimeout(5300);
    const errors: string[] = [],
      writes: string[] = [],
      model: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/workbench/review-confirm')) writes.push(r.url());
      if (r.method() === 'POST' && r.url().endsWith('/workbench/agent')) model.push(r.postDataJSON().op);
    });
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
    );
    await page.goto(base + '/#pending');
    await page.locator('.review-help').waitFor();
    assert.equal(await page.locator('#navigation [href="#pending"] small').count(), 0);
    await page.locator('[data-agent="lessons"]').first().click();
    const card = page.locator('.lesson-pick article');
    const box = page.locator('.lesson-filter input');
    const submit = async (q: string) => {
      await box.fill(q);
      await box.press('Enter');
    };
    await card.waitFor();
    await fits(page);
    assert.ok((await page.locator('.lesson-progress').innerText()).includes('/ 2'));
    await page.locator('[data-pause-review]').click();
    await page.locator('.lesson-done [data-review-part]').click();
    await card.waitFor();
    assert.equal(writes.length, 0);
    await submit('no-match-9174');
    await page.locator('[data-review-clear]').click();
    await card.waitFor();
    await submit('dispatch A');
    await page.locator('.lesson-pick h3', { hasText: 'Dispatch A' }).waitFor();
    await card.locator('summary').click();
    assert.equal(await card.locator('blockquote').innerText(), quote);
    const approve = card.locator('[data-decision=approve]');
    await approve.click();
    await page.locator('.decision-dialog footer [data-cancel]').click();
    assert.equal(writes.length, 0);
    await approve.click();
    await page.locator('.decision-dialog [data-confirm]').click();
    await page.locator('.lesson-done [data-review-part]').waitFor();
    assert.equal(writes.length, 1);
    assert.equal(db.prepare("select count(*) n from experiences where status='pending'").get()?.n, 2);
    assert.equal(db.prepare("select count(*) n from experiences where status='approved'").get()?.n, 1);
    await page.locator('.lesson-done [data-review-part]').click();
    await page.locator('[data-review-clear]').click();
    await card.waitFor();
    await page.locator('.lesson-pick nav [data-review-part]').first().click();
    await card.waitFor();
    assert.equal(writes.length, 1);
    await page.locator('[data-agent-tab=ask]').click();
    await page.locator('#agent-question').fill('Unsent text');
    await page.locator('[data-agent-tab=lessons]').click();
    await page.locator('[data-agent-tab=ask]').click();
    assert.equal(await page.locator('#agent-question').inputValue(), 'Unsent text');
    await page.locator('#agent-question').fill('审经验 Dispatch B');
    await page.locator('#agent-form button[type=submit]').click();
    await page.locator('.lesson-pick h3', { hasText: 'Dispatch B' }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/?assistant=lessons#experience');
    await card.waitFor();
    await fits(page);
    await settings(page, 'en', 'auto', true);
    await page.goto(base + '/?assistant=lessons#pending');
    await card.waitFor();
    assert.doesNotMatch(await page.locator('[data-lesson-review]').innerText(), /\p{Script=Han}/u);
    await fits(page);
    await page.locator('[data-agent-tab=ask]').click();
    await page.locator('[data-project-tools]').click();
    await page.locator('[data-task="project/dispatch"]').click();
    const work = page.locator('[data-work-folders]');
    await work.locator('summary').click();
    assert.doesNotMatch(await work.innerText(), /\p{Script=Han}/u);
    await work.locator('[data-task="shelf/0"]').click();
    const log = page.locator('[data-task="read/' + imported.id + '"]');
    await log.waitFor();
    await page.locator('[data-task=shelf-back]').click();
    await work.locator('[data-task="shelf/0"]').click();
    await log.click();
    assert.equal(page.context().pages().length, 1);
    await page
      .getByText('A proof was checked against the revised label.', { exact: false })
      .first()
      .waitFor();
    assert.deepEqual(writes.length, 1);
    assert.deepEqual(
      model.filter((op) => !['list', 'poll', 'overview'].includes(op)),
      [],
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    if (server.listening) {
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    }
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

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

test('folder map disambiguates projects and a filtered question stays on the selected versions while reading', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-folders-')),
    db = openVault(dir, true);
  const server = createDesk(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  try {
    const file = (project: string, name: string, body: string, folder = 'Studio') =>
      stage(db, {
        name,
        bytes: Buffer.from(body),
        topics: ['Design'],
        linked: { project, path: 'tasks/' + folder + '/' + name },
      });
    await file('Alpha', 'Lens.md', '# Lens\n\nUse glass for the optics.');
    await file('Alpha', 'template.md', '# Notes\n\nCalibrate the aperture to the daylight.');
    await file('Beta', 'Lens.md', '# Lens\n\nAnotherStudio different optics.');
    for (const name of ['Kitchen', 'Garden', 'Office'])
      await file('Alpha', name + '.md', 'Different context ' + name, name);
    archiveReading(db, {
      name: 'reading.txt',
      bytes: Buffer.from('HiddenReading, never part of the topic.'),
    });
    const visible = wikiGroups(db, dir).filter((g) => g.project === 'Alpha' && g.folder === 'tasks/Studio');
    const versions = visible.map((g) => g.sourceVersion).sort();
    assert.equal(versions.length, 2);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        locale: mobile ? 'zh-CN' : 'en-US',
        viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 892 },
      });
      const errors: string[] = [],
        ops: { op: string; scope: { selection: string[] } }[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', (r) => {
        const request = r.request();
        if (new URL(request.url()).origin !== base) return r.abort();
        if (request.method() === 'POST') ops.push(request.postDataJSON());
        return r.continue();
      });
      page.setDefaultTimeout(6000);
      await page.goto(base + '/#wiki/Design?view=folders');
      const nodes = page.locator('.map-joint').filter({ hasText: 'Studio' });
      await nodes.first().waitFor();
      const parents = nodes.locator('[data-context] small:visible');
      assert.deepEqual((await parents.allTextContents()).sort(), ['Alpha', 'Beta']);
      await nodes.filter({ hasText: 'Alpha' }).click();
      const ask = page.locator('[data-ask-visible]:visible').first();
      assert.match(await ask.innerText(), /2/);
      assert.equal(await page.locator('.glance-doc').count(), 2);
      const folders = page.locator('[data-narrow="wikiTheme"]:visible').first();
      const pinned = await folders.inputValue();
      assert.ok(pinned);
      await page.locator('[data-usage="method"]:visible').first().click();
      assert.equal(await folders.inputValue(), pinned);
      assert.match(await ask.innerText(), /1/);
      assert.equal(await page.locator('.glance-doc').count(), 1);
      await page.locator('[data-usage=""]:visible').first().click();
      assert.equal(await folders.inputValue(), pinned);
      assert.match(await ask.innerText(), /2/);
      await ask.click();
      const range = page.locator('[data-agent-scope]');
      assert.deepEqual(JSON.parse(await range.inputValue()), { selection: versions });
      const inspect = page.locator('.agent-selection');
      await inspect.locator('summary').click();
      const selected = inspect.locator('[data-read-pin]');
      assert.equal(await selected.count(), 2);
      assert.match(await inspect.innerText(), mobile ? /可能是模板/ : /Possible template/);
      assert.deepEqual(
        new Set(await selected.evaluateAll((els) => els.map((el) => el.getAttribute('data-read-pin')))),
        new Set(visible.map((r) => r.id)),
      );
      await inspect.locator('summary').click();
      await page.locator('#agent-question').fill('Summarize the sources');
      await page.locator('[data-inspect-evidence]').click();
      const packet = page.locator('.brief-view').first();
      await packet.waitFor();
      assert.doesNotMatch((await packet.textContent()) || '', /AnotherStudio|HiddenReading/);
      assert.equal(await packet.locator('[data-evidence-list="0"] [data-read-pin]').count(), 2);
      assert.match(
        await packet.locator('[data-note="template_hint"]').innerText(),
        mobile ? /实际执行记录/ : /work record/,
      );
      const first = packet.locator('[data-evidence-list="0"] [data-read-pin]').first();
      const quote = await packet.locator('[data-evidence-list="0"] blockquote').first().innerText();
      await first.click();
      assert.equal(await page.locator('.flash-part:visible').first().innerText(), quote);
      assert.deepEqual(JSON.parse(await range.inputValue()), { selection: versions });
      assert.equal(page.context().pages().length, 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.deepEqual(
        ops.map((r) => r.op),
        ['brief'],
      );
      assert.deepEqual(ops[0].scope, { selection: versions });
      await page.goto(base + '/#wiki/Design?view=folders');
      const template = page.locator('.glance-doc:visible').filter({ hasText: 'Notes' }).first();
      await template.click();
      const reason = page.locator('.local-purpose[data-basis="filename"]');
      await reason.locator('summary').click();
      assert.match(await reason.innerText(), /template.md/);
      assert.match(await reason.innerText(), mobile ? /这份资料可能是模板/ : /Possible template/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('filter revised originals, open both editions in place and refuse stale pages', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-editions-'));
  const db = openVault(dir, true);
  const server = createDesk(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  try {
    const add = (path: string, version: string) =>
      stage(db, {
        name: path,
        bytes: Buffer.from(
          [
            '# Light check',
            ...Array.from({ length: 7 }, (_, i) => version + ' stop ' + i + ' <b>raw</b>'),
            'Done',
          ].join('\n\n'),
        ),
        topics: ['Lighting'],
        linked: { project: 'Hall', path: 'channels/Hall/EP3/' + path },
      });
    const old = await add('rig.md', 'First');
    await add('misc.md', 'Unrelated');
    const current = await add('rig.md', 'Second');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        locale: mobile ? 'zh-CN' : 'en-US',
        viewport: mobile ? { width: 350, height: 816 } : { width: 1390, height: 890 },
      });
      page.setDefaultTimeout(5000);
      const errors: string[] = [],
        requests: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      page.on('request', (r) => {
        if (r.url().includes('?changes=')) requests.push(r.url());
      });
      await page.route('**/*', (r) =>
        new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
      );
      await page.goto(base + '/#wiki/Lighting?view=folders');
      const filter = page.locator('[data-toggle-editions]:visible').first();
      await filter.waitFor();
      assert.match(await filter.innerText(), mobile ? /只看换版/ : /Revised only/);
      await filter.click();
      assert.equal(await page.locator('.glance-doc').count(), 1);
      assert.match(await page.locator('[data-ask-visible]:visible').first().innerText(), /1/);
      const doc = page.locator('.glance-doc').first();
      assert.equal(await doc.getAttribute('data-atlas-source'), current.id);
      await doc.click();
      const panel = page.locator('.atlas-scroll library-editions:visible').first();
      await panel.waitFor();
      assert.equal(requests.length, 0);
      await panel.locator('summary').click();
      const part = panel.locator('.edition-part');
      await part.first().waitFor();
      assert.equal(await part.count(), 8);
      assert.equal(await part.locator('b').count(), 0);
      assert.equal(await part.first().locator('mark').innerText(), 'First');
      assert.equal(await part.first().locator('span').innerText(), 'First stop 0 <b>raw</b>');
      assert.match(await panel.innerText(), mobile ? /仅见于上版/ : /Earlier only/);
      if (!mobile) assert.doesNotMatch(await panel.innerText(), /\p{Script=Han}/u);
      await fits(page);
      assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      await panel.locator('button').click();
      await part.nth(13).waitFor();
      assert.match(await part.last().innerText(), /Second stop 6/);
      assert.equal(requests.length, 2);
      await part.nth(6).click();
      await page.locator('#read-panel .emphasis').first().waitFor();
      assert.match(await page.locator('#read-panel .emphasis').first().innerText(), /First stop 6/);
      assert.ok(page.url().includes(old.id + '/text/8'));
      await page.goBack();
      await page.locator('#read-panel').waitFor({ state: 'hidden' });
      await panel.waitFor();
      await fits(page);
      if (mobile) {
        if (!(await panel.locator('details[open]').count())) await panel.locator('summary').click();
        await part.first().waitFor();
        await panel.locator('summary').click();
        await part.first().waitFor({ state: 'detached' });
        await panel.locator('summary').click();
        await panel.locator('button').waitFor();
        await add('rig.md', 'Replacement');
        await panel.locator('button').click();
        await panel.getByText(/请刷新后重试/).waitFor();
        assert.equal(await part.count(), 0);
      }
      assert.equal(page.context().pages().length, 1);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('connected desk offers a small scoped selection, previews batches and sends only checked revisions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-priority-'));
  const db = openVault(dir, true);
  let stop: (() => Promise<void>) | undefined;
  t.after(async () => {
    await stop?.();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const add = (name: string, path: string, text: string) =>
    stage(db, {
      name: name + '.md',
      title: name,
      bytes: Buffer.from(text),
      topics: ['Studio'],
      linked: { project: 'Workshop', path: 'channels/' + path + '/' + name + '.md' },
    });
  for (let n = 0; n < 9; n++) await add('Field ' + n, 'One/EP2', 'Lens angle ' + n + ' is worth trying.');
  await add('Room', 'Two/EP2', 'Lens distance in a small space.');
  await add('Script', 'One/EP2', 'Do not select this clearly labelled source.');
  await add('Temp', 'Two/EP2/wip', 'Do not select working files.');
  await add(
    'Asset 12',
    'One/EP2',
    '---\nname: camera-planner\ndescription: Do not select metadata\n---\n\n# Video script\n\nLens instructions for a crew.',
  );
  await add(
    'Asset 13',
    'One/EP2',
    '# Review\n\nPlace: ____\nOperator: ____\nDate: ____\nDo not select an empty form.',
  );
  archiveReading(db, { name: 'journal.md', bytes: Buffer.from('Do not select private copies.') });
  const file = join(dir, 'adapter.mjs');
  writeFileSync(
    file,
    [
      '#!/usr/bin/env node',
      "import { readFileSync } from 'node:fs';",
      "const req=JSON.parse(readFileSync(0,'utf8'));",
      "if(req.task!=='grouping'||req.web||req.prompt.includes('Do not select'))process.exit(1);",
      "const rows=JSON.parse(req.prompt.split('\\n').at(-1));",
      "const groups=rows.map(({document,parts})=>({document,use:'idea',theme:'Lens',part:parts[0].n,quote:parts[0].text}));",
      "console.log(JSON.stringify({type:'result',data:{groups}}));",
    ].join('\n'),
    { mode: 0o700 },
  );
  const proc = spawn(join(import.meta.dirname, '../library'), ['workbench', '--on-demand', '--port', '0'], {
    env: { PATH: process.env.PATH, HOME: dir, LIBRARY_HOME: dir, LIBRARY_AGENT: file },
  });
  const exit = once(proc, 'exit');
  stop = async () => {
    if (proc.exitCode === null) proc.kill('SIGTERM');
    await exit;
  };
  const url = await Promise.race([
    once(proc.stdout, 'data', { signal: AbortSignal.timeout(20000) }).then(
      ([b]) => String(b).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0],
    ),
    exit.then(() => undefined),
  ]);
  assert.ok(url);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 370, height: 780 } });
  page.setDefaultTimeout(12000);
  const errors: string[] = [],
    sent: string[][] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/workbench/agent')) {
      const job = r.postDataJSON();
      if (job.op === 'start') sent.push(job.items.map((v: { id: string }) => v.id));
    }
  });
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === url ? r.continue() : r.abort()));
  await page.goto(url + '/#wiki/Studio');
  const open = page.locator('.wiki-uses:visible [data-manage-wiki=""]').first();
  await open.click();
  const win = page.locator('#modal'),
    checked = win.locator('[data-file-pick]:checked');
  await win.locator('[data-group-count]').waitFor();
  assert.equal(await win.locator('[data-file-pick]').count(), 14);
  assert.equal(await checked.count(), 11);
  assert.equal(
    await win
      .locator('.file-choice')
      .filter({ hasText: 'Check title against use' })
      .locator('input')
      .isChecked(),
    true,
  );
  assert.doesNotMatch(await win.innerText(), /Do not select/);
  assert.match(await win.locator('[data-group-count]').innerText(), /3\D+0/);
  await win.locator('.group-policy summary').click();
  assert.doesNotMatch(await win.innerText(), /journal|\p{Script=Han}/u);
  await win.locator('.group-policy summary').click();
  await fits(page);
  assert.ok(await win.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
  await win.locator('[data-file-pick-all]').click();
  assert.equal(await checked.count(), 14);
  await win.locator('[data-limit=work]').click();
  assert.equal(await checked.count(), 13);
  await win.locator('.file-choice').filter({ hasText: 'Field 2' }).locator('input').uncheck();
  await win.locator('[data-limit=unknown]').click();
  assert.equal(await checked.count(), 9);
  assert.match(await win.locator('[data-group-count]').innerText(), /2\D+0/);
  assert.equal(sent.length, 0);
  await win.locator('[data-start-group]').click();
  await page.locator('.wiki-uses:visible [data-manage-wiki=reset]').first().waitFor();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].length, 9);
  const done = wikiGroups(db, dir).filter((v) => v.agent);
  assert.deepEqual(done.map((v) => v.id).sort(), sent[0].sort());
  assert.equal(done.filter((v) => v.theme === 'Lens').length, 8);
  assert.equal(wikiGroups(db, dir).filter((v) => v.suggested).length, 2);
  await open.click();
  await win.locator('[data-group-count]').waitFor();
  assert.equal(await checked.count(), 0);
  assert.ok(await win.locator('[data-start-group]').isDisabled());
  assert.equal(page.context().pages().length, 1);
  assert.deepEqual(errors, []);
});

test('subject map links different purposes and keeps assistant selection inside one channel and episode', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-subject-'));
  const db = openVault(dir, true),
    server = createDesk(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  try {
    const add = (episode: string, kind: string, subject = 'Daylight') =>
      stage(db, {
        name: kind + '.md',
        title: subject + ': ' + kind,
        bytes: Buffer.from('Light source for ' + kind + ' in ' + episode),
        topics: ['Studio'],
        linked: { project: 'Workshop', path: 'channels/One/' + episode + '/' + kind + '.md' },
      });
    const a = await add('EP1', 'ideas'),
      b = await add('EP1', 'script');
    await add('EP1', 'feedback', 'Other');
    await add('EP1/wip', 'work log');
    await add('EP2', 'ideas');
    await add('EP2', 'feedback');
    await add('EP3', 'script');
    const selected = wikiGroups(db, dir).filter((d) => [a.id, b.id].includes(d.id));
    const ids = selected.map((r) => r.sourceVersion).sort();
    assert.ok(selected[0].subjectKey);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const origin = 'http://127.0.0.1:' + address.port;
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        locale: mobile ? 'zh-CN' : 'en-US',
        viewport: mobile ? { width: 365, height: 810 } : { width: 1410, height: 890 },
      });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', (r) =>
        new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
      );
      page.setDefaultTimeout(6000);
      await page.goto(origin + '/#wiki/Studio?view=' + (mobile ? 'subjects' : 'uses'));
      const controls = page.locator('.wiki-uses:visible').first();
      await controls.waitFor();
      if (!mobile) await controls.locator('[data-axis=subject]').click();
      assert.equal(await controls.locator('[data-axis=subject]').getAttribute('aria-pressed'), 'true');
      const nodes = page.locator('.map-joint').filter({ hasText: 'Daylight' });
      await nodes.first().waitFor();
      assert.equal(await nodes.count(), 2);
      assert.equal(await page.locator('.glance-doc').count(), 5);
      await nodes.filter({ hasText: 'EP1' }).click();
      assert.equal(await page.locator('.glance-doc').count(), 3);
      assert.match(await controls.locator('.usage-foot').first().innerText(), /2[^0-9]+1/);
      await controls.locator('[data-toggle-work]').click();
      const picker = controls.locator('[data-narrow=wikiTheme]');
      assert.equal(await picker.inputValue(), selected[0].subjectKey);
      assert.equal(await page.locator('.glance-doc').count(), 2);
      await controls.locator('[data-usage=idea]').click();
      assert.equal(await page.locator('.glance-doc').count(), 1);
      assert.equal(await picker.inputValue(), selected[0].subjectKey);
      await controls.locator('[data-usage=""]').click();
      assert.equal(await page.locator('.glance-doc').count(), 2);
      await fits(page);
      await page.locator('[data-ask-visible]:visible').first().click();
      const range = page.locator('[data-agent-scope]');
      assert.deepEqual(JSON.parse(await range.inputValue()), { selection: ids });
      assert.deepEqual(errors, []);
      assert.equal(page.context().pages().length, 1);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('owners inspect disagreements before opt-in resets and can undo one use correction without the agent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-correction-')),
    db = openVault(dir, true);
  const server = createDesk(dir, true);
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
  try {
    const add = async (name: string, text: string) =>
      stage(db, {
        name: name + '.md',
        title: name,
        bytes: Buffer.from(text),
        topics: ['Studio'],
        linked: { project: 'Channel', path: 'channels/Alpha/EP3/' + name + '.md' },
      });
    await add('Journal', 'Observe the lighting near the window.');
    const focus = await add('Camera script', 'Use a camera profile only for reference.');
    await add('Other note', 'A separate piece about location sound.');
    const batch = groupingPacket(db, dir)!;
    saveGroups(db, dir, batch, {
      groups: batch.items.map(({ sample }) => ({
        document: sample.document,
        part: 1,
        quote: sample.parts[0].text,
        theme: '',
        use: 'research',
      })),
    });
    const state = () => wikiGroups(db, dir).find((d) => d.id === focus.id)!;
    const version = state().sourceVersion;
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        locale: mobile ? 'zh-CN' : 'en-US',
        viewport: mobile ? { width: 350, height: 720 } : { width: 1360, height: 860 },
      });
      page.setDefaultTimeout(5500);
      const errors: string[] = [],
        writes: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('request', (r) => {
        if (r.method() === 'POST') writes.push(r.url());
      });
      await page.route('**/*', (r) =>
        new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
      );
      const start = base + '/#wiki/Studio';
      await page.goto(start);
      const modal = page.locator('#modal'),
        check = page.locator('[data-manage-wiki=reset]:visible').first();
      await check.click();
      assert.match(await modal.locator('.file-candidate').first().innerText(), /Camera script/);
      assert.equal(await modal.locator('[data-file-pick]:checked').count(), 0);
      assert.equal(await modal.locator('[data-proof]').count(), 3);
      const diff = modal.locator('[data-only-differences]');
      await diff.click();
      assert.equal(await modal.locator('[data-proof]').count(), 1);
      assert.match(await modal.locator('.file-candidate').innerText(), /Camera script/);
      assert.equal(await modal.locator('[data-file-pick]:checked').count(), 0);
      assert.match(await modal.locator('.group-place').innerText(), /Alpha/);
      await diff.click();
      assert.equal(await modal.locator('[data-proof]').count(), 3);
      assert.ok(await modal.locator('[data-start-group]').isDisabled());
      if (!mobile) assert.doesNotMatch(await modal.innerText(), /\p{Script=Han}/u);
      await modal.locator('[data-proof]').first().click();
      await modal.waitFor({ state: 'hidden' });
      await page.waitForURL((url) => url.href.includes(focus.id));
      assert.equal(writes.length, 0);
      await page.locator('.flash-part:visible').first().waitFor();
      const change = page.locator('.wiki-purpose [data-file=use]:visible').first();
      await change.click();
      const pick = modal.locator('[data-choose-use]'),
        save = modal.locator('[data-save-use]');
      assert.ok(await save.isDisabled());
      await pick.selectOption('method');
      if (!mobile) assert.doesNotMatch(await modal.innerText(), /\p{Script=Han}/u);
      assert.ok(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      await save.click();
      await modal.waitFor({ state: 'hidden' });
      await page.locator('.local-purpose[data-basis=owner]:visible').first().waitFor();
      assert.equal(state().use, 'method');
      assert.equal(state().agent, false);
      assert.equal(state().waiting, false);
      assert.equal(state().sourceVersion, version);
      await page.reload();
      await change.click();
      assert.equal(await pick.inputValue(), 'method');
      await pick.selectOption('');
      await save.click();
      await modal.waitFor({ state: 'hidden' });
      await page.locator('[data-group-origin]:visible').first().waitFor();
      assert.equal(state().sourceVersion, version);
      assert.equal(state().use, 'research');
      assert.equal(state().agent, true);
      assert.deepEqual(writes, [base + '/api/workbench/filing', base + '/api/workbench/filing']);
      assert.equal(page.context().pages().length, 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
