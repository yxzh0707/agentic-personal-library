// Offline release rehearsal. Only a fresh temporary checkout gets a Git index.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '..');
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'library-release-')));
const archive = 'agentic-personal-library.tar.gz';
const name = 'agentic-personal-library';
const out = join(temp, 'first');
const copy = join(temp, name);
const again = join(temp, 'second');
const env = {
  PATH: dirname(process.execPath) + ':/usr/bin:/bin',
  HOME: temp,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  LANG: 'C',
};
function run(program, args, cwd = temp) {
  return execFileSync(program, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 90_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const pack = (cwd, ...args) => run(process.execPath, ['scripts/package-source.mjs', ...args], cwd);
const git = (...args) => run('git', args, copy);
try {
  pack(root, '--out', out);
  const data = readFileSync(join(out, archive));
  const hash = createHash('sha256').update(data).digest('hex');
  assert.equal(readFileSync(join(out, 'SHA256SUMS'), 'utf8'), hash + '  ' + archive + '\n');
  const paths = run('tar', ['-tzf', join(out, archive)])
    .trimEnd()
    .split('\n');
  const names = readFileSync(join(root, '.gitignore'), 'utf8')
    .split('\n')
    .filter((s) => s.startsWith('!/') && !s.endsWith('/'))
    .map((s) => s.slice(2));
  assert.deepEqual(
    paths,
    names.map((f) => name + '/' + f),
  );
  assert.equal(new Set(paths).size, paths.length);
  run('tar', ['-xzf', join(out, archive)]);
  for (const path of names)
    assert.ok(readFileSync(join(copy, path)).equals(readFileSync(join(root, path))), path);
  const canaries = [
    'vault/private.txt',
    'src/new-file.ts',
    'test/local-extra.test.ts',
    'scripts/secret.json',
    '.local/config.json',
    '.github/workflows/local.yml',
    'channel.notes',
    '.env',
  ];
  for (const f of canaries) {
    const path = join(copy, f);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'synthetic private marker', { flag: 'wx' });
  }
  git('init', '--quiet');
  git('add', '--all');
  git('diff', '--cached', '--check');
  assert.deepEqual(git('ls-files', '-z').split('\0').filter(Boolean).sort(), names.toSorted());
  pack(copy, '--check-index', '--out', again);
  assert.ok(readFileSync(join(again, archive)).equals(data), 'clean source rebuild differs');
  assert.throws(() => pack(copy, '--out', out), /empty output/);
  const alias = join(temp, 'alias');
  symlinkSync(copy, alias);
  assert.throws(() => pack(copy, '--out', join(alias, 'src', 'unexpected')), /unlinked/);
  assert.throws(() => readFileSync(join(copy, 'src', 'unexpected')), { code: 'ENOENT' });
  const target = join(copy, 'INTERFACES.md');
  writeFileSync(target, 'changed after staging');
  assert.throws(() => pack(copy, '--check-index', '--out', join(temp, 'drift')), /differs/);
  writeFileSync(target, '/' + ['Users', 'example', 'private'].join('/'));
  assert.throws(() => pack(copy, '--out', join(temp, 'private')), /private content/);
  rmSync(target);
  symlinkSync(join(copy, canaries[0]), target);
  assert.throws(() => pack(copy, '--out', join(temp, 'linked')), /ordinary file/);
  console.log(
    JSON.stringify({
      files: paths.length,
      ignored: canaries.length,
      exactRebuild: true,
      rejects: ['nonempty output', 'index drift', 'private path', 'symlink', 'linked output ancestor'],
      sha256: hash,
    }),
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
