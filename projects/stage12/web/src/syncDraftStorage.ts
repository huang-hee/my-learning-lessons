import { invokeDesktop } from './desktopBridge';

export type DraftScope = { workspaceId: string; eventId: string };
type Snapshot = { version: number; text: string };
type Pending = { key: string; baseVersion: number; text: string };

export type LocalDraft = DraftScope &
  Snapshot & { deviceId: string; pending: Pending | null; conflict: Snapshot | null };

type Command =
  | { kind: 'read' | 'export' | 'accept' }
  | ({ kind: 'refresh' } & Snapshot)
  | { kind: 'save' | 'merge'; text: string }
  | ({ kind: 'ack' | 'conflict'; key: string } & Snapshot);

type DraftAction = DraftScope & Command;

const prefix = 'stage12:desktop:';
const deviceKey = prefix + 'device';
const idPattern = /^[a-zA-Z\d_-]{1,128}$/;
const uuidPattern = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/;

export function draftKey({ workspaceId, eventId }: DraftScope) {
  return `${prefix}note:${workspaceId}:${eventId}`;
}

export function noteLength(text: string) {
  return Array.from(text).length;
}

export function validNoteText(text: string) {
  return text.isWellFormed() && text.trim().length > 0 && noteLength(text) <= 500;
}

function validVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSnapshot(value: unknown): value is Snapshot {
  return (
    isRecord(value) &&
    validVersion(value.version) &&
    typeof value.text === 'string' &&
    (value.version === 0 ? value.text === '' : validNoteText(value.text))
  );
}

function isPending(value: unknown, version: number): value is Pending {
  return (
    isRecord(value) &&
    value.baseVersion === version &&
    version < Number.MAX_SAFE_INTEGER &&
    typeof value.key === 'string' &&
    uuidPattern.test(value.key) &&
    typeof value.text === 'string' &&
    validNoteText(value.text)
  );
}

function validLocal(value: unknown, scope: DraftScope, deviceId: string): value is LocalDraft {
  if (!isRecord(value) || !isSnapshot({ version: value.version, text: value.text })) return false;
  return (
    value.workspaceId === scope.workspaceId &&
    value.eventId === scope.eventId &&
    value.deviceId === deviceId &&
    validVersion(value.version) &&
    (value.pending === null || isPending(value.pending, value.version)) &&
    (value.conflict === null ||
      (value.pending !== null &&
        isSnapshot(value.conflict) &&
        value.conflict.version > value.version))
  );
}

function queued(version: number, text: string): Pending {
  if (version >= Number.MAX_SAFE_INTEGER) throw new Error('备注版本超出范围。');
  if (!validNoteText(text)) throw new Error('请输入 1 到 500 个字符的核对备注。');
  return { key: crypto.randomUUID(), baseVersion: version, text };
}

function apply(state: LocalDraft, action: Command): LocalDraft {
  switch (action.kind) {
    case 'refresh':
      if (!isSnapshot(action)) throw new Error('云端备注格式无效。');
      return !state.pending && action.version >= state.version
        ? { ...state, version: action.version, text: action.text }
        : state;
    case 'save':
      if (state.pending) throw new Error('请先同步当前草稿或处理冲突。');
      return { ...state, pending: queued(state.version, action.text) };
    case 'ack': {
      const { pending, conflict } = state;
      if (!pending || action.key !== pending.key || conflict) return state;
      if (action.version !== pending.baseVersion + 1 || action.text !== pending.text)
        throw new Error('同步结果与待同步草稿不一致。');
      return {
        ...state,
        version: action.version,
        text: action.text,
        pending: null,
        conflict: null,
      };
    }
    case 'conflict': {
      const { pending, conflict } = state;
      if (!pending || action.key !== pending.key) return state;
      if (!isSnapshot(action) || action.version <= pending.baseVersion)
        throw new Error('云端版本未更新，无法比较冲突。');
      return !conflict || action.version >= conflict.version
        ? { ...state, conflict: { version: action.version, text: action.text } }
        : state;
    }
    case 'accept':
    case 'merge': {
      const { conflict } = state;
      if (!conflict) throw new Error('没有待处理的云端版本。');
      return {
        ...state,
        ...conflict,
        pending: action.kind === 'merge' ? queued(conflict.version, action.text) : null,
        conflict: null,
      };
    }
    case 'export':
      throw new Error('仅桌面窗口可以导出核对记录。');
    case 'read':
      return state;
  }
}

type Expectation = Snapshot & { pendingKey: string | null; conflict: Snapshot | null };

export class DraftChangedError extends Error {}

function matches(state: LocalDraft, expected: Expectation) {
  return (
    state.version === expected.version &&
    state.text === expected.text &&
    (state.pending?.key ?? null) === expected.pendingKey &&
    state.conflict?.version === expected.conflict?.version &&
    state.conflict?.text === expected.conflict?.text
  );
}

export async function updateDraft(
  scope: DraftScope,
  command: Command,
  native: boolean,
  reviewed?: LocalDraft,
): Promise<LocalDraft> {
  if (!idPattern.test(scope.workspaceId) || !idPattern.test(scope.eventId))
    throw new Error('工作区或回执编号无效。');
  const expected = reviewed && {
    version: reviewed.version,
    text: reviewed.text,
    pendingKey: reviewed.pending?.key ?? null,
    conflict: reviewed.conflict,
  };
  if (native) {
    try {
      return await invokeDesktop<LocalDraft>('desktop_local', {
        action: { ...scope, ...command } satisfies DraftAction,
        ...(expected ? { expected } : {}),
      });
    } catch (error) {
      if (error === 'draft_changed') throw new DraftChangedError();
      throw error;
    }
  }

  if (!navigator.locks) throw new Error('当前浏览器环境无法安全保存草稿。');
  return navigator.locks.request(prefix, () => {
    let deviceId = localStorage.getItem(deviceKey);
    if (!deviceId) {
      deviceId = crypto.randomUUID();
      localStorage.setItem(deviceKey, deviceId);
    }
    if (!uuidPattern.test(deviceId)) throw new Error('浏览器存储中的设备标识无效。');

    const key = draftKey(scope);
    const raw = localStorage.getItem(key);
    const stored: unknown = raw === null ? null : JSON.parse(raw);
    if (raw !== null && !validLocal(stored, scope, deviceId))
      throw new Error('无法读取浏览器保存的草稿。');

    const state = validLocal(stored, scope, deviceId)
      ? stored
      : { ...scope, deviceId, version: 0, text: '', pending: null, conflict: null };
    if (expected && !matches(state, expected)) throw new DraftChangedError();
    const next = apply(state, command);
    if (next !== state) localStorage.setItem(key, JSON.stringify(next));
    return next;
  });
}
