// These checks run the client from a directory with no source tree or node_modules.
// The servers are separate OS processes against one fresh throwaway library.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const root = dirname(import.meta.dirname);
const command = join(root, 'library');

// Run the two documented shell blocks verbatim. Never include package
// installation or start a server, and never rely on the checkout's default vault.
function shellBlock(file, fragment) {
  const doc = readFileSync(join(root, file), 'utf8');
  const matches = [...doc.matchAll(/^```sh\n([\s\S]*?)\n```$/gm)].filter((m) => m[1].includes(fragment));
  assert.equal(matches.length, 1, file);
  const block = matches[0][1];
  assert.doesNotMatch(block, /\b(?:npm|workbench|desk)\b/);
  return block;
}

for (const readme of ['README.md', 'README.en.md']) {
  test(readme + ' seeds the project checked by the read-only QA-172 example', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'handoff check '));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const env = {
      HOME: dir,
      TMPDIR: dir,
      PATH: process.env.PATH,
      LIBRARY_HOME: join(dir, 'private vault'),
      LIBRARY_LANG: readme === 'README.md' ? 'zh' : 'en',
    };
    const run = (body) =>
      spawnSync('/bin/sh', ['-eu', '-c', body], {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 30000,
      });
    const seed = shellBlock(readme, '--name handoff.txt');
    const verify = shellBlock('INTERFACES.md', 'QA-172');
    const imported = run(seed);
    assert.equal(imported.status, 0, imported.stderr);
    const receipt = run(verify);
    assert.equal(receipt.status, 0, receipt.stderr);
    assert.deepEqual(JSON.parse(receipt.stdout), { project: 'example', hits: 1, verified: true });

    const refused = () => {
      const check = run(verify);
      assert.equal(check.status, 1, check.stderr);
      assert.match(check.stderr, /Expected one current QA-172 passage/);
      assert.equal(check.stdout, '');
    };
    const extra = (args) =>
      execFileSync(command, ['stage', '-', '--name', 'extra.txt', '--json', ...args], {
        env,
        cwd: dir,
        input: 'QA-172 in another record.',
        stdio: 'pipe',
      });
    if (readme === 'README.md') {
      extra(['--project', 'example', '--path', 'notes/extra.txt']);
      refused(); // Two hits must not silently select the first.
    } else {
      env.LIBRARY_HOME = join(dir, 'unrelated');
      execFileSync(command, ['init', '--json'], { env, cwd: dir });
      extra([]); // The original quick start wrote this without any project.
      extra(['--project', 'elsewhere', '--path', 'notes/handoff.txt']);
      refused(); // Zero in the requested project, even with identical codes elsewhere.
    }
  });
}

