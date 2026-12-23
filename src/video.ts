import { ensure, validText, type Part } from './parse.ts';

function object(value: unknown, keys: string[]) {
  ensure(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).every((k) => keys.includes(k)),
    '视频摘录字段不符合格式，请把分析和建议留在整理提案中',
  );
  return value as Record<string, unknown>;
}

// Only short, checked excerpts are sources. Frame descriptions, paraphrases,
// interpretations and cross-video conclusions belong to drafts, never to idx.
export function parseVideo(bytes: Buffer) {
  ensure(bytes.length <= 2 * 1024 * 1024, '视频摘录仅接收 2 MiB 内的文字 JSON');
  const data = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), [
    'bvid',
    'title',
    'creator',
    'published',
    'duration',
    'cues',
  ]);
  const { bvid, duration, published, cues } = data;
  const title = validText(data.title, 220, '视频标题');
  const creator = validText(data.creator, 64, '视频发布者');
  ensure(typeof bvid === 'string' && /^BV[A-Za-z0-9]{10}$/.test(bvid), '无效的 B 站视频编号');
  ensure(
    typeof duration === 'number' && Number.isSafeInteger(duration) && duration > 0 && duration <= 86400,
    '请提供时长秒数',
  );
  ensure(
    typeof published === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(published) &&
      Number.isFinite(Date.parse(published)) &&
      new Date(published).toISOString().slice(0, 10) === published,
    '请使用正确的发布日期',
  );
  ensure(
    Array.isArray(cues) && cues.length >= 1 && cues.length <= 200,
    '请提供 1 到 200 条有时间点的原话或画面原字',
  );
  let last = -1;
  const parts: Part[] = cues.map((entry, i) => {
    const { second, channel, text } = object(entry, ['second', 'channel', 'text']);
    ensure(
      typeof second === 'number' &&
        Number.isSafeInteger(second) &&
        second >= 0 &&
        second < duration &&
        second >= last,
      '视频时间点越界或顺序有误',
    );
    ensure(channel === 'speech' || channel === 'screen', '只接受口播或画面文字');
    last = second;
    return {
      n: i + 1,
      role: 'author',
      at: creator + ' · ' + (channel === 'speech' ? '口播' : '画面文字'),
      time: String(Math.floor(second / 60)).padStart(2, '0') + ':' + String(second % 60).padStart(2, '0'),
      text: validText(text, 420, '视频摘录'),
    };
  });
  return {
    title,
    kind: 'web' as const,
    parts,
    info: { bvid, creator, published, duration },
    url: 'https://www.bilibili.com/zh-Hans/video/' + bvid + '/',
    warnings: ['正文为带时间点的文字摘录。完整上下文请回看 B 站原片，整理与综合另列。'],
  };
}
