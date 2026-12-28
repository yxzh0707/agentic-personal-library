// Interactive demo for a human operator. Only the CLI and public client are
// used. There is deliberately no option to select an existing vault.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { connectLibrary } from './library-client.mjs';

const command = join(import.meta.dirname, '..', 'library');
const zh = process.env.LIBRARY_LANG !== 'en';
const say = (a, b) => (zh ? a : b);

async function run(root) {
  const home = join(root, 'temporary-vault');
  const language = zh ? 'zh' : 'en';
  const env = {
    HOME: root,
    LIBRARY_HOME: home,
    LIBRARY_LANG: language,
    PATH: dirname(process.execPath) + ':/usr/bin:/bin',
  };
  execFileSync(command, ['init', '--json'], { env, stdio: 'ignore' });
  // A real operator reviews on a separate local terminal. Never dispatch this
  // function in response to a model-supplied command or model-supplied ID.
  const owner = (...args) => execFileSync(command, ['review', ...args], { env, stdio: 'inherit' });
  const connect = (project, allow, requireCapabilities, readOnly = false) =>
    connectLibrary({
      command,
      home,
      language,
      project,
      allow,
      requireCapabilities,
      readOnly,
    });
  const a = await connect(
    'maple',
    ['ingest', 'read_source', 'feedback', 'submit_draft', 'find_experience', 'handoff'],
    ['experience.evidence.v1'],
  );
  const b = await connect(
    'pine',
    ['ingest', 'read_source', 'feedback', 'handoff', 'submit_draft', 'find_experience'],
    ['feedback.trial.v1'],
  );
  const reader = await connect('pine', ['read_trial'], ['experience.trial.v1'], true);

  const record = async (client, path, quote) => {
    const d = await client.call('ingest', { path, data: { text: quote + ' OMITTED-TAIL' } });
    const [row] = (await client.call('read_source', { document: d.id, revision: d.revision, part: 1 }))
      .evidence;
    assert.ok(row.text.startsWith(quote));
    const { id, part, revision, role, sourceVersion } = row;
    return { id, part, revision, role, sourceVersion, quote };
  };
  const latest = async (c, query) =>
    (await c.call('find_experience', { query, currentOnly: true })).evidence;
  const draft = async (c, id, title) =>
    c.call('submit_draft', {
      type: 'feedback',
      id,
      data: { title, when: 'Before preparing kits', topics: ['Events'] },
    });

  console.log(
    say(
      '开始临时演练。所有数字和资料均为虚构，按回车可放弃。',
      'Temporary demo. All data is synthetic. Press Enter to skip a decision.',
    ),
  );
  const first = await record(a, 'signup.txt', '16 signed up, two walk-ins, 18 kits used.');
  const source = await a.call('feedback', {
    kind: 'observed',
    task: 'Prepare kits',
    expected: '16 guests',
    action: 'Packed two extra kits.',
    result: 'Two additional guests received kits.',
    exception: 'One venue.',
    next: 'Add two kits to the confirmed count.',
    refs: [first],
  });
  const lesson = await draft(a, source.id, 'DE-831 extra kits');
  await record(b, 'venue.txt', 'Capacity 18. No extra storage.');
  owner('experience', lesson.id);
  if (!(await latest(a, 'DE-831')).length) return;
  owner('trial', 'grant', 'maple', lesson.id, 'pine', '1');
  // Relay the ID by hand. The receiving agent cannot list offers.
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const id = await terminal
    .question(
      say(
        '仅粘贴上方 32 位试用编号，回车退出 > ',
        'Paste only the 32-character trial id above, or press Enter to stop > ',
      ),
    )
    .finally(() => terminal.close());
  if (!/^[0-9a-f]{32}$/.test(id.trim())) return;
  const read = () => reader.call('read_trial', { id: id.trim() });
  const offer = await read();
  assert.doesNotMatch(JSON.stringify(offer), /OMITTED-TAIL|signup.txt|maple/);
  assert.deepEqual(await latest(b, 'DE-831'), []);
  assert.equal(offer.lesson.action, 'Add two kits to the confirmed count.');
  console.log(JSON.stringify(offer, null, 2));
  const { receipt } = await read();
  assert.equal(receipt, offer.receipt);
  const planned = 18 + 2;
  const proof = await record(b, 'count.txt', '18 guests. Plan ' + planned + ' exceeds 18 by 2.');
  const { context } = await b.call('handoff');
  const input = {
    kind: 'observed',
    task: 'Check capacity',
    expected: 'No overflow',
    action: 'Tested two extra kits against the venue cap.',
    result: '20 would exceed 18.',
    exception: 'This venue prohibits extra storage.',
    next: 'Cap the plan at capacity.',
    refs: [proof],
    context,
    trial: { id: offer.id, receipt, verdict: 'challenges' },
  };
  const report = await b.call('feedback', input);
  assert.equal(report.status, 'unreviewed');
  assert.equal((await b.call('feedback', input)).duplicate, true);
  await assert.rejects(read());
  assert.deepEqual(await latest(a, 'DE-831'), []);
  const warning = (await a.call('handoff')).recheckItems[0];
  assert.equal(warning.trialReview, 'pending');
  console.log(say('来源项目暂停复用，由本人独立核对。', 'Source reuse paused for independent review.'));
  owner('trial', 'check', offer.id);
  if ((await a.call('handoff')).recheck) return;
  const next = await draft(b, report.id, 'DE-832 venue trial');
  assert.equal(next.status, 'pending');
  assert.deepEqual(await latest(b, 'DE-832'), []);
  console.log(say('目标项目的实测草案仍待独立审核。', 'The destination draft still needs its own review.'));
  console.log(
    JSON.stringify({
      trial: 'closed',
      sourceCurrent: (await latest(a, 'DE-831')).length,
      targetDraft: next.status,
    }),
  );
}

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error(say('请在交互终端启动演练。', 'Start this example in an interactive terminal.'));
  process.exitCode = 1;
} else {
  const root = mkdtempSync(join(tmpdir(), 'library-trial-example-'));
  try {
    await run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
