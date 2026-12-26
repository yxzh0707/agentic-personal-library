import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { hasNavigation } from './navigation.ts';
import { guardReading } from './personal.ts';
import { encoder, type Encoder } from './retrieval.ts';
import { vectorKey } from './semantic.ts';

export type LocalRequest = { kind: 'nav-refresh' } | { kind: 'nav-query'; id: string; text: string };

// Importing a source never opts a vault into embeddings. A completed
// background research batch follows the same rule as a workbench write.
export function requestIndexRefresh(db: DatabaseSync) {
  if (process.connected && process.env.LIBRARY_NAV_PIPE === '1' && hasNavigation(db)) {
    process.send?.({ kind: 'nav-refresh' } satisfies LocalRequest);
  }
}

// The HTTP process cannot launch programs. Only a short query can cross the
// private pipe. Original texts and user-controlled filenames never cross it.
export async function localVector(db: DatabaseSync, text: string) {
  if (!text.trim() || text.length > 350 || !hasNavigation(db)) return;
  guardReading(db, Buffer.from(text));
  if (!process.connected || !process.send || process.env.LIBRARY_NAV_PIPE !== '1') {
    try {
      return encoder().encode([text], true)[0];
    } catch {
      return;
    }
  }
  const id = randomBytes(12).toString('hex');
  return new Promise<Float32Array | undefined>((resolve) => {
    const finish = (vector?: Float32Array) => {
      clearTimeout(timer);
      process.off('message', receive);
      resolve(vector);
    };
    function receive(reply: { kind: string; id: string; values?: number[] }) {
      if (reply?.kind !== 'nav-result' || reply.id !== id) return;
      const v = reply.values;
      finish(
        Array.isArray(v) && v.length === 1024 && v.every(Number.isFinite)
          ? Float32Array.from(v)
          : undefined,
      );
    }
    const timer = setTimeout(() => finish(), 15000);
    process.on('message', receive);
    process.send!({ kind: 'nav-query', id, text } satisfies LocalRequest, (err) => {
      if (err) finish();
    });
  });
}
export function queryEncoder(text: string, vector: Float32Array): Encoder {
  return {
    key: vectorKey,
    encode: (texts, query) => {
      if (!query || texts.length !== 1 || texts[0] !== text) throw Error('查询与向量不匹配');
      return [vector];
    },
  };
}
