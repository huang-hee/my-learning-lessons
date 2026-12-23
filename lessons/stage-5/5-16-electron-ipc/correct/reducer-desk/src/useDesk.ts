import { useCallback, useEffect, useReducer, useRef } from 'react';
import { messageOf } from './messages.ts';
import type { Folder, Platform } from './platform.ts';
import { createPolicyDesk, type PolicyDocument } from './policyDesk.ts';

export interface Desk {
  folder: Folder | null;
  document: PolicyDocument | null;
  status: string;
  noteStatus: string;
  pickFolder(): Promise<void>;
  forgetFolder(): Promise<void>;
  readPolicy(documentId: string): Promise<void>;
  saveNote(documentId: string, text: string): Promise<void>;
}

interface State {
  folder: Folder | null;
  document: PolicyDocument | null;
  status: string;
  noteStatus: string;
}

type Action =
  | { type: 'folder'; folder: Folder | null }
  | { type: 'reading' }
  | { type: 'loaded'; folderId: string; document: PolicyDocument }
  | { type: 'status'; status: string }
  | { type: 'note'; status: string };

const initial: State = { folder: null, document: null, status: '还没有选择', noteStatus: '' };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'folder':
      return {
        ...state,
        folder: action.folder,
        document: null,
        status: action.folder ? '可以读取了' : '没有授权',
      };
    case 'reading':
      return { ...state, document: null, status: '读取中' };
    case 'loaded':
      // 结果属于哪个文件夹写在动作里，和现在选中的不一致就当没发生
      if (state.folder?.folderId !== action.folderId) return state;
      return { ...state, document: action.document, status: '读到了' };
    case 'status':
      return { ...state, status: action.status };
    case 'note':
      return { ...state, noteStatus: action.status };
  }
}

export function useDesk(platform: Platform): Desk {
  const [state, dispatch] = useReducer(reducer, initial);
  const latest = useRef<string | null>(null);

  const replace = useCallback(
    async (folder: Folder | null) => {
      const previous = latest.current;
      latest.current = folder?.folderId ?? null;
      dispatch({ type: 'folder', folder });
      if (previous !== null) await platform.forgetFolder(previous);
    },
    [platform],
  );

  useEffect(() => {
    const stop = platform.onFoldersRevoked(() => {
      latest.current = null;
      dispatch({ type: 'folder', folder: null });
    });
    return stop;
  }, [platform]);

  const { folder } = state;
  return {
    ...state,
    pickFolder: async () => {
      const result = await platform.pickFolder();
      if (result.ok) await replace(result.folder);
      else dispatch({ type: 'status', status: messageOf(result.code) });
    },
    forgetFolder: () => replace(null),
    readPolicy: async (documentId) => {
      if (!folder) return;
      dispatch({ type: 'reading' });
      const { folderId } = folder;
      const result = await createPolicyDesk(platform, folderId).readPolicy(documentId);
      if (result.ok) dispatch({ type: 'loaded', folderId, document: result.document });
      else if (latest.current === folderId) {
        dispatch({ type: 'status', status: messageOf(result.code) });
      }
    },
    saveNote: async (documentId, text) => {
      if (!folder) return;
      const result = await createPolicyDesk(platform, folder.folderId).saveNote(documentId, text);
      dispatch({ type: 'note', status: result.ok ? '保存好了' : messageOf(result.code) });
    },
  };
}
