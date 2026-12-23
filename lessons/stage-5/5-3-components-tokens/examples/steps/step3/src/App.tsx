import { useEffect, useId, useRef, useState } from 'react';
import type { ReactElement, RefObject, SyntheticEvent } from 'react';
import { ActionButton } from './ActionButton.tsx';
import { Dialog } from './Dialog.tsx';
import { IconButton } from './IconButton.tsx';
import { Menu } from './Menu.tsx';
import { Tab, TabList, TabPanel, Tabs } from './Tabs.tsx';
import { TextField } from './TextField.tsx';
import { useTheme } from './theme.ts';
import { ToastProvider, useToast } from './Toast.tsx';
import { Tooltip } from './Tooltip.tsx';

const policy = { knowledgeBase: 'travel', id: 'expense-policy', version: 2, limit: 650 };
const history = ['第 2 版：每晚上限调到 650 元', '第 1 版：每晚上限 500 元'];
type DraftStatus = 'empty' | 'generating' | 'ready' | 'confirmed';

const statusMessage: Record<DraftStatus, string> = {
  empty: '等待生成草稿',
  generating: '正在生成草稿',
  ready: '草稿已生成，等待确认',
  confirmed: '草稿已确认',
};

export function App(): ReactElement {
  const { dark, toggle } = useTheme();
  const titleId = useId();

  return (
    <main className="workbench" aria-labelledby={titleId} data-theme={dark ? 'dark' : 'light'}>
      <ToastProvider>
        <Workspace titleId={titleId} dark={dark} onToggleTheme={toggle} />
      </ToastProvider>
    </main>
  );
}

function Workspace({
  titleId,
  dark,
  onToggleTheme,
}: {
  titleId: string;
  dark: boolean;
  onToggleTheme: () => void;
}): ReactElement {
  const [policyTab, setPolicyTab] = useState('limit');
  const [status, setStatus] = useState<DraftStatus>('empty');
  const [clearing, setClearing] = useState(false);
  const generateButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const draft = useDraftTimer(() => setStatus('ready'));
  const notify = useToast();

  function clearDraft() {
    setClearing(false);
    setStatus('empty');
    notify('草稿已清空');
  }

  return (
    <div className="workspace">
      <header className="workspace-header">
        <div>
          <p className="overline">Agent 工作台 / 差旅</p>
          <h1 id={titleId}>差旅制度核对</h1>
        </div>
        <div className="actions">
          <ActionButton variant="secondary" aria-pressed={dark} onClick={onToggleTheme}>
            深色主题
          </ActionButton>
          <Menu
            label="更多操作"
            items={[
              { label: '查看修订记录', onSelect: () => setPolicyTab('history') },
              {
                label: '清空草稿…',
                disabled: status !== 'ready' && status !== 'confirmed',
                onSelect: () => setClearing(true),
              },
            ]}
          />
        </div>
      </header>

      <div className="workspace-columns">
        <PolicyCard tab={policyTab} onTabChange={setPolicyTab} />
        <DraftCard
          status={status}
          generateButton={generateButton}
          onGenerate={() => {
            if (draft.start()) setStatus('generating');
          }}
          onConfirm={(email) => {
            setStatus('confirmed');
            notify(`通知会发到 ${email}`);
          }}
        />
      </div>

      <Dialog
        open={clearing}
        title="清空这份草稿？"
        onClose={() => setClearing(false)}
        initialFocus={keepButton}
        fallbackFocus={generateButton}
      >
        <p>清空后要重新生成，已确认的状态也会一起去掉。</p>
        <div className="actions">
          <ActionButton variant="danger" onClick={clearDraft}>
            清空草稿
          </ActionButton>
          <ActionButton ref={keepButton} variant="secondary" onClick={() => setClearing(false)}>
            保留草稿
          </ActionButton>
        </div>
      </Dialog>
    </div>
  );
}

