import {
  citationMatches,
  dataset,
  formatRecording,
  inspectEvidence,
  names,
  type EvidenceId,
} from './evidence.ts';

export interface Portfolio {
  title: string;
  problem: string;
  decision: string;
  myWork: string;
  reused: string;
  limits: string;
  scope: keyof typeof dataset;
  evidence: readonly EvidenceId[];
  live: readonly EvidenceId[];
  fallback: readonly EvidenceId[];
}

export function renderPage(portfolio: Portfolio, includeRecording = false): string {
  const { title, problem, decision, myWork, reused, limits, scope, evidence } = portfolio;
  const rows = evidence.map((id) => `- **${names[id]}** · \`${id}\` · ${inspectEvidence(id)}`);
  const includesCitation = evidence.includes('current') && evidence.includes('cited');
  const verified = includesCitation && citationMatches() ? '原文区间核对一致' : '原文区间待核对';

  return [
    `# ${title}`,
    problem,
    `**取舍** · ${decision}`,
    `**我负责** · ${myWork}\n\n**复用** · ${reused}\n\n**边界** · ${limits}`,
    `## 课堂证据\n\n${dataset[scope]}。列出 ${new Set(evidence).size} 条请求。${verified}。`,
    rows.join('\n'),
    includeRecording &&
      evidence.length > 0 &&
      [
        '## 附录 · 完整课堂 HTTP 记录',
        '按正文的编号查对应请求和响应。住宿回答的引用在 `current.result.citations[0]`，完整 v2 原文在 `cited.result.markdown`。',
        ['```json', formatRecording(evidence), '```'].join('\n'),
      ].join('\n\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function renderRoute(ids: readonly EvidenceId[]): string {
  return ids
    .map((id, index) => `${index + 1}. ${names[id]} · ${id} · ${inspectEvidence(id)}`)
    .join('\n');
}
