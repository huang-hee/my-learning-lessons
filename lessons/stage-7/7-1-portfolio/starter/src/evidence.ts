import recording from './recording.json' with { type: 'json' };

export type EvidenceId = keyof typeof recording;

export const names: Record<EvidenceId, string> = {
  current: '当前住宿标准',
  cited: '按引用回读原文',
  history: '历史版本对照',
  missing: '当前库缺证据',
  ambiguous: '问题跨主题',
  forbidden: '差旅身份读财务库',
};

export const dataset = {
  classroom: '4.20 默认种子 · 虚构制度 · 差旅只读教学身份',
  unknown: '数据范围待核对',
};

export function inspectEvidence(id: EvidenceId): string {
  const { method, path, body, http, result } = recording[id];
  const request = `${method} ${path}${body ? ` 「${body.question}」` : ''}`;
  let observation: string;
  if ('markdown' in result) {
    const rule = result.markdown.split('\n').find((line) => line.startsWith('住宿每晚'));
    observation = `${result.doc_id} v${result.version} · ${rule}`;
  } else if ('error' in result) {
    observation = result.error;
  } else {
    const citation = result.citations[0];
    observation = citation
      ? `${result.answer} · ${citation.doc_id} v${citation.version} [${citation.start}, ${citation.end})`
      : `${result.reason} · 交给人工核对`;
  }
  return `${request} → HTTP ${http} · ${observation}`;
}

export function formatRecording(ids: readonly EvidenceId[]): string {
  return JSON.stringify(Object.fromEntries(ids.map((id) => [id, recording[id]])), null, 2);
}

// region verify
export function citationMatches(): boolean {
  const { current, cited } = recording;
  const citation = current.result.citations[0];
  return Boolean(
    citation &&
    current.http === 200 &&
    cited.http === 200 &&
    cited.path === `/v1/knowledge-bases/travel/documents/${citation.doc_id}/${citation.version}` &&
    citation.doc_id === cited.result.doc_id &&
    citation.version === cited.result.version &&
    citation.quote === current.result.answer &&
    Array.from(cited.result.markdown).slice(citation.start, citation.end).join('') ===
      citation.quote,
  );
}
// endregion verify
