import { useEffect, useState } from 'react';
import { ApiError } from './api';
import type { Citation, SourceDocument, createApi } from './api';

export function citationText(source: SourceDocument, citation: Citation) {
  const { start, end, quote } = citation;
  const characters = Array.from(source.text);
  if (
    source.sourceId !== citation.sourceId ||
    source.version !== citation.version ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start ||
    end > characters.length ||
    characters.slice(start, end).join('') !== quote
  ) {
    return null;
  }
  return {
    before: characters.slice(0, start).join(''),
    quote,
    after: characters.slice(end).join(''),
  };
}

const paragraphBreak = /\r?\n[ \t]*\r?\n/g;

function QuotedParagraph({ before, quote, after }: NonNullable<ReturnType<typeof citationText>>) {
  const previous = [...before.matchAll(paragraphBreak)].at(-1);
  const start = previous ? previous.index + previous[0].length : 0;
  const next = after.search(paragraphBreak);
  const end = next < 0 ? after.length : next;
  const prefix = before.slice(0, start).trimEnd().replace(paragraphBreak, '\n');
  const suffix = after.slice(end).trimStart().replace(paragraphBreak, '\n');
  return (
    <>
      {prefix && <span className="knowledge-source-context">{prefix}</span>}
      <span className="knowledge-quote-block">
        {before.slice(start)}
        <mark>{quote}</mark>
        {after.slice(0, end)}
      </span>
      {suffix && <span className="knowledge-source-context">{suffix}</span>}
    </>
  );
}

export function KnowledgeSource({
  api,
  workspaceId,
  sourceId,
  version,
  title,
  citation,
}: {
  api: ReturnType<typeof createApi>;
  workspaceId: string;
  sourceId: string;
  version: number;
  title: string;
  citation?: Citation;
}) {
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState<SourceDocument>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    void api.readDocument(workspaceId, sourceId, version, controller.signal).then(
      (document) => setSource(document),
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof ApiError ? reason.message : '暂时无法读取原文。');
      },
    );
    return () => controller.abort();
  }, [api, attempt, sourceId, version, workspaceId]);

  const text = source && citation ? citationText(source, citation) : undefined;

  return (
    <section className="panel knowledge-source" aria-label={citation ? '引用原文' : '资料原文'}>
      <div className="heading">
        <h2>{citation ? '引用原文' : '资料原文'}</h2>
        <span className="badge">v{version}</span>
      </div>
      <h3>{title}</h3>
      {citation && (
        <p className="knowledge-source-range">
          字符范围 [{citation.start}, {citation.end})
        </p>
      )}
      {error ? (
        <div className="knowledge-source-error" role="alert">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => {
              setError(undefined);
              setAttempt(attempt + 1);
            }}
          >
            重试读取原文
          </button>
        </div>
      ) : !source ? (
        <p role="status">正在读取原文…</p>
      ) : text === null ? (
        <p role="alert">引用范围与该版本原文不一致。</p>
      ) : (
        <blockquote className="knowledge-source-text">
          {text ? <QuotedParagraph {...text} /> : source.text}
        </blockquote>
      )}
    </section>
  );
}
