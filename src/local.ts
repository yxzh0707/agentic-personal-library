import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type Setting = 'display-names' | 'wiki-drafts' | 'projects' | 'figures' | 'atlas';

// Optional, owner-provided data. A source or prompt never supplies a filename.
export function localData<T>(dir: string, key: Setting, max = 1024 * 1024): T | undefined {
  let fd;
  try {
    fd = openSync(
      join(dir, key + '.json'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size > max) return;
    const value = JSON.parse(readFileSync(fd, 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    return;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
