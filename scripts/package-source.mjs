// A local, allowlisted source export. No Git history, user configuration or data.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const files = {
  '.': '.gitignore .prettierrc.json LICENSE README.md README.en.md INTERFACES.md RELATED.md TRIALS.md library package-lock.json package.json tsconfig.json',
  '.github': 'CONTRIBUTING.md SECURITY.md',
  '.github/workflows': 'ci.yml',
  scripts:
    'agent-example.mjs trial-example.mjs library-client.mjs package-source.mjs verify-source.mjs agent-session.ts agent-runner.ts verify-quote.ts related-source.ts bge.py install-model.py local.sb model.json requirements.txt workbench.ts',
  src: `agent-protocol.ts source-check.ts agent-actions.ts audit.ts clusters.ts filing.ts agent-bridge.ts agent-tasks.ts connection.ts feedback.ts mcp.ts sync.ts groups.ts navigation.ts query.ts agent-input.ts agent-model.ts agent-tools.ts answer.ts brief.ts assistant.ts atlas.ts cli.ts clipping.ts collection.ts desk.ts evidence.ts
       download.ts en.ts locale.ts experience.ts experiment-format.ts experiment-frontier.ts experiments.ts strategies.ts identifiers.ts intake.ts knowledge.ts launch-workbench.ts local.ts online.ts parse.ts personal.ts
       projects.ts lexical.ts read-model.ts reading-copy.ts reading-feed.ts research-archive.ts reading.ts reflection.ts report.ts research.ts retrieval.ts review-desk.ts
       review.ts semantic.ts storage.ts studies.ts study-index.ts tool-contract.ts trial-state.ts trials.ts twitter-runner.ts twitter.ts video.ts wiki.ts workbench.ts x.ts`,
  test: 'adapter.test.mjs source-contract.test.ts trials.test.ts experiment-frontier.test.ts navigation.test.ts parse.test.ts personal.test.ts strategies.test.ts studies.test.ts workbench.test.ts retrieval-pipeline.test.ts related-source.test.ts agent-bridge.test.ts framework.test.ts feed.test.ts diagrams.test.ts agent-actions.test.ts clusters.test.ts curation.test.ts language.test.ts language.browser.ts research.test.ts text-fixtures.ts',
  web: `project.js feed.js feed.css filing.js filing.css app.js diagram.css diagram-frame.js diagrams.js assistant.css assistant.js research.js atlas.css atlas.js common.js decisions.css decisions.js experiments.css experiments.js strategies.css strategies.js graph.js
       collection.css collection.js palette.css shelf.js navigation.js prose.js study.css en.js i18n.js
       guide.js icons.js index.html intake.js links.css links.js main.js mark.svg personal.css personal.js
       reader.js sources.js study.js style.css theme.js ui.js wiki.css wiki.js workbench.css workbench.html workbench.js`,
};
const root = resolve(import.meta.dirname, '..');
const list = Object.entries(files)
  .flatMap(([dir, names]) => names.split(/\s+/).map((n) => join(dir, n)))
  .sort();
function ignores(list) {
  const directories = new Set();
  for (const file of list) {
    if (!file.split('/').every((part) => /^\.?[a-zA-Z0-9_-][.a-zA-Z0-9_-]*$/.test(part)))
      throw Error('Expected a literal source path: ' + file);
    for (let parent = dirname(file); parent !== '.'; parent = dirname(parent)) directories.add(parent);
  }
  return [
    '# Explicit allowlist. Review new source paths before adding exceptions.',
    '# Everything is private by default, even new files in source directories.',
    '*',
    '',
    '# Traverse these directories without allowing arbitrary children.',
    ...[...directories].sort().map((name) => '!/' + name + '/'),
    '',
    '# Individual source files only.',
    ...list.map((name) => '!/' + name),
    '',
    '# Local data, machine settings and credentials stay private.',
    '/vault/',
    '/.local/',
    '/.codex/',
    '/PERSISTENT.md',
    '/.agents/',
    '/AGENTS.md',
    '/design.md',
    '/docs/',
    '/examples/',
    '/data/',
    '/reports/',
    '/experiments/',
    '/backups/',
    '.env*',
    '.npmrc',
    '.netrc',
    '.ssh/',
    '.aws/',
    'auth.json',
    'credentials*',
    'secrets*',
    '*.pem',
    '*.key',
    '*.p12',
    '*.pfx',
    'id_rsa*',
    'id_ed25519*',
    'cookies*',
    '*.sqlite*',
    '*.db',
    '*.db-*',
    '*.log',
    '*.bak',
    '*.tgz',
    '*.tar.gz',
    '*.onnx',
    '*.safetensors',
    '*.gguf',
    'node_modules/',
    'coverage/',
    '__pycache__/',
    '.DS_Store',
    '',
  ].join('\n');
}
const ignore = ignores(list);
const ignorePath = join(root, '.gitignore');
const { values, positionals } = parseArgs({
  options: {
    'check-index': { type: 'boolean' },
    'write-ignore': { type: 'boolean' },
    out: { type: 'string' },
  },
  allowPositionals: true,
});
const checkIndex = !!values['check-index'];
if (
  positionals.length > Number(checkIndex) ||
  (values['write-ignore'] && (checkIndex || values.out !== undefined)) ||
  values.out === ''
)
  throw Error('Use --write-ignore or [--check-index [directory]] [--out empty-directory]');
