import type { Citation, Document } from './contract.ts';

export type Evidence =
  | { ok: true; limitYuan: number }
  | { ok: false; reason: 'missing_evidence' | 'conflicting_evidence' };

function isLodgingSection(prefix: string): boolean {
  let fence = '';
  let heading = '';
  for (const line of prefix.split(/\r?\n/u)) {
    const [, marker = '', rest = ''] = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line) ?? [];
    if (fence) {
      if (marker.startsWith(fence) && /^[ \t]*$/u.test(rest)) fence = '';
      continue;
    }
    if (marker && (marker.startsWith('~') || !rest.includes('`'))) {
      fence = marker;
      continue;
    }
    if (/^ {0,3}#{1,6}(?:[ \t]|$)/u.test(line)) {
      heading = line
        .trim()
        .replace(/[ \t]+#+$/u, '')
        .trimEnd();
    }
  }
  return fence === '' && heading === '## 住宿标准（TRAVEL-07）';
}

export function resolveEvidence(documents: readonly Document[], citation: Citation): Evidence {
  if (citation.kbId !== 'travel' || citation.docId !== 'expense-policy') {
    return { ok: false, reason: 'missing_evidence' };
  }

  const matching = documents.filter(
    ({ kbId, docId, version }) =>
      kbId === citation.kbId && docId === citation.docId && version === citation.version,
  );
  if (matching.length > 1) return { ok: false, reason: 'conflicting_evidence' };

  const source = matching[0];
  if (!source) return { ok: false, reason: 'missing_evidence' };

  const codePoints = Array.from(source.markdown);
  const { start, end, quote } = citation;
  const amount = /^住宿每晚最高报销 ([1-9]\d*) 元。$/u.exec(quote);
  const limitYuan = Number(amount?.[1]);
  const prefix = codePoints.slice(0, start).join('');
  const suffix = codePoints.slice(end).join('');
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > codePoints.length ||
    codePoints.slice(start, end).join('') !== quote ||
    (prefix.length > 0 && !prefix.endsWith('\n')) ||
    (suffix.length > 0 && !/^\r?\n/u.test(suffix)) ||
    !Number.isSafeInteger(limitYuan)
  ) {
    return { ok: false, reason: 'conflicting_evidence' };
  }

  if (!isLodgingSection(prefix)) {
    return { ok: false, reason: 'missing_evidence' };
  }
  return { ok: true, limitYuan };
}
