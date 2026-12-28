// Copy this transport to a trusted host. It needs only Node built-ins and a
// configured CLI. Keep command, home, project and permissions out of model input.
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { lstatSync, realpathSync } from 'node:fs';

const object = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
function requireValue(value, message) {
  if (!value) throw new Error(message);
}
// A writable file changes length and time during normal operation. Keep the
// identity of the root and, when present, the local database. Other providers
// can use a different storage engine without importing any server modules.
function bindingOf(command, home) {
  const identify = (path, kind) => {
    const s = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!s && kind !== 'command') return null;
    if (!s || (kind === 'root' ? !s.isDirectory() : !s.isFile())) throw Error();
    if (kind === 'database' && s.nlink !== 1n) throw Error();
    return [
      realpathSync(path),
      s.dev,
      s.ino,
      s.birthtimeNs,
      ...(kind === 'command' ? [s.mtimeNs, s.size, s.ctimeNs] : []),
    ].map(String);
  };
  try {
    return JSON.stringify([
      identify(command, 'command'),
      identify(home, 'root'),
      identify(join(home, 'library.sqlite'), 'database'),
    ]);
  } catch {
    throw new Error('Cannot verify the library binding. Check the CLI and initialized vault.');
  }
}
export async function connectLibrary({
  command,
  home,
  project,
  allow,
  requireCapabilities = [],
  readOnly = true,
  language = 'en',
}) {
  requireValue(isAbsolute(command) && isAbsolute(home), 'Use absolute paths to the trusted CLI and vault');
  requireValue(
    project === undefined ||
      (typeof project === 'string' &&
        project.length <= 64 &&
        /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(project)),
    'Invalid project binding',
  );
  requireValue(
    typeof readOnly === 'boolean' &&
      ['en', 'zh'].includes(language) &&
      Array.isArray(requireCapabilities) &&
      requireCapabilities.every((v) => typeof v === 'string' && v.length),
    'Invalid connection settings',
  );
  requireValue(
    Array.isArray(allow) &&
      allow.length &&
      allow.every((name) => typeof name === 'string' && name !== 'request_decision'),
    'Select the tools this client may use',
  );
  const args = [...(readOnly ? ['inspect'] : [])];
  const options = [...(project ? ['--project', project] : []), '--json'];
  const permitted = new Set(allow);
  const env = {
    LIBRARY_HOME: home,
    LIBRARY_LANG: language,
    HOME: homedir(),
    PATH: dirname(process.execPath) + ':/usr/bin:/bin',
  };
  const binding = bindingOf(command, home);
  function verifyBinding() {
    if (bindingOf(command, home) !== binding) {
      throw new Error('Library binding changed. Reconnect explicitly and check the previous result.');
    }
  }
  function send(operation, input = '') {
    return new Promise((resolve, reject) => {
      verifyBinding();
      const child = execFile(
        command,
        [...args, operation, ...options],
        {
          encoding: 'utf8',
          timeout: 30_000,
          maxBuffer: 2 * 1024 * 1024,
          windowsHide: true,
          env,
        },
        (error, stdout) => {
          // A transport error after writing is an unknown outcome. Do not
          // automatically resend it or share stderr, input or private paths.
          try {
            verifyBinding();
          } catch (e) {
            return reject(e);
          }
          if (error) return reject(new Error('Library request failed. Recheck binding and state.'));
          try {
            const result = JSON.parse(stdout);
            if (object(result) && !Object.hasOwn(result, 'error')) return resolve(result);
          } catch {}
          reject(new Error('Unexpected library response'));
        },
      );
      child.stdin?.on('error', () => {}).end(input);
    });
  }
  const needed = [...requireCapabilities];
  const { contract, tools, mode, folder, ownerConfirmation } = await send('tools');
  requireValue(
    contract?.id === 'personal-library.tools' &&
      contract.version === 1 &&
      Array.isArray(contract.capabilities) &&
      needed.every((key) => contract.capabilities.includes(key)) &&
      Array.isArray(tools) &&
      folder === false &&
      ownerConfirmation === false &&
      mode === (readOnly ? 'read-only' : 'contribute'),
    'Unsupported library contract',
  );
  const catalog = new Map(tools.map((t) => [t.name, t]));
  for (const name of [...permitted, 'library_status']) {
    const tool = catalog.get(name);
    requireValue(
      tool?.inputSchema?.additionalProperties === false &&
        (!readOnly || tool.annotations?.readOnlyHint === true),
      'Requested tool is unavailable in this binding',
    );
  }
  const status = await send('tool', JSON.stringify({ name: 'library_status' }));
  requireValue(
    status.contract?.id === contract.id &&
      status.contract.version === contract.version &&
      Array.isArray(status.contract.capabilities) &&
      needed.every((key) => status.contract.capabilities.includes(key)) &&
      status.access?.mode === mode &&
      status.access.folder === false &&
      status.access.project === project &&
      status.access.ownerConfirmation === false,
    'Library status does not match this connection',
  );
  const limit = readOnly ? 1024 * 1024 : 26 * 1024 * 1024;
  async function call(name, values = {}) {
    requireValue(permitted.has(name), 'Tool is outside this client allowlist');
    // Validate the serialized object too. Prevent custom toJSON methods from
    // replacing host bindings or rewriting the selected operation.
    const args = JSON.parse(JSON.stringify(values));
    const spec = catalog.get(name).inputSchema;
    requireValue(
      object(args) &&
        !Object.hasOwn(args, 'name') &&
        Object.keys(args).every((k) => Object.hasOwn(spec.properties, k)) &&
        spec.required.every((k) => Object.hasOwn(args, k)),
      'Check tool arguments against the bound schema',
    );
    const payload = JSON.stringify({ name, ...args });
    requireValue(Buffer.byteLength(payload) <= limit, 'Request too large');
    return send('tool', payload);
  }
  return {
    contract,
    status,
    call,
    tools: [...permitted].map((name) => structuredClone(catalog.get(name))),
  };
}