if (values['write-ignore']) {
  const stat = lstatSync(ignorePath, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error('Refusing linked .gitignore');
  writeFileSync(ignorePath, ignore);
  process.exit(0);
}
if (readFileSync(ignorePath, 'utf8') !== ignore)
  throw Error('Review the file list and run node scripts/package-source.mjs --write-ignore');
// The private documentation, extra tests and runtime data stay untracked.
const destination = positionals[0] ? realpathSync(positionals[0]) : root;
if (checkIndex) {
  if (
    execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: destination, encoding: 'utf8' }).trim() !==
    destination
  )
    throw Error('Select the repository root');
  const staged = execFileSync('git', ['ls-files', '--stage', '-z'], { cwd: destination, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const expected = list.map((file) => (executable(file) ? '100755' : '100644') + ' ' + file);
  const actual = staged.map((s) => s.replace(/^([0-9]+) [a-f0-9]+ 0\t/, '$1 '));
  if (actual.length !== expected.length || actual.sort().join('\n') !== expected.sort().join('\n'))
    throw Error('Git index differs from the reviewed source paths or modes. Inspect git ls-files --stage.');
}
function executable(file) {
  return file === 'library';
}
// Explicit exports use fresh directories. Keep the legacy default for existing
// local release scripts. Validate each new parent before creating its children.
function releaseDirectory(dir) {
  const info = lstatSync(dir, { throwIfNoEntry: false });
  if (!info) {
    releaseDirectory(dirname(dir));
    mkdirSync(dir, { mode: 0o700 });
  } else if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(dir) !== dir)
    throw Error('Expected an unlinked release directory');
}
const destinationPath = values.out ? resolve(values.out) : join(root, '.local', 'release');
// macOS mktemp commonly returns /var/... or /tmp/... . Resolve the system
// alias only. A link at any lower level must still fail before mkdir.
const folder =
  process.platform === 'darwin'
    ? destinationPath.replace(/^\/(var|tmp)(?=\/)/, (prefix) => realpathSync(prefix))
    : destinationPath;
releaseDirectory(folder);
if (values.out && readdirSync(folder).length) throw Error('Select an empty output directory');
const temp = mkdtempSync(join(folder, 'build-'));
const archive = 'agentic-personal-library.tar.gz';
const binaryOrPrivate =
  /\0|\/(?:Users|home)\/[\w.-]+\/|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:sk-|ghp_|github_pat_)[\w-]{24,}|https?:\/\/[^\s/@:]+:[^\s/@]+@/;
// Limit this writer to the reviewed ASCII paths and ordinary files above.
// GNU tar and BSD tar encode user names, octal numbers and end padding
// differently even for identical input. Use one fixed POSIX ustar layout.
function ustar(file, content) {
  const header = Buffer.alloc(512);
  const path = 'agentic-personal-library/' + file;
  if (Buffer.byteLength(path) > 100) throw Error('Archive path too long: ' + file);
  header.write(path, 0, 'ascii');
  function octal(value, start, digits) {
    const octets = value.toString(8);
    if (octets.length > digits) throw Error('Archive value too large');
    header.write(octets.padStart(digits, '0'), start, 'ascii');
  }
  octal(executable(file) ? 0o755 : 0o644, 100, 7);
  octal(0, 108, 7);
  octal(0, 116, 7);
  octal(content.length, 124, 11);
  octal(946684800, 136, 11);
  header.fill(32, 148, 156);
  header.write('0', 156);
  header.write('ustar', 257);
  header.write('00', 263);
  octal(header.reduce((a, b) => a + b, 0), 148, 6);
  header[154] = 0;
  return [header, content, Buffer.alloc((512 - (content.length % 512)) % 512)];
}
try {
  const chunks = [];
  for (const file of list) {
    const src = join(root, file);
    const info = lstatSync(src);
    if (realpathSync(src) !== src || !info.isFile() || info.nlink !== 1)
      throw Error('Not an ordinary file: ' + file);
    const content = readFileSync(src);
    if (file === 'package-lock.json') {
      for (const dep of Object.values(JSON.parse(content.toString('utf8')).packages)) {
        if (dep.resolved && !dep.resolved.startsWith('https://registry.npmjs.org/'))
          throw Error('Unexpected package registry');
      }
    }
    const cleanText = new TextDecoder('utf-8', { fatal: true }).decode(content);
    if (binaryOrPrivate.test(cleanText)) throw Error('Check private content: ' + file);
    if (
      checkIndex &&
      !content.equals(
        execFileSync('git', ['cat-file', 'blob', ':' + file], {
          cwd: destination,
          maxBuffer: 16 * 1024 * 1024,
        }),
      )
    )
      throw Error('Git index differs from the reviewed working file: ' + file);
    chunks.push(...ustar(file, content));
  }
  chunks.push(Buffer.alloc(1024));
  const output = gzipSync(Buffer.concat(chunks), { level: 9 });
  output[9] = 255; // RFC 1952 operating system: unspecified on every platform.
  const digest = createHash('sha256').update(output).digest('hex');
  writeFileSync(join(temp, archive), output, { flag: 'wx', mode: 0o600 });
  renameSync(join(temp, archive), join(folder, archive));
  if (values.out)
    writeFileSync(join(folder, 'SHA256SUMS'), digest + '  ' + archive + '\n', { flag: 'wx', mode: 0o600 });
  console.log(list.length + ' files · SHA-256 ' + digest + '\n' + join(folder, archive));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