function PolicyCard({
  tab,
  onTabChange,
}: {
  tab: string;
  onTabChange: (tab: string) => void;
}): ReactElement {
  const [showSource, setShowSource] = useState(false);
  const titleId = useId();
  const sourceId = useId();

  return (
    <section className="work-card" aria-labelledby={titleId}>
      <header className="card-header">
        <h2 id={titleId}>住宿标准</h2>
        <Tooltip text="查看这条标准出自哪份制度">
          <IconButton
            label="制度出处"
            aria-expanded={showSource}
            aria-controls={sourceId}
            onClick={() => setShowSource(!showSource)}
            icon={
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              >
                <path d="M7 3h7l4 4v14H7zM14 3v5h4M10 12h5m-5 4h5" />
              </svg>
            }
          />
        </Tooltip>
      </header>
      <div className="policy-source" id={sourceId} hidden={!showSource}>
        <p>差旅与报销 · 第 {policy.version} 版</p>
        <p className="source-id">
          {policy.knowledgeBase} / <span>{policy.id}</span>
        </p>
      </div>
      <Tabs value={tab} onValueChange={onTabChange}>
        <TabList label="制度内容">
          <Tab value="limit">额度</Tab>
          <Tab value="text">原文</Tab>
          <Tab value="history">修订记录</Tab>
        </TabList>
        <TabPanel value="limit">
          <p className="policy-question">国内差旅每晚能报销多少？</p>
          <p className="quota">
            <strong>{policy.limit}</strong> 元 / 晚
          </p>
        </TabPanel>
        <TabPanel value="text">
          <blockquote>住宿每晚最高报销 {policy.limit} 元。</blockquote>
        </TabPanel>
        <TabPanel value="history">
          <ul>
            {history.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </TabPanel>
      </Tabs>
    </section>
  );
}

function DraftCard({
  status,
  generateButton,
  onGenerate,
  onConfirm,
}: {
  status: DraftStatus;
  generateButton: RefObject<HTMLButtonElement | null>;
  onGenerate: () => void;
  onConfirm: (email: string) => void;
}): ReactElement {
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const hasDraft = status === 'ready' || status === 'confirmed';

  function review(event: SyntheticEvent) {
    event.preventDefault();
    if (!/^\S+@\S+$/.test(email)) {
      setEmailError('邮箱里要有 @，例如 finance@example.com');
      emailInput.current?.focus();
      return;
    }
    setEmailError('');
    setConfirming(true);
  }

  return (
    <section className="work-card draft" aria-labelledby={titleId}>
      <header className="card-header">
        <h2 id={titleId}>通知草稿</h2>
        <span className="local-label">本地演示</span>
      </header>
      <div className="draft-body">
        {hasDraft ? (
          <p>
            请按差旅制度第 {policy.version} 版报销，国内住宿每晚最高 {policy.limit} 元。
          </p>
        ) : (
          <p>依据当前制度生成一份住宿报销通知。</p>
        )}
      </div>
      {/* 校验由 TextField 显示，关掉浏览器自带的提示 */}
      <form noValidate onSubmit={review}>
        <TextField
          ref={emailInput}
          label="收件邮箱"
          hint="确认后通知会发到这里"
          type="email"
          autoComplete="off"
          value={email}
          error={emailError}
          onChange={(event) => setEmail(event.target.value)}
        />
        <p className="status-text" role="status">
          {statusMessage[status]}
        </p>
        <div className="actions">
          <ActionButton ref={generateButton} busy={status === 'generating'} onClick={onGenerate}>
            生成草稿
          </ActionButton>
          <ActionButton variant="secondary" type="submit" disabled={status !== 'ready'}>
            确认草稿
          </ActionButton>
        </div>
      </form>
      <Dialog
        open={confirming}
        title="确认这份通知？"
        onClose={() => setConfirming(false)}
        fallbackFocus={generateButton}
      >
        <p>
          通知会发到 <strong>{email}</strong>，确认后不能再改。
        </p>
        <div className="actions">
          <ActionButton variant="secondary" onClick={() => setConfirming(false)}>
            再看看
          </ActionButton>
          <ActionButton
            onClick={() => {
              setConfirming(false);
              onConfirm(email);
            }}
          >
            确认发送
          </ActionButton>
        </div>
      </Dialog>
    </section>
  );
}

/** 用计时器代替真实的生成过程，同一时间只有一次 */
function useDraftTimer(onDone: () => void): { start: () => boolean } {
  const pending = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pending.current !== null) window.clearTimeout(pending.current);
    };
  }, []);

  function start() {
    if (pending.current !== null) return false;
    pending.current = window.setTimeout(() => {
      pending.current = null;
      onDone();
    }, 1200);
    return true;
  }

  return { start };
}
