import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { KnowledgeDocument, KnowledgeVersion, createApi } from './api';
import { KnowledgeSource } from './KnowledgeSource';
import { useDirtyReport } from './useDirtyReport';

const sampleTitle = '差旅管理办法';
const sampleText = [
  '第四章 住宿标准',
  '第 4.1 条 出差住宿按城市标准执行。',
  '第 4.2 条 上海住宿每晚上限 650 元。超出部分须补充说明。',
  '第 4.3 条 以真实有效的住宿凭证报销。',
].join('\n\n');
const maxBytes = 32_000;

export type DocumentDraft = { title: string; text: string };

export function ImportDocument({
  initial,
  existing,
  busy,
  error,
  onEdit,
  save,
  back,
  onDirtyChange,
}: {
  initial: DocumentDraft;
  existing?: KnowledgeDocument;
  busy: boolean;
  error?: string;
  onEdit: () => void;
  save: (draft: DocumentDraft) => void;
  back: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [reading, setReading] = useState(false);
  const [fileName, setFileName] = useState('');
  const [fileError, setFileError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  useDirtyReport(draft.title !== initial.title || draft.text !== initial.text, onDirtyChange);
  const tooLarge = new TextEncoder().encode(draft.text).length > maxBytes;
  const titleTooLong = Array.from(draft.title.trim()).length > 80;
  const editable = !busy && !reading;
  const valid =
    editable && Boolean(draft.title.trim() && draft.text.trim()) && !tooLarge && !titleTooLong;

  function update(next: DocumentDraft) {
    setDraft(next);
    setFileError('');
    onEdit();
  }

  async function upload(file: File) {
    if (!/\.(?:txt|md)$/i.test(file.name) || file.size > maxBytes) {
      setFileError('请选择 32,000 字节以内的 .txt 或 .md 文件。');
      return;
    }
    setReading(true);
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await file.arrayBuffer(),
      );
      update({
        title: existing ? draft.title : draft.title || file.name.replace(/\.[^.]+$/, ''),
        text,
      });
      setFileName(file.name);
    } catch {
      setFileError('无法读取文件，请选择使用 UTF-8 编码的文本。');
    } finally {
      setReading(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (valid) save({ title: draft.title.trim(), text: draft.text });
  }

  return (
    <div className="view knowledge-import">
      <small className="muted">知识库</small>
      <div>
        <h1>{busy ? '正在索引' : error ? '导入失败' : existing ? '导入新版本' : '导入资料'}</h1>
        <p className="muted">
          {busy
            ? '索引完成后即可检索该版本。'
            : fileName
              ? '确认文件中的标题和正文，再开始导入。'
              : existing
                ? '同名资料会生成新版本，旧版本仍可查看。'
                : '粘贴正文，或上传纯文本、Markdown 文件。'}
        </p>
      </div>
      {busy && (
        <div className="panel" role="status">
          <strong>{draft.title}</strong>
          <p>正在处理正文并生成索引…</p>
        </div>
      )}
      <form className="panel entry-form knowledge-import-form" onSubmit={submit} hidden={busy}>
        {error && (
          <div className="knowledge-feedback" data-tone="warning" role="alert">
            <strong>索引生成失败</strong>
            <p>{error} 导入内容已保留，可以重试或修改后重新导入。</p>
          </div>
        )}
        {fileName && (
          <div className="knowledge-feedback knowledge-file" role="status">
            <strong>{fileName}</strong>
            <p>{/\.md$/i.test(fileName) ? '已读取 Markdown 文件。' : '已读取纯文本文件。'}</p>
          </div>
        )}
        <label htmlFor="document-title">资料标题</label>
        <input
          id="document-title"
          placeholder="输入资料标题"
          disabled={!editable}
          readOnly={Boolean(existing)}
          value={draft.title}
          onChange={(event) => update({ ...draft, title: event.currentTarget.value })}
        />
        <div className="actions" hidden={Boolean(fileName)}>
          <input
            type="file"
            aria-label="上传纯文本或 Markdown 文件"
            ref={fileInput}
            accept=".txt,.md,text/plain,text/markdown"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void upload(file);
            }}
          />
          <button type="button" disabled={!editable} onClick={() => fileInput.current?.click()}>
            {reading ? '正在读取文件…' : '选择文件'}
          </button>
          <button
            type="button"
            className="knowledge-tinted"
            disabled={!editable}
            onClick={() =>
              update({
                title: existing ? draft.title : sampleTitle,
                text:
                  existing?.title === sampleTitle && existing.activeVersion === 1
                    ? sampleText.replace('650 元', '700 元')
                    : sampleText,
              })
            }
          >
            填入差旅示例
          </button>
        </div>
        {fileError && <p role="alert">{fileError}</p>}
        <label htmlFor="document-text">资料正文</label>
        <textarea
          id="document-text"
          placeholder="粘贴内容，支持 Markdown。"
          disabled={!editable}
          rows={fileName ? 8 : 4}
          value={draft.text}
          onChange={(event) => update({ ...draft, text: event.currentTarget.value })}
        />
        {tooLarge && <p role="alert">资料正文不得超过 32,000 字节。</p>}
        {titleTooLong && <p role="alert">资料标题不得超过 80 个字符。</p>}
        <div className="actions">
          <button type="submit" className="primary" disabled={!valid}>
            {error ? '重试导入' : '开始导入'}
          </button>
          <button
            type="button"
            className="knowledge-quiet"
            disabled={!editable}
            onClick={fileName ? () => setFileName('') : back}
          >
            {fileName ? '返回导入' : '取消'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function DocumentVersions({
  api,
  workspaceId,
  document,
  canWrite,
  busy,
  requestRollback,
}: {
  api: ReturnType<typeof createApi>;
  workspaceId: string;
  document: KnowledgeDocument;
  canWrite: boolean;
  busy: boolean;
  requestRollback: (version: number) => void;
}) {
  const [preview, setPreview] = useState<number>();
  return (
    <div className="knowledge-documents">
      <section className="panel knowledge-document" aria-label="资料版本">
        <DocumentHeading document={document} />
        <ul className="knowledge-versions">
          {[...document.versions]
            .sort((a, b) => b.version - a.version)
            .map((item) => (
              <li key={item.version}>
                <div>
                  <h3>v{item.version}</h3>
                  <VersionMetadata item={item} />
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="knowledge-quiet"
                    aria-expanded={preview === item.version}
                    aria-label={`${preview === item.version ? '收起原文' : '查看原文'} v${item.version}`}
                    onClick={() => setPreview(preview === item.version ? undefined : item.version)}
                  >
                    {preview === item.version ? '收起原文' : '查看原文'}
                  </button>
                  {item.version === document.activeVersion ? (
                    <span className="badge" data-state="completed">
                      当前
                    </span>
                  ) : (
                    canWrite && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => requestRollback(item.version)}
                      >
                        回滚到 v{item.version}
                      </button>
                    )
                  )}
                </div>
              </li>
            ))}
        </ul>
      </section>
      {preview !== undefined && (
        <KnowledgeSource
          key={preview}
          api={api}
          workspaceId={workspaceId}
          sourceId={document.sourceId}
          version={preview}
          title={document.title}
        />
      )}
    </div>
  );
}

function VersionMetadata({ item }: { item: KnowledgeVersion }) {
  const date = new Date(item.createdAt);
  return (
    <small>
      {item.chunkCount} 个片段
      {!Number.isNaN(date.valueOf()) && (
        <>
          {' '}
          · <time dateTime={item.createdAt}>{date.toLocaleDateString('zh-CN')}</time>
        </>
      )}
    </small>
  );
}

export function DocumentHeading({ document }: { document: KnowledgeDocument }) {
  return (
    <div className="heading">
      <h2>{document.title}</h2>
      <span className="badge" data-state="completed">
        v{document.activeVersion} 有效
      </span>
    </div>
  );
}