async function host(t) {
  const dir = mkdtempSync(join(tmpdir(), 'external-library-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'private-library');
  const script = join(dir, 'client.mjs');
  copyFileSync(join(root, 'scripts', 'library-client.mjs'), script);
  const { connectLibrary } = await import(pathToFileURL(script).href);
  return {
    dir,
    home,
    connect: (options) => connectLibrary({ command, home, project: 'example', ...options }),
    initialize: () =>
      execFileSync(command, ['init', '--json'], {
        cwd: dir,
        env: { LIBRARY_HOME: home, HOME: homedir(), PATH: process.env.PATH },
      }),
  };
}

test('a client rejects incompatible or overbroad bindings before transferring an input', async (t) => {
  const { connect, dir, home } = await host(t);
  const old = join(dir, 'legacy');
  // A fixture that advertises an unsupported major version and records
  // whether the client nevertheless makes a data request.
  writeFileSync(
    old,
    [
      '#!/bin/sh',
      'if [ "$2" != tools ]; then touch "$LIBRARY_HOME"; fi',
      'printf \'%s\\n\' \'{"contract":{"id":"personal-library.tools","version":100,"capabilities":[]},"mode":"read-only","tools":[]}\'',
    ].join('\n'),
    { mode: 0o700 },
  );
  await assert.rejects(connect({ command: old, allow: ['read_source'] }), /Unsupported/);
  await assert.rejects(connect({ allow: ['request_decision'] }), /Select/);
  await assert.rejects(connect({ project: '', allow: ['find_sources'] }), /binding/);
  await assert.rejects(connect({ allow: ['ingest'] }), /unavailable/);
  await assert.rejects(
    connect({ allow: ['read_source'], requireCapabilities: ['source.verify.v99'] }),
    /Unsupported/,
  );
  assert.equal(existsSync(home), false);
});

test('concurrent conflicting writes never publish a half-updated project', async (t) => {
  const { connect, initialize } = await host(t);
  initialize();
  const writer = () => connect({ readOnly: false, allow: ['sync_project'] });
  const reader = () => connect({ allow: ['handoff', 'find_sources', 'verify_sources'] });
  const [one, two, view] = await Promise.all([writer(), writer(), reader()]);
  assert.equal(view.status.currentSources, 0);
  await assert.rejects(view.call('find_sources', { query: 'case', scope: { raw: true } }), /bound schema/);
  await assert.rejects(
    view.call('find_sources', { toJSON: () => ({ name: 'ingest', query: 'x' }) }),
    /bound schema/,
  );
  await assert.rejects(view.call('source_report', { id: 'unknown' }), /allowlist/);
  const propose = async (client, tag) => {
    const files = ['note', 'measurement'].map((key) => ({
      path: key + '.md',
      text: 'QA-741 ' + key + ' ' + tag,
    }));
    const { token, applied } = await client.call('sync_project', { files });
    assert.equal(applied, false);
    return () => client.call('sync_project', { files, token });
  };
  const commit = await Promise.all([propose(one, 'BatchOne'), propose(two, 'BatchTwo')]);
  const result = await Promise.allSettled(commit.map((start) => start()));
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
  const winner = result[0].status === 'fulfilled' ? 'BatchOne' : 'BatchTwo';
  const next = await reader();
  assert.equal(next.status.currentSources, 2);
  const { evidence } = await next.call('find_sources', { query: 'QA-741', currentOnly: true });
  assert.equal(evidence.length, 2);
  assert.ok(evidence.every((e) => e.text.endsWith(winner)));
  const refs = evidence.map(({ id, revision, part, role, sourceVersion, text }) => ({
    id,
    revision,
    part,
    role,
    sourceVersion,
    quote: text,
  }));
  assert.equal((await view.call('verify_sources', { refs })).valid, true);
  const other = await connect({ project: 'different', allow: ['verify_sources'] });
  const resultOutside = await other.call('verify_sources', { refs });
  assert.equal(resultOutside.valid, false);
  assert.deepEqual(
    resultOutside.checks.map((c) => c.reason),
    ['unavailable', 'unavailable'],
  );
  const replan = await propose(two, 'BatchThree');
  await replan();
  const stale = await view.call('verify_sources', { refs });
  assert.deepEqual(
    stale.checks.map((c) => c.reason),
    ['superseded', 'superseded'],
  );
  assert.equal((await view.call('handoff')).total.files, 2);
});

// A replacement can have exactly the same bytes, path, project and schema.
test('existing clients stop before reading or contributing to a different vault at the same path', async (t) => {
  const { connect, home, initialize } = await host(t);
  initialize();
  const writer = await connect({ readOnly: false, allow: ['ingest'] });
  const reader = await connect({ allow: ['find_sources'] });
  const offer = () =>
    writer.call('ingest', { path: 'case.md', data: { text: 'QA-584 must stay private' } });
  const find = (c) => c.call('find_sources', { query: 'QA-584', currentOnly: true });
  await offer();
  assert.equal((await find(reader)).evidence.length, 1);
  renameSync(home, home + '.original');
  initialize();
  await assert.rejects(offer(), /binding/);
  await assert.rejects(find(reader), /binding/);
  const replacement = await connect({ allow: ['find_sources'] });
  assert.equal((await find(replacement)).evidence.length, 0);
  const database = join(home, 'library.sqlite');
  renameSync(database, database + '.prior');
  copyFileSync(database + '.prior', database);
  await assert.rejects(find(replacement), /binding/);
});

test('the sample host keeps the selected version across read and verification', async (t) => {
  const { connect, initialize } = await host(t);
  initialize();
  const c = await connect({
    readOnly: false,
    allow: ['ingest', 'find_sources', 'read_source', 'verify_sources'],
  });
  const save = (text) => c.call('ingest', { path: 'example.md', data: { text } });
  await save('QA-584 alpha');
  const hit = (await c.call('find_sources', { query: 'QA-584', currentOnly: true })).evidence[0];
  await save('QA-584 beta');
  await save('QA-584 alpha');
  const { id, revision, part, role, sourceVersion } = hit;
  const row = (await c.call('read_source', { document: id, revision, part })).evidence[0];
  assert.equal(row.text, hit.text);
  assert.notEqual(row.sourceVersion, sourceVersion);
  assert.equal(
    (
      await c.call('verify_sources', {
        refs: [{ id, revision, part, role, sourceVersion, quote: row.text }],
      })
    ).valid,
    false,
  );
});

test('a replaced launcher never receives a previously authorized payload', async (t) => {
  const { dir, initialize, connect } = await host(t);
  initialize();
  const script = join(dir, 'caller');
  const wrap = '#!/bin/sh\nexec "' + command + '" "$@"\n';
  writeFileSync(script, wrap, { mode: 0o700 });
  const c = await connect({ command: script, allow: ['find_sources'] });
  writeFileSync(script, '#!/bin/sh\ntouch "$LIBRARY_HOME/seen"\n');
  await assert.rejects(c.call('find_sources', { query: 'QA-584' }), /binding/);
  assert.equal(existsSync(join(dir, 'private-library', 'seen')), false);
});
