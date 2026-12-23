import { useRef, useState } from 'react';
import { files, initialTexts, type Texts } from './approval/files.ts';
import { saveFile } from './approval/gateway.ts';
import { changedFields, policy, restoreField, sample } from './approval/parameters.ts';
import { preloadEditor } from './ui/editor-loader.ts';
import type { CheckResult } from './ui/editor-types.ts';
import { EditorHost, type EditorHandle } from './ui/EditorHost.tsx';
import './style.css';

const PARAMETERS = 'parameters.json';

/** 没有列出问题时写什么：检查过了、还没检查、有问题但没找到位置，三种情况不能混 */
const verdicts = {
  done: '没有发现问题',
  unchecked: '编辑器还没有加载好，暂时没有检查。保存时会检查',
  locating: '有内容不合要求，还没有找到在哪一行。保存时会说明原因',
};

export function App() {
  const [mode, setMode] = useState<'closed' | 'edit' | 'diff'>('closed');
  const [active, setActive] = useState(PARAMETERS);
  const [saved, setSaved] = useState<Texts>(initialTexts);
  const [drafts, setDrafts] = useState<Texts>(initialTexts);
  const [checks, setChecks] = useState<Record<string, CheckResult>>({});
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const editor = useRef<EditorHandle>(null);
  const openButton = useRef<HTMLButtonElement>(null);

  // #region save
  async function save() {
    // drafts 是停下来之后才同步的副本；保存要用点下按钮这一刻的内容
    const text = editor.current?.read(active) ?? drafts[active]!;
    setDraft(active, text);
    const local = files.find((file) => file.name === active)!.check(text);
    if (local.length > 0) {
      setNotice({ text: `没有保存：${local[0]!.message}。`, error: true });
      return;
    }
    setSaving(true);
    try {
      const rejected = await saveFile(active, text);
      editor.current?.report(active, rejected);
      if (rejected.length > 0) {
        setNotice({ text: `服务端没有接受：${rejected[0]!.message}。`, error: true });
        return;
      }
      setSaved((texts) => ({ ...texts, [active]: text }));
      setNotice({ text: `${active} 已保存。`, error: false });
    } catch {
      setNotice({ text: '没有连上服务端，草稿还在，可以再试一次。', error: true });
    } finally {
      setSaving(false);
    }
  }
  // #endregion save

  function setDraft(name: string, text: string) {
    setDrafts((texts) => ({ ...texts, [name]: text }));
  }

  function fill(text: string) {
    editor.current?.write(PARAMETERS, text);
    setNotice(null);
  }

  function close() {
    setMode('closed');
    // 下次打开时编辑器要重新检查，在那之前不能沿用这一次的结论
    setChecks({});
    openButton.current?.focus();
  }

  const dirty = drafts[active] !== saved[active];
  const changes = changedFields(saved[PARAMETERS]!, drafts[PARAMETERS]!);
  const { state, problems } = checks[active] ?? { state: 'unchecked', problems: [] };

  return (
    <main className="desk">
      <header className="desk-header">
        <div>
          <p className="eyebrow">审批前核对</p>
          <h1>差旅通知草稿</h1>
        </div>
        <span className="pill">本地演练</span>
      </header>
      <div className="layout">
        <aside className="policy" aria-labelledby="source-title">
          <h2 id="source-title">制度依据</h2>
          <p className="source">差旅与报销 · 第 {policy.version} 版</p>
          <blockquote>
            住宿每晚最高报销 <strong>{policy.limit} 元</strong>。
          </blockquote>
          <h2>已保存的参数</h2>
          <pre aria-label="已保存参数">{saved[PARAMETERS]}</pre>
        </aside>
        <section className="workbench" aria-labelledby="tool-title">
          <header className="tool-header">
            <div>
              <h2 id="tool-title">生成通知</h2>
              <code>draft_travel_notice</code>
            </div>
            <p className={`pill ${dirty ? 'dirty' : ''}`}>
              {dirty ? '有未保存改动' : '与已保存一致'}
            </p>
          </header>
          <div className="toolbar" role="group" aria-label="编辑操作">
            <button
              ref={openButton}
              aria-pressed={mode === 'edit'}
              onPointerEnter={preloadEditor}
              onFocus={preloadEditor}
              onClick={() => setMode('edit')}
            >
              编辑
            </button>
            <button aria-pressed={mode === 'diff'} onClick={() => setMode('diff')}>
              比较改动
            </button>
            {mode !== 'closed' && <button onClick={close}>关闭编辑区</button>}
          </div>
          {mode !== 'closed' && (
            <>
              <div className="toolbar" role="group" aria-label="文件">
                {files.map(({ name }) => (
                  <button
                    key={name}
                    aria-pressed={name === active}
                    onClick={() => {
                      setActive(name);
                      setNotice(null);
                    }}
                  >
                    {name}
                    {drafts[name] !== saved[name] && ' ●'}
                  </button>
                ))}
              </div>
              {active === PARAMETERS && (
                <div className="samples">
                  <button onClick={() => fill(sample(650))}>按制度填 650 元</button>
                  <button onClick={() => fill(sample(980))}>按酒店报价填 980 元</button>
                </div>
              )}
              <EditorHost
                ref={editor}
                files={files}
                active={active}
                compareWith={mode === 'diff' ? saved[active] : undefined}
                drafts={drafts}
                readOnly={saving}
                onDraft={setDraft}
                onProblems={(name, result) => setChecks((all) => ({ ...all, [name]: result }))}
              />
            </>
          )}
          <div className="feedback">
            {mode !== 'closed' && (
              <section aria-label="问题" aria-live="polite">
                <strong>{problems.length ? `${problems.length} 处问题` : verdicts[state]}</strong>
                <ul>
                  {problems.map(({ line, message, from }) => (
                    <li key={`${from}-${line}-${message}`}>
                      第 {line} 行 · {from === 'server' && '服务端：'}
                      {message}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section aria-label="参数改动">
              <strong>
                {changes === null
                  ? '参数还没写完，暂时不能按字段比较'
                  : changes.length
                    ? `改了 ${changes.length} 个字段`
                    : '参数没有变化'}
              </strong>
              <ul>
                {changes?.map(({ name, before, after }) => (
                  <li key={name}>
                    <code>{name}</code>：{before} → {after}{' '}
                    <button
                      disabled={mode === 'closed'}
                      onClick={() => {
                        const draft = editor.current?.read(PARAMETERS) ?? drafts[PARAMETERS]!;
                        fill(restoreField(saved[PARAMETERS]!, draft, name));
                      }}
                    >
                      撤回 {name}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            <div className="actions">
              <button
                className="primary"
                disabled={saving || mode === 'closed'}
                onClick={() => void save()}
              >
                {saving ? '正在保存…' : '保存'}
              </button>
              {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
