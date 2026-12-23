// 审批用到的类型和工具说明。这个文件是现成的，练习里不用改。
import type { AgentEvent } from './events.ts';
import type { ApprovalStatus, RunTimeline, ToolStatus } from './model.ts';

// region request
export type Decision = 'approve' | 'reject';
/** 工具参数。能改的几项是文字，其余的可能是任何 JSON */
export type Fields = Readonly<Record<string, unknown>>;
/** POST /v1/runs/{run_id}/approvals/{call_id} 的请求体。同意时不带 arguments，就用 Agent 提出的参数 */
export type ApprovalBody = { decision: 'approve'; arguments?: Fields } | { decision: 'reject' };
export type ApprovalKey = { run_id: string; call_id: string };
/** 我最近一次提交的内容。answered 表示服务端回答过，不管答的是什么 */
export type Submission = { body: ApprovalBody; answered: boolean };

export type Reply =
  | { status: 200 }
  | {
      status: 404 | 409 | 422;
      code:
        'not_found' | 'approval_conflict' | 'run_not_waiting_approval' | 'invalid_tool_arguments';
    };

export type ReviewAgent = {
  /** 当前登录的账号 */
  account: string;
  /** 当前会话里的任务 */
  runIds: readonly string[];
  /** GET /v1/runs/{run_id}/events，从 afterSeq 之后开始 */
  readEvents: (runId: string, afterSeq: number) => Promise<readonly AgentEvent[]>;
  /** 有新事件时通知一声，内容要自己去读 */
  subscribe: (listener: () => void) => () => void;
  /** 响应丢失时抛出异常 */
  approve: (key: ApprovalKey, body: ApprovalBody) => Promise<Reply>;
};
// endregion request

// region review
export type Review = {
  key: ApprovalKey;
  toolName: string;
  /** Agent 提出的参数 */
  original: Fields;
  /** 同意之后真正执行的参数；没有同意时为 null */
  final: Fields | null;
  status: ApprovalStatus | 'expired';
  expiresAtMs: number | null;
  tool: ToolStatus;
  error: string | null;
  run: RunTimeline['status'];
};

/** 审核人改到一半的参数 */
export type Draft = { values: Fields; editing: boolean };
// endregion review

export function idOf(key: ApprovalKey): string {
  return `${key.run_id}/${key.call_id}`;
}

// region tools
/** 能改的参数和它们的上限，来自 agent-core 的工具参数 Schema */
type Field = { name: string; label: string; max: number; multiline?: true };
export type ToolForm = {
  title: string;
  fields: readonly Field[];
  /** 按钮写清会发生什么，不写「确定」 */
  approve: string;
  reject: string;
  /** 不能撤销的操作，点了同意还要再确认一次。这类操作只能同意或拒绝，不能改参数 */
  confirm?: { text: string; label: string };
};

const saveNote: ToolForm = {
  title: '保存笔记',
  fields: [
    { name: 'title', label: '笔记标题', max: 100 },
    { name: 'content', label: '笔记正文', max: 2000, multiline: true },
  ],
  approve: '同意并保存',
  reject: '拒绝保存',
};

/** delete_note 是教学扩展，Agent 服务没有这个工具 */
const deleteNote: ToolForm = {
  title: '删除笔记',
  fields: [
    { name: 'note_id', label: '笔记编号', max: 100 },
    { name: 'title', label: '要删除的笔记', max: 100 },
  ],
  approve: '同意删除',
  reject: '拒绝删除',
  confirm: { text: '删除之后不能恢复。', label: '确认删除' },
};
// endregion tools

// region unknown
const forms = new Map([
  ['save_note', saveNote],
  ['delete_note', deleteNote],
]);

/** 页面不认识的工具不能套用别的工具的说明：没有输入框，按钮写明是哪个工具，并且再确认一次 */
export function toolForm(name: string): ToolForm {
  return (
    forms.get(name) ?? {
      title: `执行「${name}」`,
      fields: [],
      approve: `同意执行「${name}」`,
      reject: `拒绝执行「${name}」`,
      confirm: { text: '页面不认识这个工具，不知道执行之后能不能撤销。', label: '确认执行' },
    }
  );
}

/** 没有输入框、但会一起提交的参数 */
export function extraFields(toolName: string, values: Fields): [string, unknown][] {
  const shown = new Set(toolForm(toolName).fields.map((field) => field.name));
  return Object.entries(values).filter(([name]) => !shown.has(name));
}
// endregion unknown

/** 队列、标题和对话框里对这一项的称呼 */
export function nameOf(review: Review): string {
  const { title } = toolForm(review.toolName);
  const object = review.original['title'];
  return typeof object === 'string' ? `${title}：${object}` : title;
}
