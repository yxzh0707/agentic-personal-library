// Public acceptance tests. The agent and the MCP client are independent
// executables. No credentials, installed provider, real data or network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { invokeAgent } from '../src/agent-bridge.ts';
import { schemas } from '../src/agent-model.ts';
import { openVault, project } from '../src/storage.ts';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'library bridge '));
  const before = { ...process.env };
  t.after(() => {
    for (const key of ['LIBRARY_AGENT', 'LIBRARY_HOME', 'LIBRARY_AGENT_SESSION', 'PRIVATE_CANARY']) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const file = (name: string, body: string) => {
    const path = join(dir, name + '.cjs');
    writeFileSync(
      path,
      '#!' +
        process.execPath +
        '\n' +
        "const fs=require('node:fs'), assert=require('node:assert/strict');\n" +
        "const emit=data=>console.log(JSON.stringify({type:'result',data}));\n" +
        body,
      { mode: 0o700 },
    );
    return path;
  };
  process.env.LIBRARY_HOME = join(dir, 'vault');
  process.env.PRIVATE_CANARY = 'do-not-forward';
  return { dir, file };
}
const read = "const q=JSON.parse(fs.readFileSync(0,'utf8'));\n";
test('two interchangeable task programs receive the contract without runtime settings or storage access parameters', async (t) => {
  const { file } = fixture(t);
  for (const name of ['first agent', 'second agent']) {
    process.env.LIBRARY_AGENT = file(
      name,
      read +
        "assert.deepEqual(Object.keys(q).sort(),['images','prompt','schema','task','version','web']);" +
        "assert.equal(process.argv.length,2);assert.equal(q.version,1);assert.equal(q.task,'answer');" +
        "assert.equal(q.prompt,'handoff');assert.equal(q.web,false);assert.equal(q.images.length,0);" +
        'assert.ok(q.schema.properties.paragraphs);assert.equal(process.env.LIBRARY_HOME,undefined);' +
        'assert.equal(process.env.LIBRARY_AGENT,undefined);assert.equal(process.env.PRIVATE_CANARY,undefined);' +
        'assert.equal(process.env.LIBRARY_MCP_CONFIG,undefined);' +
        'emit({paragraphs:[{text:' +
        JSON.stringify(name) +
        ",refs:[]}],action:'none',instruction:'',calls:[]})",
    );
    const result = await invokeAgent('answer', 'handoff', schemas.answer);
    assert.deepEqual(result.data, {
      paragraphs: [{ text: name, refs: [] }],
      action: 'none',
      instruction: '',
      calls: [],
    });
    assert.deepEqual(result.visits, []);
  }
});
test('search traces are limited to public tasks and unvisited search snippets cannot certify a page', async (t) => {
  const { file } = fixture(t);
  process.env.LIBRARY_AGENT = file(
    'search',
    read +
      "console.log(JSON.stringify({type:'search',query:'handbook',results:[" +
      "{url:'https://example.org/a',opened:false,snippet:'unverified',verified:'page',page:{body:'fake'}}," +
      "{url:'https://example.org/b#top',opened:true,snippet:'checked',verified:'page',page:{body:'fake'}}]}));" +
      "emit({finding:'sample',gap:'',leads:[]})",
  );
  const result = await invokeAgent('web', 'public question', schemas.web);
  assert.deepEqual(result.queries, ['handbook']);
  assert.deepEqual(result.visits, [
    { url: 'https://example.org/b', title: 'example.org', opened: true, snippet: 'checked' },
    { url: 'https://example.org/a', title: 'example.org', opened: false, snippet: '' },
  ]);
  await assert.rejects(invokeAgent('answer', 'local', schemas.answer), /格式/);
});
test('attachments are copied under neutral names for one task and removed after exit', async (t) => {
  const { file } = fixture(t);
  process.env.LIBRARY_AGENT = file(
    'pictures',
    read +
      "assert.equal(q.task,'identify');assert.equal(q.web,false);assert.ok(!q.images[0].includes('private-name'));" +
      "assert.equal(fs.readFileSync(q.images[0],'utf8'),'fixture');emit({path:q.images[0]})",
  );
  const images = [{ bytes: Buffer.from('fixture'), name: 'private-name.png' }];
  const r = await invokeAgent('identify', 'read', {}, { images });
  assert.equal(existsSync((r.data as { path: string }).path), false);
  await assert.rejects(invokeAgent('answer', 'read', schemas.answer, { images }), /截图/);
});
test('malformed, duplicate, unavailable and cancelled responses fail closed', async (t) => {
  const { file } = fixture(t);
  delete process.env.LIBRARY_AGENT;
  await assert.rejects(invokeAgent('answer', 'local', schemas.answer), /绝对路径/);
  process.env.LIBRARY_AGENT = file(
    'bad',
    "console.error('private diagnostic');console.log('private diagnostic')",
  );
  await assert.rejects(invokeAgent('answer', 'local', schemas.answer), /格式/);
  process.env.LIBRARY_AGENT = file('wrong', 'emit({observations:[]})');
  await assert.rejects(invokeAgent('answer', 'local', schemas.answer), /格式/);
  process.env.LIBRARY_AGENT = file('two', 'emit({paragraphs:[]});emit({paragraphs:[]})');
  await assert.rejects(invokeAgent('answer', 'local', schemas.answer), /格式/);
  process.env.LIBRARY_AGENT = file('slow', 'setInterval(()=>{},10000)');
  await assert.rejects(
    invokeAgent('answer', 'local', schemas.answer, { signal: AbortSignal.timeout(120) }),
    /停止|abort|timed out/i,
  );
});
test('printing MCP config runs no agent and an interactive client receives only its own connection', (t) => {
  const { file, dir } = fixture(t);
  const vault = process.env.LIBRARY_HOME!;
  openVault(vault, true).close();
  const out = join(dir, 'client.json');
  const client = file(
    'interactive',
    'assert.equal(process.env.PRIVATE_CANARY,undefined);assert.equal(process.env.LIBRARY_AGENT,undefined);' +
      'fs.writeFileSync(' +
      JSON.stringify(out) +
      ',process.env.LIBRARY_MCP_CONFIG)',
  );
  const run = (args: string[], session: string) =>
    spawnSync('./library', ['agent', '--read-only', ...args], {
      cwd: project,
      env: { ...process.env, LIBRARY_AGENT_SESSION: session, LIBRARY_AGENT: '/not-an-agent' },
      encoding: 'utf8',
      timeout: 10000,
    });
  const printed = run(['--json'], client);
  assert.equal(printed.status, 0, printed.stderr);
  assert.equal(existsSync(out), false);
  assert.notEqual(run([], '').status, 0);
  assert.equal(run([], client).status, 0);
  const conf = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual(conf, JSON.parse(printed.stdout));
  assert.deepEqual(conf.mcpServers.library.args, ['mcp', '--read-only']);
});
test('a local binding applies only to the named checkout and default vault, with explicit opt-out', (t) => {
  const { dir } = fixture(t);
  const root = join(dir, 'checkout');
  const xdg = join(dir, 'settings');
  const folder = join(xdg, 'agentic-personal-library');
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(join(root, 'library'), readFileSync(join(project, 'library')), { mode: 0o700 });
  writeFileSync(
    join(root, 'scripts', 'agent-session.ts'),
    'console.log(JSON.stringify([process.env.LIBRARY_AGENT,process.env.LIBRARY_AGENT_SESSION]));',
  );
  const bind = (target: string) =>
    writeFileSync(join(folder, 'connection'), [target, '/task adapter', '/client', ''].join('\n'));
  function selection(env: Record<string, string> = {}) {
    const result = spawnSync(join(root, 'library'), ['agent'], {
      cwd: dir,
      env: { HOME: dir, XDG_CONFIG_HOME: xdg, PATH: process.env.PATH, ...env },
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  bind(dir);
  assert.deepEqual(selection(), [null, null]);
  bind(realpathSync(root));
  assert.deepEqual(selection(), ['/task adapter', '/client']);
  assert.deepEqual(selection({ LIBRARY_HOME: join(dir, 'other') }), [null, null]);
  assert.deepEqual(selection({ XDG_CONFIG_HOME: 'settings' }), [null, null]);
  assert.deepEqual(selection({ LIBRARY_AGENT: '' }), ['', null]);
  assert.deepEqual(selection({ LIBRARY_AGENT_SESSION: '/other' }), [null, '/other']);
});
