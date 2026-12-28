// An independent, synthetic client. No server, account, model or prior vault.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { connectLibrary } from './library-client.mjs';

const command = process.argv[2] ? resolve(process.argv[2]) : join(import.meta.dirname, '..', 'library');
const root = mkdtempSync(join(tmpdir(), 'library-handoff-'));
const home = join(root, 'fresh');
const env = {
  LIBRARY_HOME: home,
  LIBRARY_LANG: 'en',
  HOME: homedir(),
  PATH: dirname(process.execPath) + ':/usr/bin:/bin',
};
const project = 'sample-team';
const cli = (args, input = '') =>
  execFileSync(command, args, {
    encoding: 'utf8',
    input,
    env,
    timeout: 30_000,
    maxBuffer: 2 * 1024 * 1024,
  });

// A second client, speaking JSON-RPC over a new read-only MCP process.
function mcp(calls) {
  const requests = [
    {
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'sample-reader', version: '1.0.0' },
      },
    },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    ...calls.map(({ name, ...args }, i) => ({
      id: 3 + i,
      method: 'tools/call',
      params: { name, arguments: args },
    })),
  ];
  const stream = requests.map((r) => JSON.stringify({ jsonrpc: '2.0', ...r }) + '\n').join('');
  const packets = cli(['mcp', '--project', project, '--read-only'], stream)
    .trim()
    .split('\n')
    .map((t) => JSON.parse(t));
  const result = new Map(packets.map((p) => [p.id, p.result]));
  assert.equal(result.get(1).protocolVersion, '2025-11-25');
  assert.equal(
    result.get(2).tools.some((t) => t.name === 'ingest'),
    false,
  );
  return calls.map((_, i) => {
    const data = result.get(3 + i);
    assert.equal(data.isError, false);
    const json = JSON.parse(data.content[0].text);
    const tool = result.get(2).tools.find((t) => t.name === calls[i].name);
    if (tool.outputSchema) assert.deepEqual(data.structuredContent, json);
    return json;
  });
}
try {
  cli(['init', '--json']);
  const writer = await connectLibrary({
    command,
    home,
    project,
    readOnly: false,
    allow: ['ingest', 'feedback'],
    requireCapabilities: ['conversation.write.v1', 'project.feedback.v1', 'feedback.verify.v1'],
  });
  const reader = await connectLibrary({
    command,
    home,
    project,
    allow: ['find_sources', 'read_source', 'verify_sources'],
    requireCapabilities: ['source.read.v1', 'search.current.v1', 'source.verify.v1'],
  });
  assert.ok(writer.contract.capabilities.includes('conversation.write.v1'));
  assert.ok(reader.contract.capabilities.includes('source.verify.v1'));
  await assert.rejects(reader.call('ingest', {}));
  await assert.rejects(reader.call('read_source', { document: 1, part: 1, scope: { raw: true } }));
  const dialogue = {
    path: 'review.json',
    data: {
      title: 'Review assignment',
      messages: [
        { role: 'user', content: 'Verify QA-172 before the handoff.' },
        { role: 'assistant', content: 'QA-172 passed all ten checks.' },
      ],
    },
  };
  const task = await writer.call('ingest', dialogue);
  const repeated = await writer.call('ingest', dialogue);
  assert.equal(repeated.id, task.id);
  assert.equal(repeated.duplicate, true);
  const path = 'results.md';
  const first = await writer.call('ingest', { path, data: { text: 'QA-172 passed 8 of 10 checks.' } });
  const { evidence } = await reader.call('find_sources', { query: 'QA-172', currentOnly: true });
  assert.ok(evidence.some((e) => e.id === first.id));
  const pin = async (doc, part) => {
    const {
      evidence: [r],
    } = await reader.call('read_source', { document: doc.id, revision: doc.revision, part });
    return {
      id: r.id,
      revision: r.revision,
      part: r.part,
      quote: r.text,
      role: r.role,
      sourceVersion: r.sourceVersion,
    };
  };
  const claim = await pin(task, 2),
    measurement = await pin(first, 1);
  assert.equal(claim.role, 'assistant');
  assert.equal(measurement.role, 'author');
  const verify = { name: 'verify_sources', refs: [claim, measurement] };
  const [status, check, before] = mcp([{ name: 'library_status' }, verify, { name: 'handoff' }]);
  assert.deepEqual(status.contract, reader.contract);
  assert.equal(check.valid, true); // Both passages exist. Their claims still disagree.
  const report = await writer.call('feedback', {
    task: 'QA-172',
    kind: 'observed',
    context: before.context,
    expected: 'The conversation claimed ten passing checks.',
    action: 'Compared the report with the source.',
    result: measurement.quote,
    exception: 'Two checks are unconfirmed.',
    next: 'Resolve the mismatch before handoff.',
    refs: [claim, measurement],
  });
  assert.equal(report.status, 'unreviewed');
  await writer.call('ingest', { path, data: { text: 'QA-172 passed 9 of 10 checks.' } });
  const [changed, after, lessons] = mcp([
    verify,
    { name: 'handoff' },
    { name: 'find_experience', query: 'QA-172', currentOnly: true },
  ]);
  assert.equal(changed.valid, false);
  assert.deepEqual(
    changed.checks.map((c) => c.reason),
    ['current', 'superseded'],
  );
  assert.equal(after.reports.find((r) => r.id === report.id).basis, 'historical');
  assert.deepEqual(lessons.evidence, []);
  // This optional feature is negotiated on the contributor connection. Keep
  // the exact packet across a lost response, including the original context.
  const conditional = writer.contract.capabilities.includes('source.conditional.v1');
  if (conditional) {
    const prepare = (title, restore = false) => {
      const [{ context }] = mcp([{ name: 'handoff' }]);
      return {
        path: 'retry.json',
        condition: { context, ...(restore ? { restore: true } : {}) },
        data: { title, messages: [{ role: 'user', content: title }] },
      };
    };
    const packet = prepare('Check A');
    const a = await writer.call('ingest', packet);
    const retry = await writer.call('ingest', packet);
    assert.equal(retry.replayed, true);
    assert.equal(retry.sourceVersion, a.sourceVersion);
    await writer.call('ingest', prepare('Check B'));
    await assert.rejects(writer.call('ingest', packet));
    // Simulate an explicit decision to restore A after inspecting B.
    const restored = await writer.call('ingest', prepare('Check A', true));
    assert.equal(restored.id, a.id);
    assert.notEqual(restored.sourceVersion, a.sourceVersion);
    await assert.rejects(writer.call('ingest', packet));
  }
  console.log(
    JSON.stringify({
      contract: reader.contract.id,
      version: reader.contract.version,
      isolated: true,
      duplicate: repeated.duplicate,
      conditional,
      roles: [claim.role, measurement.role],
      firstCheck: check.valid,
      afterUpdate: changed.checks.map((c) => c.reason),
      report: 'historical',
      approvedLessons: lessons.evidence.length,
    }),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
