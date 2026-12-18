import type { DocumentVersion, Knowledge, Session } from './contracts.ts';
import { KnowledgeError } from './knowledge.ts';

export const sessions: [Session, ...Session[]] = [
  { id: 'lodging', title: '差旅制度核对', question: '过夜能报多少？', kbId: 'travel' },
  { id: 'train', title: '高铁席别核对', question: '高铁能报哪种座位？', kbId: 'travel' },
];

const lodgingV1 = {
  doc_id: 'expense-policy',
  title: '差旅与报销',
  version: 1,
  markdown:
    '# 差旅与报销\n\n## 住宿标准（TRAVEL-07）\n住宿每晚最高报销 500 元。\n\n## 报销期限\n出差结束后 15 个自然日内提交报销。\n',
};
const lodgingV2 = {
  ...lodgingV1,
  version: 2,
  markdown: lodgingV1.markdown.replace('差旅与报销', '差旅与报销 🧳').replace('500', '650'),
};
const transport = {
  doc_id: 'transport-policy',
  title: '差旅交通标准',
  version: 1,
  markdown: '# 差旅交通标准\n\n## 高铁席别（TRANSPORT-02）\n高铁只可报销二等座。\n',
};

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('已停止本地知识库请求。', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(new DOMException('已停止本地知识库请求。', 'AbortError'));
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

const rules: {
  terms: RegExp;
  doc: DocumentVersion;
  quote: string;
}[] = [
  { terms: /住宿|酒店|过夜|TRAVEL-07/i, doc: lodgingV2, quote: '住宿每晚最高报销 650 元。' },
  {
    terms: /报销期限|自然日|多久.*报[销账]/,
    doc: lodgingV2,
    quote: '出差结束后 15 个自然日内提交报销。',
  },
  { terms: /高铁|席别|二等座|TRANSPORT-02/i, doc: transport, quote: '高铁只可报销二等座。' },
];

export const demoKnowledge: Knowledge = {
  async ask(kbId, question, signal) {
    await delay(420, signal);
    if (kbId !== 'travel') throw new KnowledgeError('http_404', '找不到指定的知识库。');
    const results = rules.filter((rule) => rule.terms.test(question));
    const [match] = results;
    if (!match) return { status: 'refused', reason: 'no_evidence' };
    if (results.length > 1) return { status: 'refused', reason: 'ambiguous' };
    const { doc, quote } = match;
    const start = Array.from(doc.markdown.slice(0, doc.markdown.indexOf(quote))).length;
    return {
      status: 'answered',
      answer: quote,
      citations: [
        {
          kbId,
          doc_id: doc.doc_id,
          title: doc.title,
          version: doc.version,
          quote,
          start,
          end: start + Array.from(quote).length,
        },
      ],
    };
  },

  async document(citation, signal) {
    await delay(240, signal);
    const doc = [lodgingV1, lodgingV2, transport].find(
      ({ doc_id, version }) => doc_id === citation.doc_id && version === citation.version,
    );
    if (!doc || citation.kbId !== 'travel') {
      throw new KnowledgeError('http_404', '找不到指定的文档版本。');
    }
    return doc;
  },
};
