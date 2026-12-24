import { language } from './locale.ts';
import { dirname, join, resolve } from 'node:path';
import { projectId } from './projects.ts';
import { ensure } from './parse.ts';
import { project } from './storage.ts';

// Only the local owner chooses the startup binding. Never include these
// addresses or the invoking process environment in model prompts.
export function connection(dir: string, options: { mode?: unknown; project?: unknown; folder?: unknown }) {
  const { mode, folder } = options;
  const name = options.project === undefined ? undefined : projectId(options.project);
  ensure(mode === 'read-only' || mode === 'contribute' || (mode === 'owner' && !name), '请核对接入方式');
  const args = ['mcp'];
  if (name) args.push('--project', name);
  if (folder !== undefined) {
    ensure(
      name &&
        mode === 'contribute' &&
        typeof folder === 'string' &&
        folder === resolve(folder) &&
        !/[,*\x00-\x1f]/u.test(folder),
      '请在可交付的项目连接中指定独立资料目录的绝对路径',
    );
    args.push('--folder', folder);
  }
  if (mode !== 'contribute') args.push('--' + mode);
  return {
    mcpServers: {
      library: {
        command: join(project, 'library'),
        args,
        env: {
          LIBRARY_LANG: language(),
          LIBRARY_HOME: dir,
          PATH: dirname(process.execPath) + ':/usr/bin:/bin',
        },
      },
    },
  };
}
