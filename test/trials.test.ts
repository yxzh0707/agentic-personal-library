// Two project-scoped external clients, a separate owner and a throwaway vault.
// No owner operation is reachable through runAgentTool.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { agentManifest, runAgentTool, type Binding } from '../src/agent-actions.ts';
import { decideExperience, proposeExperience } from '../src/experience.ts';
import { archiveReading, decide, openVault, preview, project, reopen, withdraw } from '../src/storage.ts';
import { reviewTrial } from '../src/trials.ts';

const origin = 'north-hall';
const target = 'south-hall';
const lesson = {
  title: 'KW-804 material count',
  when: 'After confirming attendance',
  action: 'Add two kits to the confirmed count.',
  result: 'Enough for two walk-ins.',
  exception: 'Check actual capacity first.',
};
const notes = {
  path: 'private-origin.json',
  data: {
    title: 'Secret origin label',
    messages: [
      { role: 'user', content: 'Count confirmed guests. SECRET-TAIL' },
      { role: 'assistant', content: 'Allow for walk-ins.' },
      { role: 'author', content: '16 confirmed, 18 kits used.' },
    ],
  },
};
const observation = {
  path: 'private-target.json',
  data: {
    title: 'Restricted location',
    messages: [{ role: 'author', content: 'KG-672: 18 seats. Two excess kits. DESTINATION-TAIL' }],
  },
};
const verdict = 'challenges';
const observed = {
  kind: 'observed',
  task: 'KG-672 seat count',
  expected: 'Plan for two visitors.',
  action: 'Count kits for eighteen guests with two spares.',
  result: '20 would exceed the capacity of 18.',
  exception: 'Synthetic venue only.',
  next: 'Set a hard cap.',
};
async function fixture(t: TestContext, approve = true) {
  const dir = mkdtempSync(join(tmpdir(), 'library-trial-'));
  const db = openVault(dir, true);
  const ro = openVault(dir, false, true);
  t.after(() => {
    ro.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const client =
    (binding: Binding) =>
    async (name: string, args: object = {}) =>
      JSON.parse(
        JSON.stringify(await runAgentTool(binding.readOnly ? ro : db, dir, { name, ...args }, binding)),
      );
  const a = client({ project: origin }),
    b = client({ project: target }),
    read = client({ project: target, readOnly: true });
  const env = { HOME: dir, PATH: process.env.PATH, LIBRARY_HOME: dir, LIBRARY_LANG: 'en' };
  const original = await a('ingest', notes);
  const dest = await b('ingest', observation);
  await a('ingest', {
    path: 'separate.txt',
    data: { title: 'OTHER-PRIVATE', text: 'Do not offer to other projects.' },
  });
  const evidence = async (c: typeof a, d: any) =>
    (await c('read_source', { document: d.id, part: 1, revision: d.revision })).evidence;
  const parts = await evidence(a, original);
  const refs = parts.map(({ id, part, revision, text }: any) => ({
    id,
    part,
    revision,
    quote: text.split(' SECRET-TAIL')[0],
  }));
  const proposed = proposeExperience(db, { ...lesson, topics: ['OriginOnly'], refs });
  if (approve) decideExperience(db, proposed.id, 'approved');
  const [row] = await evidence(read, dest);
  const pin = {
    id: row.id,
    part: row.part,
    revision: row.revision,
    role: row.role,
    quote: row.text.split(' DESTINATION-TAIL')[0],
    sourceVersion: row.sourceVersion,
  };
  const output: string[] = [];
  const owner = async (args: string[], key = '', before?: () => Promise<void>): Promise<any> =>
    reviewTrial(
      db,
      args,
      async (question) => {
        output.push(question);
        await before?.();
        return key;
      },
      (msg) => output.push(msg),
    );
  const issue = ['grant', origin, proposed.id, target, '2'];
  const grant = async () => await owner(issue, 'grant');
  const offer = async () => await read('read_trial', { id: (await grant()).id });
  const packet = async (g: any, disposition = verdict) => ({
    ...observed,
    context: (await b('handoff')).context,
    refs: [pin],
    trial: { id: g.id, receipt: g.receipt, verdict: disposition },
  });
  const current = async () => (await a('find_experience', { query: 'KW-804', currentOnly: true })).evidence;
  const count = (name: string) => db.prepare('SELECT count(*) n FROM events WHERE action=?').get(name)!.n;
  const changes = () => db.prepare('SELECT total_changes() n').get()!.n;
  const remove = async (c: typeof a, path: string) => {
    const files = [{ path, missing: true }];
    const { token } = await c('sync_project', { files });
    await c('sync_project', { files, token });
  };
  return {
    dir,
    env,
    db,
    client,
    original,
    dest,
    id: proposed.id,
    pin,
    a,
    b,
    read,
    owner,
    issue,
    output,
    grant,
    offer,
    packet,
    current,
    count,
    changes,
    evidence,
    remove,
  };
}

test('trial discovery follows a fixed project binding, never a project chosen in the request', async (t) => {
  const { client, grant, dir } = await fixture(t);
  const { id } = await grant();
  for (const project of [undefined, target]) {
    for (const readOnly of [true, false]) {
      const binding = { project, readOnly };
      const { tools, contract } = agentManifest(binding);
      const names = tools.map((t) => t.name);
      const trial = names.includes('read_trial');
      assert.equal(trial, !!project);
      assert.ok(!names.some((n) => /grant|approve|revoke|trial_review/.test(n)));
      assert.equal(contract.capabilities.includes('experience.trial.v1'), trial);
      assert.equal(contract.capabilities.includes('feedback.trial.v1'), trial && !readOnly);
      const schema = tools.find((t) => t.name === 'feedback')?.inputSchema;
      assert.equal(Object.hasOwn(schema?.properties ?? {}, 'trial'), trial && !readOnly);
      const call = client(binding);
      assert.deepEqual((await call('library_status')).contract, contract);
      if (!project) await assert.rejects(call('read_trial', { id }));
      await assert.rejects(call('read_trial', { id, project: target }));
      await assert.rejects(call('review_trial', { id, choice: 'keep' }));
      if (!project) await assert.rejects(call('feedback', { ...observed, project: target, trial: { id } }));
    }
  }
  const pipe = spawnSync(join(project, 'library'), ['review', 'trial', 'revoke', id], {
    env: { HOME: dir, PATH: process.env.PATH, LIBRARY_HOME: dir, LIBRARY_LANG: 'en' },
    input: 'revoke\n',
    encoding: 'utf8',
  });
  assert.notEqual(pipe.status, 0);
  assert.match(pipe.stderr, /terminal|interactive/i);
  assert.equal(
    (await client({ project: target, readOnly: true })('read_trial', { id })).status,
    'available',
  );
});

test('grant is an owner decision for one current, approved lesson and an existing different project', async (t) => {
  const { owner, issue, db, id, count } = await fixture(t, false);
  const yes = (args: string[]) => owner(args, 'grant');
  await assert.rejects(yes(issue));
  decideExperience(db, id, 'approved');
  for (const bad of [
    ['grant', origin, id, origin, '1'],
    ['grant', origin, id, 'missing', '1'],
    ['grant', target, id, origin, '1'],
    ['grant', origin, '0'.repeat(20), target, '1'],
    ['grant', origin, id, target, '0'],
    ['grant', origin, id, target, '169'],
    ['grant', origin, id, target, '0.5'],
    issue.slice(0, -1),
    [...issue, 'unsupported'],
  ])
    await assert.rejects(yes(bad));
  for (const key of ['', 'approve', 'yes', 'grant all']) assert.equal(await owner(issue, key), undefined);
  assert.equal(count('trial-grant'), 0);
  assert.equal((await yes(['grant', origin, id, target, '168'])).state, 'available');
  assert.equal(count('trial-grant'), 1);
});

test('a bounded quote relay carries no source IDs, hidden tails, paths, project links or other lessons', async (t) => {
  const { read, a, b, id, client, original, grant, changes, output } = await fixture(t);
  const initial = await read('handoff');
  const g = await grant();
  const n = changes();
  const request = { id: g.id };
  const result = await read('read_trial', request);
  assert.deepEqual(result, await b('read_trial', request));
  assert.match(result.id, /^[a-f0-9]{32}$/);
  assert.match(result.receipt, /^[a-f0-9]{64}$/);
  assert.equal(Date.parse(result.expiresAt), Date.parse(g.expiresAt));
  assert.equal(new Date(result.approvedAt).toISOString(), result.approvedAt);
  assert.deepEqual(Object.keys(result).sort(), [
    'approvedAt',
    'expiresAt',
    'id',
    'lesson',
    'receipt',
    'refs',
    'status',
  ]);
  assert.deepEqual(result.lesson, lesson);
  assert.deepEqual(result.refs, [
    { role: 'user', quote: 'Count confirmed guests.' },
    { role: 'assistant', quote: 'Allow for walk-ins.' },
    { role: 'author', quote: '16 confirmed, 18 kits used.' },
  ]);
  assert.doesNotMatch(
    JSON.stringify(result),
    new RegExp(
      [
        origin,
        id,
        original.id,
        'OriginOnly',
        'OTHER-PRIVATE',
        'SECRET-TAIL',
        'private-origin',
        'Secret origin label',
      ].join('|'),
    ),
  );
  assert.doesNotMatch(output.join(' '), /OTHER-PRIVATE|SECRET-TAIL|private-origin|Secret origin label/);
  assert.deepEqual(await read('handoff'), initial);
  assert.deepEqual((await read('find_experience', { query: 'KW-804' })).evidence, []);
  await assert.rejects(
    read('read_source', { document: original.id, revision: original.revision, part: 1 }),
  );
  await assert.rejects(read('read_trial', { ...request, includeText: true }));
  const error = async (p: Promise<any>) =>
    p.then(
      () => assert.fail('unexpected trial access'),
      (e) => String(e),
    );
  const denied = await error(read('read_trial', { id: '0'.repeat(32) }));
  assert.equal(await error(a('read_trial', request)), denied);
  assert.equal(await error(client({ project: 'other' })('read_trial', request)), denied);
  assert.equal(changes(), n);
});

test('a challenge is one observed report, pauses current recall and never copies the other project', async (t) => {
  const { id, a, b, read, current, offer, packet, count, output, changes, owner } = await fixture(t);
  const [first] = await current();
  const before = await a('handoff');
  const other = await offer();
  const g = await offer();
  const request = await packet(g);
  const saved = await b('feedback', request);
  assert.deepEqual(saved.trial, { id: g.id, verdict });
  assert.equal(saved.status, 'unreviewed');
  assert.equal(saved.duplicate, false);
  const n = changes();
  assert.deepEqual(await b('feedback', request), { ...saved, duplicate: true });
  await assert.rejects(b('feedback', { ...request, next: 'altered' }));
  await assert.rejects(b('feedback', { ...request, trial: { ...request.trial, verdict: 'supports' } }));
  await assert.rejects(read('read_trial', { id: g.id }));
  await assert.rejects(read('read_trial', { id: other.id }));
  assert.equal(count('trial-result'), 1);
  assert.equal(count('task-feedback'), 1);
  assert.equal(changes(), n);
  const [ha, hb] = await Promise.all([a('handoff'), read('handoff')]);
  assert.notEqual(ha.context, before.context);
  assert.equal(ha.recheck, 1);
  assert.equal(ha.lessons[0].id, id);
  assert.equal(ha.lessons[0].trialReview, 'pending');
  assert.equal(ha.lessons[0].recheck, 'counterexample');
  assert.equal(ha.recheckItems[0].trialReview, 'pending');
  assert.equal(ha.total.reports, 0);
  assert.doesNotMatch(
    JSON.stringify(ha),
    new RegExp(['KG-672', g.id, saved.id, target, 'private-target', 'DESTINATION-TAIL'].join('|')),
  );
  assert.equal(hb.total.reports, 1);
  assert.equal(hb.total.lessons, 0);
  assert.deepEqual(hb.reports[0].trial, saved.trial);
  assert.doesNotMatch(JSON.stringify(hb), new RegExp([origin, id, 'KW-804', g.receipt].join('|')));
  const status = await a('library_status');
  assert.equal(status.currentExperiences, 0);
  assert.equal(status.recheckExperiences, 1);
  assert.deepEqual(await current(), []);
  assert.equal((await a('find_experience', { query: 'KW-804' })).evidence[0].trialReview, 'pending');
  await assert.rejects(offer());
  output.length = 0;
  assert.equal(await owner(['check', g.id], 'note'), undefined);
  assert.match(output.join(' '), /KW-804/);
  assert.match(output.join(' '), /KG-672/);
  assert.doesNotMatch(output.join(' '), /SECRET-TAIL|DESTINATION-TAIL/);
  assert.deepEqual(await current(), []);
  assert.deepEqual(await owner(['check', g.id], 'keep'), { id: g.id, review: 'keep' });
  assert.equal((await a('handoff')).recheck, 0);
  const [next] = await current();
  assert.equal(next.id, first.id);
  assert.notEqual(next.reviewVersion, first.reviewVersion);
  await assert.rejects(read('read_trial', { id: other.id }));
  await assert.rejects(b('feedback', request));
  await assert.rejects(owner(['check', g.id], 'withdraw'));
  assert.equal((await offer()).status, 'available');
});

test('support, uncertainty and consideration are not endorsements, reviews or foreign citations', async (t) => {
  const { a, b, current, offer, owner, packet } = await fixture(t);
  const source = await current();
  const before = await a('handoff');
  for (const verdict of ['supports', 'unclear', 'considered']) {
    const g = await offer();
    const report = await b('feedback', await packet(g, verdict));
    assert.equal(report.status, 'unreviewed');
    assert.deepEqual(await current(), source);
    assert.deepEqual(await a('handoff'), before);
    assert.equal(await owner(['check', g.id], 'withdraw'), undefined);
    assert.deepEqual(await owner(['check', g.id], 'note'), { id: g.id, review: 'note' });
  }
  assert.deepEqual(await current(), source);
  assert.equal((await b('handoff')).total.lessons, 0);
  assert.equal((await b('handoff')).total.reports, 3);
});

test('destination drafts are local, unreviewed and independent of the owner decision on the source', async (t) => {
  const { db, b, current, offer, owner, packet, read } = await fixture(t);
  const g = await offer();
  const report = await b('feedback', await packet(g));
  const draft = await b('submit_draft', {
    type: 'feedback',
    id: report.id,
    data: { title: 'KG-672 capacity', when: 'Count kits', topics: ['Events'] },
  });
  assert.equal(draft.status, 'pending');
  const lookup = async () =>
    (await read('find_experience', { query: 'KG-672', currentOnly: true })).evidence;
  assert.deepEqual(await lookup(), []);
  assert.deepEqual(await owner(['check', g.id], 'withdraw'), { id: g.id, review: 'withdraw' });
  assert.deepEqual(await current(), []);
  assert.deepEqual(await lookup(), []);
  decideExperience(db, draft.id, 'approved');
  const [result] = await lookup();
  assert.equal(result.id, draft.id);
  assert.doesNotMatch(JSON.stringify(result), /KW-804|SECRET-TAIL|native-origin|north-hall/);
  assert.deepEqual(await current(), []);
  await assert.rejects(offer());
});

test('the receiving client must return this receipt and fresh role-bound evidence from its own project', async (t) => {
  const { b, read, id, a, original, offer, packet, pin, changes, count } = await fixture(t);
  const g = await offer();
  const other = await offer();
  const request = await packet(g);
  const n = changes();
  for (const fields of [
    { context: undefined },
    { context: '0'.repeat(64) },
    { kind: 'suggestion' },
    { replyTo: 'f'.repeat(20) },
    { trial: { ...request.trial, receipt: '0'.repeat(64) } },
    { trial: { ...request.trial, id: other.id } },
    { trial: { ...request.trial, verdict: 'approved' } },
    { trial: { ...request.trial, project: origin } },
    { refs: [{ ...pin, role: 'assistant' }] },
    { refs: [{ ...pin, id: original.id }] },
    { refs: [{ ...pin, sourceVersion: 'f'.repeat(64) }] },
    { refs: [{ ...pin, role: undefined }] },
    { refs: [{ ...pin, sourceVersion: undefined }] },
    { refs: [] },
    { considered: [id], used: [{ id, verdict }] },
    { trial: undefined, considered: [id], used: [{ id, verdict }] },
  ])
    await assert.rejects(b('feedback', JSON.parse(JSON.stringify({ ...request, ...fields }))));
  await assert.rejects(read('feedback', request));
  await assert.rejects(a('feedback', request));
  assert.equal(changes(), n);
  assert.equal(count('trial-result'), 0);
  await b('ingest', { path: 'added.txt', data: { title: 'Later', text: 'Another fresh record.' } });
  await assert.rejects(b('feedback', request));
  assert.equal((await b('feedback', await packet(g))).status, 'unreviewed');
});

test('an exact copy or identical quote cannot be presented as a new independent result', async (t) => {
  const { b, read, evidence, offer, packet, count } = await fixture(t);
  const g = await offer();
  const copy = await b('ingest', notes);
  const cropped = await b('ingest', {
    path: 'extract.txt',
    data: { title: 'Pasted', text: 'Count confirmed guests.' },
  });
  for (const doc of [copy, cropped]) {
    const [row] = await evidence(read, doc);
    const pin = {
      id: row.id,
      part: row.part,
      revision: row.revision,
      role: row.role,
      quote: row.text,
      sourceVersion: row.sourceVersion,
    };
    for (const v of ['supports', 'challenges'])
      await assert.rejects(b('feedback', { ...(await packet(g, v)), refs: [pin] }));
  }
  assert.equal(count('trial-result'), 0);
});

test('withdrawal, replacement and identical restoration of source evidence cannot revive a trial', async (t) => {
  const { db, original, a, b, read, offer, packet, current, id, owner, grant } = await fixture(t);
  const check = async (g: any) => {
    await assert.rejects(read('read_trial', { id: g.id }));
    await assert.rejects(b('feedback', await packet(g)));
    assert.equal((await owner(['list'])).find((r: any) => r.id === g.id).state, 'stale');
  };
  const g1 = await offer();
  decideExperience(db, id, 'withdrawn');
  await check(g1);
  decideExperience(db, id, 'pending');
  decideExperience(db, id, 'approved');
  await check(g1);
  const g2 = await offer();
  decide(db, original.id, preview(db, original.id).token, 'source');
  await check(g2);
  const g3 = await offer();
  await a('ingest', {
    path: notes.path,
    data: { title: 'Correction', text: 'Another basis for counting.' },
  });
  await check(g3);
  assert.equal((await a('ingest', notes)).id, original.id);
  await check(g3);
  assert.deepEqual(await current(), []);
  await assert.rejects(grant());
  withdraw(db, original.id, preview(db, original.id).token);
  await check(g3);
  reopen(db, original.id, preview(db, original.id).token);
  await check(g3);
});

test('an empty destination that later reuses a project name cannot claim an earlier offer', async (t) => {
  const { db, b, read, offer, remove, dest } = await fixture(t);
  const { id } = await offer();
  await remove(b, observation.path);
  await assert.rejects(read('read_trial', { id }));
  await b('ingest', observation);
  await assert.rejects(read('read_trial', { id }));
  const next = await offer();
  decide(db, dest.id, preview(db, dest.id).token, 'source');
  withdraw(db, dest.id, preview(db, dest.id).token);
  await assert.rejects(read('read_trial', { id: next.id }));
  reopen(db, dest.id, preview(db, dest.id).token);
  await assert.rejects(read('read_trial', { id: next.id }));
});

test('the expiry window closes at its upper bound, rejects future grants and includes owner confirmation time', async (t) => {
  const { owner, offer, issue, packet, b, read, count } = await fixture(t);
  const start = Date.now();
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const g = await offer();
  const { id } = g;
  const request = await packet(g);
  now = start - 1;
  await assert.rejects(read('read_trial', { id }));
  now = Date.parse(g.expiresAt) - 1;
  assert.equal((await read('read_trial', { id })).receipt, g.receipt);
  now += 1;
  await assert.rejects(read('read_trial', { id }));
  await assert.rejects(b('feedback', request));
  assert.equal((await owner(['list']))[0].state, 'expired');
  await assert.rejects(
    owner(issue, 'grant', async () => {
      now += 2 * 3600 * 1000;
    }),
  );
  assert.equal(count('trial-grant'), 1);
  assert.equal(count('trial-result'), 0);
});

test('revocation stops reads and writes. Expiry and revocation never erase a pending challenge', async (t) => {
  const { owner, b, read, current, a, offer, packet } = await fixture(t);
  const g = await offer();
  const blocked = await packet(g);
  await owner(['revoke', g.id], 'revoke');
  await assert.rejects(read('read_trial', { id: g.id }));
  await assert.rejects(b('feedback', blocked));
  await assert.rejects(owner(['revoke', g.id], 'revoke'));
  const next = await offer();
  const request = await packet(next);
  await b('feedback', request);
  await owner(['revoke', next.id], 'revoke');
  await assert.rejects(b('feedback', request));
  t.mock.method(Date, 'now', () => Date.parse(next.expiresAt) + 1);
  assert.deepEqual(await current(), []);
  assert.equal((await a('handoff')).recheckItems[0].trialReview, 'pending');
  const [row] = await owner(['list']);
  assert.equal(row.review, 'pending');
  assert.equal(row.state, 'revoked');
  assert.deepEqual(await owner(['check', next.id], 'withdraw'), { id: next.id, review: 'withdraw' });
  assert.deepEqual(await current(), []);
});

for (const cause of ['replace', 'remove', 'withdraw', 'restrict']) {
  test(
    'destination evidence ' + cause + ' keeps the warning visible and the stale observation hidden',
    async (t) => {
      const { owner, output, db, b, current, a, offer, packet, remove, dest, pin } = await fixture(t);
      const g = await offer();
      const request = await packet(g);
      await b('feedback', request);
      const pending = await a('handoff');
      assert.equal(pending.recheckItems[0].trialReview, 'pending');
      if (cause === 'replace')
        await b('ingest', {
          path: observation.path,
          data: { title: 'New log', text: 'Replaced outcome.' },
        });
      if (cause === 'remove') await remove(b, observation.path);
      if (cause === 'withdraw') {
        decide(db, dest.id, preview(db, dest.id).token, 'source');
        withdraw(db, dest.id, preview(db, dest.id).token);
      }
      if (cause === 'restrict') archiveReading(db, { name: 'private.txt', bytes: Buffer.from(pin.quote) });
      const stale = async () => {
        const h = await a('handoff');
        assert.notEqual(h.context, pending.context);
        assert.equal(h.recheckItems[0].trialReview, 'evidence-changed');
        assert.equal(h.lessons[0].trialReview, 'evidence-changed');
        assert.equal((await owner(['list']))[0].review, 'evidence-changed');
        assert.deepEqual(await current(), []);
        await assert.rejects(b('feedback', request));
      };
      await stale();
      if (cause === 'replace' || cause === 'remove') {
        await b('ingest', observation);
        await stale();
      }
      output.length = 0;
      assert.equal(await owner(['check', g.id]), undefined);
      assert.match(output.join(' '), /evidence-changed/);
      assert.doesNotMatch(output.join(' '), /KG-672|Set a hard cap|Restricted location|DESTINATION/);
      assert.deepEqual(await current(), []);
      await owner(['check', g.id], 'keep');
      assert.equal((await current()).length, 1);
    },
  );
}

test('a newly restricted source passage cannot be offered or replayed via a previous receipt', async (t) => {
  const { db, b, read, offer, packet, count } = await fixture(t);
  const g = await offer();
  const input = await packet(g);
  archiveReading(db, { name: 'owner-only.txt', bytes: Buffer.from(g.refs[0].quote) });
  await assert.rejects(read('read_trial', { id: g.id }));
  await assert.rejects(offer());
  await assert.rejects(b('feedback', input));
  assert.equal(count('trial-result'), 0);
});

test('owner decisions revalidate the preview after the prompt, including changed target evidence', async (t) => {
  const { db, id, a, b, owner, issue, offer, count, packet, current } = await fixture(t);
  await assert.rejects(
    owner(issue, 'grant', async () => {
      decideExperience(db, id, 'withdrawn');
      decideExperience(db, id, 'pending');
      decideExperience(db, id, 'approved');
    }),
  );
  assert.equal(count('trial-grant'), 0);
  const g = await offer();
  const input = await packet(g);
  await assert.rejects(
    owner(['revoke', g.id], 'revoke', async () => {
      await b('feedback', input);
    }),
  );
  assert.equal(count('trial-result'), 1);
  assert.equal(count('trial-revoke'), 0);
  await assert.rejects(
    owner(['check', g.id], 'keep', async () => {
      await b('ingest', {
        path: observation.path,
        data: { title: 'Edited', text: 'Evidence changed during review.' },
      });
    }),
  );
  assert.equal(count('trial-review'), 0);
  assert.equal((await a('handoff')).recheckItems[0].trialReview, 'evidence-changed');
  assert.deepEqual(await current(), []);
});

test('atomic failure cannot orphan a challenge or consume an unused handoff', async (t) => {
  const { db, b, read, current, offer, packet, count, owner } = await fixture(t);
  const g = await offer();
  const request = await packet(g);
  db.exec(
    "CREATE TEMP TRIGGER crash BEFORE INSERT ON events WHEN NEW.action='task-feedback' BEGIN SELECT raise(ABORT,'injected'); END",
  );
  await assert.rejects(b('feedback', request), /injected/);
  db.exec('DROP TRIGGER crash');
  assert.equal(count('trial-result'), 0);
  assert.equal(count('task-feedback'), 0);
  assert.equal((await current()).length, 1);
  assert.deepEqual(await read('read_trial', { id: g.id }), g);
  await b('feedback', request);
  db.exec(
    "CREATE TEMP TRIGGER crash BEFORE INSERT ON events WHEN NEW.action='trial-review' BEGIN SELECT raise(ABORT,'review failure'); END",
  );
  await assert.rejects(owner(['check', g.id], 'withdraw'), /review failure/);
  db.exec('DROP TRIGGER crash');
  assert.equal(count('trial-review'), 0);
  assert.equal((await owner(['list']))[0].review, 'pending');
  assert.equal((await owner(['check', g.id], 'keep')).review, 'keep');
  assert.equal((await current()).length, 1);
});

test('two independent CLI workers cannot consume the same grant twice, even after a lost response', async (t) => {
  const { env, b, offer, packet, count } = await fixture(t);
  const g = await offer();
  const input = await packet(g);
  const send = (data: object) =>
    new Promise<{ error: unknown; body: string }>((resolve) => {
      const child = execFile(
        join(project, 'library'),
        ['tool', '--project', target, '--json'],
        { env, timeout: 15000, encoding: 'utf8' },
        (error, stdout, stderr) => {
          resolve({ error, body: stdout || stderr });
        },
      );
      child.stdin!.end(JSON.stringify({ name: 'feedback', ...data }));
    });
  const both = await Promise.all([send(input), send(input)]);
  for (const r of both) assert.equal(r.error, null, r.body);
  assert.deepEqual(both.map((r) => JSON.parse(r.body).duplicate).sort(), [false, true]);
  const expected = JSON.parse(both[0].body).id;
  assert.equal((await b('feedback', input)).id, expected);
  const changed = await send({ ...input, next: 'Tampered after retry' });
  assert.ok(changed.error);
  assert.doesNotMatch(changed.body, /north-hall|KW-804|KG-672|SECRET-TAIL/);
  assert.equal(count('trial-result'), 1);
  assert.equal(count('task-feedback'), 1);
});

test('MCP on a fixed project: text-only and structured reads, scoped feedback and generic denials', async (t) => {
  const { env, offer, packet, count } = await fixture(t);
  const g = await offer();
  function mcp(version: string, projectId: string, readOnly: boolean, name: string, args: object) {
    const input = [
      { id: 1, method: 'initialize', params: { protocolVersion: version, capabilities: {} } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/list' },
      { id: 3, method: 'tools/call', params: { name, arguments: args } },
    ]
      .map((v) => JSON.stringify({ jsonrpc: '2.0', ...v }) + '\n')
      .join('');
    const res = spawnSync(
      join(project, 'library'),
      ['mcp', '--project', projectId, ...(readOnly ? ['--read-only'] : [])],
      {
        encoding: 'utf8',
        env,
        input,
        timeout: 15000,
      },
    );
    assert.equal(res.status, 0, res.stderr);
    const rows = res.stdout
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
      .sort((a, b) => a.id - b.id);
    assert.equal(rows.length, 3);
    return rows.map((row) => row.result);
  }
  for (const version of ['2024-11-05', '2025-06-18']) {
    const modern = version === '2025-06-18';
    const [hello, index, read] = mcp(version, target, true, 'read_trial', { id: g.id });
    assert.equal(hello.protocolVersion, version);
    assert.equal(!!index.tools.find((r: any) => r.name === 'read_trial')?.outputSchema, modern);
    assert.equal(
      index.tools.some((r: any) => r.name === 'feedback'),
      false,
    );
    assert.deepEqual(JSON.parse(read.content[0].text), g);
    assert.equal('structuredContent' in read, modern);
    if (modern) assert.deepEqual(read.structuredContent, g);
  }
  const [, , denied] = mcp('2025-06-18', origin, false, 'read_trial', { id: g.id });
  assert.equal(denied.isError, true);
  assert.equal('structuredContent' in denied, false);
  assert.doesNotMatch(JSON.stringify(denied), /north-hall|south-hall|SECRET-TAIL|KW-804|KG-672/);
  const [, , saved] = mcp('2025-06-18', target, false, 'feedback', await packet(g));
  assert.equal(saved.isError, false);
  assert.deepEqual(saved.structuredContent.trial, { id: g.id, verdict });
  assert.equal(count('trial-result'), 1);
});

test('a mixed-project lesson cannot be relayed even if all individual sources have owner approval', async (t) => {
  const { db, original, dest, owner, pin, count } = await fixture(t);
  const first = { id: original.id, part: 1, revision: original.revision, quote: 'Count confirmed guests.' };
  const second = { id: dest.id, part: pin.part, revision: pin.revision, quote: pin.quote };
  for (const row of [original, dest]) decide(db, row.id, preview(db, row.id).token, 'source');
  const proposal = proposeExperience(db, { ...lesson, topics: ['Mixed'], refs: [first, second] });
  decideExperience(db, proposal.id, 'approved');
  for (const [a, b] of [
    [origin, target],
    [target, origin],
  ])
    await assert.rejects(owner(['grant', a, proposal.id, b, '1'], 'grant'));
  assert.equal(count('trial-grant'), 0);
});

test('the owner sees invisible direction controls escaped before deciding whether to share', async (t) => {
  const { db, original, owner, output, read } = await fixture(t);
  const first = { id: original.id, part: 1, revision: original.revision, quote: 'Count confirmed guests.' };
  const title = 'KW-805 \u202e Original \u200b';
  const proposal = proposeExperience(db, { ...lesson, title, topics: ['Caution'], refs: [first] });
  decideExperience(db, proposal.id, 'approved');
  const { id } = await owner(['grant', origin, proposal.id, target, '1'], 'grant');
  assert.ok(output[0].includes('\\u202e') && output[0].includes('\\u200b'));
  assert.doesNotMatch(output[0], /[\u202e\u200b]/);
  assert.equal(JSON.parse(output[0]).lesson.title, title);
  assert.equal((await read('read_trial', { id })).lesson.title, title);
});

test('a replacement on the source side cannot apply an earlier review to a later lesson', async (t) => {
  const { a, b, db, id, owner, offer, packet, current } = await fixture(t);
  const g = await offer();
  await b('feedback', await packet(g));
  assert.deepEqual(await current(), []);
  decideExperience(db, id, 'withdrawn');
  decideExperience(db, id, 'pending');
  decideExperience(db, id, 'approved');
  assert.equal((await owner(['list']))[0].review, 'source-changed');
  await assert.rejects(owner(['check', g.id], 'withdraw'));
  const [fresh] = await current();
  assert.equal(fresh.id, id);
  assert.equal((await a('handoff')).recheck, 0);
  await assert.rejects(b('feedback', await packet(g)));
});
