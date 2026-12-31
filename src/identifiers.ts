// One spelling rule for ingestion, phrase matching and old passage edges.
// A terminal full stop is punctuation, but the dot in BR-17.4a is not.
const record =
  /(?<![a-z0-9_-])(?:[a-z]{1,24}[-_])+\d[a-z0-9]*(?:\.\d[a-z0-9]*|[-_][a-z0-9]+)*(?![a-z0-9_-]|\.\d)/g;
// Three or more numeric components distinguish a version from an ordinary
// decimal. Keep v, prerelease labels and build numbers when present.
const version =
  /(?<![a-z0-9_+-]|\d\.)v?\d+(?:\.\d+){2,}(?:[+-][a-z0-9]+(?:[._+-][a-z0-9]+)*)?(?![a-z0-9_+%-]|\.\d)/g;
export const fold = (t: string) => t.normalize('NFKC').toLowerCase();
export function recordCodes(value: string) {
  const text = fold(value);
  return [...new Set([...(text.match(record) ?? []), ...(text.match(version) ?? [])])];
}

// Match the cited occurrence against the original passage, even when the
// quote or the supplied sample cuts a longer code in half.
export function quotedCodes(text: string, sample: string, quote: string, codes: string[]) {
  if (!quote || !text.startsWith(sample)) return false;
  const whole = fold(text);
  const spans = [...whole.matchAll(record), ...whole.matchAll(version)];
  for (let i = sample.indexOf(quote); i >= 0; i = sample.indexOf(quote, i + 1)) {
    // Keep verbatim occurrences distinct. Compatibility normalization can change offsets.
    const start = fold(sample.slice(0, i)).length,
      end = start + fold(quote).length;
    if (
      codes.every((code) =>
        spans.some((m) => m[0] === code && m.index >= start && m.index + code.length <= end),
      )
    )
      return true;
  }
  return false;
}

// FTS token boundaries depend on ICU and punctuation. Keep the original
// spelling (including sign, leading zeros and trailing precision) instead of
// round-tripping through a floating point value. A digit in a name or date
// is not a separate quantity. Scan each contiguous word only once.
const word = String.raw`[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9_]`;
const tail = new RegExp(word + '*(?:[.+/-]' + word + '+)*', 'uy');
const atom = new RegExp(
  String.raw`[+-]?(?:\d{1,3}(?:,\d{3})+(?!\d)|\.\d+|${word}+)(?:[.+-]${word}+)*`,
  'gu',
);
const value = /[+-]?(?:(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/y;
const joiner = /[ \t]*(?:[×x~–—:/-]|t(?=\d\d:\d\d)|,(?=[ \t]*[+-]?\d+\.\d))[ \t]*/y;
// Restrict measurements to common spellings. A word following a number in
// running prose must not automatically become a unit.
const measure =
  /[ \t]*(?:[%‰倍×]|[千百十万亿]?(?:美元|元)|小时|分钟|公斤|公里|(?:微|毫|厘|千|公)?(?:米|克|秒|升)(?:\/(?:秒|小时))?|年|月|日|天|周|次|件|份|个|台|人|度|(?:°[cf]?|px|fps|min|[kmg]i?b|[μunmckgt]?(?:hz|pa|g|s|m[23]?|l|w|v|a)|x)(?:\/(?:s2?|h|min|m[23]?))?(?![a-z0-9_]|[.+/][a-z0-9_]|-[a-z_]))/y;
type NumberSpan = { start: number; end: number; base: string; unit: string };

function at(pattern: RegExp, text: string, index: number) {
  pattern.lastIndex = index;
  return pattern.exec(text)?.[0] ?? '';
}

function numbersIn(text: string) {
  const result: NumberSpan[] = [];
  if (!/\d/.test(text)) return result;
  const scan = new RegExp(atom);
  for (let match; (match = scan.exec(text));) {
    if (!/\d/.test(match[0])) continue;
    const start = match.index;
    let base = at(value, text, start);
    let end = start + base.length;
    let unit = '';
    if (base) {
      for (;;) {
        // In a dimension, x joins the numbers. At the end of a scalar it
        // denotes a multiplier. A range may repeat units on both endpoints.
        let separator = at(joiner, text, end);
        let next = separator && at(value, text, end + separator.length);
        if (!next) {
          const suffix = at(measure, text, end);
          if (!suffix) break;
          unit = suffix.trim().replace(/^[x倍]$/, '×');
          end += suffix.length;
          separator = at(joiner, text, end);
          next = separator && at(value, text, end + separator.length);
        }
        if (!next) break;
        // A coordinate pair has two bare decimals. In “1.2 kg, 2.3%”
        // the comma separates measurements, even after width folding.
        if (
          separator.trim() === ',' &&
          (unit || !base.includes('.') || at(measure, text, end + separator.length + next.length))
        )
          break;
        base += unit + separator.trim().replace('x', '×') + next;
        unit = '';
        end += separator.length + next.length;
      }
    }
    const rest = !unit && base ? at(tail, text, end) : '';
    if (!base || rest || end < scan.lastIndex) {
      // A longer spelling such as v1.2, 2kgf, 1.2-rc.1 or the last word
      // in an unknown compound wins. Never admit its numeric prefix.
      end = Math.max(scan.lastIndex, end + rest.length);
      base = text.slice(start, end);
      const suffix = at(measure, text, end);
      unit = suffix.trim().replace(/^[x倍]$/, '×');
      end += suffix.length;
    }
    result.push({ start, end, base, unit });
    scan.lastIndex = end;
  }
  return result;
}
const normalizeNumbers = (text: string) => fold(text).replaceAll('−', '-');

// Hints for the reader, never a judgment of truth. Require the same
// wording, boundary, and unit around a single scalar in two originals.
// Leave dates, ranges, other identifiers and paraphrases to the reader.
export function measurementPairs<T>(rows: { id: string; group: string; text: string; ref: T }[]) {
  const first = new Map<string, { id: string; value: number; ref: T }>();
  const seen = new Set<string>();
  const pairs: [T, T][] = [];
  for (const { id, group, text, ref } of rows) {
    for (const line of text.split('\n')) {
      if (!/\p{Number}/u.test(line) || /^\s*(?:[#>|]|\x60|~~~)/u.test(line)) continue;
      const normalized = normalizeNumbers(line)
        .replace(/\bmilliseconds?\b/g, 'ms')
        .replace(/\bseconds?\b/g, 's')
        .replace(/\bminutes?\b/g, 'min')
        .replace(/\s+/g, ' ')
        .trim();
      const [n, other] = numbersIn(normalized);
      if (
        !n ||
        other ||
        !n.unit ||
        /^(年|月|日|周|天)$/.test(n.unit) ||
        !/^[+-]?\d{1,12}(?:\.\d{1,8})?$/.test(n.base)
      )
        continue;
      const prefix = normalized.slice(0, n.start).trimEnd();
      const suffix = normalized.slice(n.end).trimStart();
      if ((prefix + suffix).replace(/[^\p{L}]/gu, '').length < 4) continue;
      const key = JSON.stringify([group, prefix, n.unit, suffix]);
      const prior = first.get(key);
      const value = Number(n.base);
      if (!prior) first.set(key, { id, value, ref });
      else if (prior.id !== id && prior.value !== value && !seen.has(key)) {
        if (!pairs.some(([a, b]) => a === prior.ref && b === ref)) pairs.push([prior.ref, ref]);
        seen.add(key);
        if (pairs.length === 4) return pairs;
      }
    }
  }
  return pairs;
}

export function measuredValues(text: string) {
  return numbersIn(normalizeNumbers(text))
    .filter((n) => n.unit === '%' || n.unit === '×' || n.base.includes('%'))
    .map((n) => n.base + n.unit);
}

export function numericAnchors(query: string) {
  const refs = numbersIn(normalizeNumbers(query));
  if (!refs.length) return;
  // A context word such as turn24 can help rank an explicit measurement.
  // It must not become a second required measurement. Keep dotted labels
  // (v1.2), signed quantities and standalone mixed-word lookups intact.
  const quantities = refs.filter((r) => /^[+-]?\.?\d|[._-]\d/.test(r.base));
  const required = quantities.length ? quantities : refs;
  const keys = [...new Set(required.map((r) => r.base + r.unit))];
  const extract = (s: string) =>
    numbersIn(normalizeNumbers(s)).flatMap((r) => (r.unit ? [r.base, r.base + r.unit] : [r.base]));
  // Every explicitly requested value must be in the same passage. A bare
  // number may occur with a unit, a qualified number requires that unit.
  function matches(s: string) {
    const present = new Set(extract(s));
    return keys.every((k) => present.has(k));
  }
  return { keys, extract, matches, numeric: true as const };
}

// Offset arithmetic applies only to ASCII and fullwidth equivalents, each
// of which occupies one UTF-16 unit before and after normalization.
const character = /[a-zA-Z0-9._+\-ａ-ｚＡ-Ｚ０-９．＿＋－]/u;
export function splitIdentifier(left: string, right: string) {
  let start = left.length,
    end = 0;
  while (start && character.test(left[start - 1])) start--;
  while (end < right.length && character.test(right[end])) end++;
  if (start !== left.length && end) {
    const text = fold(left.slice(start) + right.slice(0, end));
    const boundary = left.length - start;
    for (const pattern of [record, version]) {
      for (const { index, 0: code } of text.matchAll(pattern)) {
        if (index < boundary && index + code.length > boundary)
          return { before: boundary - index, after: index + code.length - boundary };
      }
    }
  }
  // A unit can expand under NFKC (e.g. ℃). Translate only the affected
  // edge back to UTF-16 so that existing passage offsets stay untouched.
  const a = normalizeNumbers(left);
  const edge = numbersIn(a + normalizeNumbers(right)).find((r) => r.start < a.length && r.end > a.length);
  if (!edge) return;
  function width(s: string, needed: number, fromEnd = false) {
    let n = 0;
    while (needed > 0 && n < s.length) {
      needed -= fold(s[fromEnd ? s.length - 1 - n : n]).length;
      n++;
    }
    return n;
  }
  return { before: width(left, a.length - edge.start, true), after: width(right, edge.end - a.length) };
}
