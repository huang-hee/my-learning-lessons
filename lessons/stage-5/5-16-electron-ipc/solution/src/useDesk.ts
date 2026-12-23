import { useEffect, useRef, useState } from 'react';
import { messageOf } from './messages.ts';
import { settle, type Folder, type Platform } from './platform.ts';
import { createPolicyDesk, type PolicyDocument } from './policyDesk.ts';

// #region desk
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
// #endregion desk

// #region hook
export function useDesk(platform: Platform): Desk {
  const [folder, setFolder] = useState<Folder | null>(null);
  const [document, setDocument] = useState<PolicyDocument | null>(null);
  const [status, setStatus] = useState('请先选择资料文件夹');
  const [noteStatus, setNoteStatus] = useState('');
  // 换文件夹、撤销、重新读取都换一张票；原文回来时票号对不上就丢掉
  const ticket = useRef(0);

  const switchTo = (next: Folder | null, nextStatus: string) => {
    ticket.current += 1;
    setFolder(next);
    setDocument(null);
    setStatus(nextStatus);
  };

  useEffect(() => platform.onFoldersRevoked(() => switchTo(null, '文件夹授权已撤销')), [platform]);

  return {
    folder,
    document,
    status,
    noteStatus,
    async pickFolder() {
      const result = await settle(platform.pickFolder());
      if (!result.ok) return setStatus(messageOf(result.code));
      switchTo(result.folder, `已授权：${result.folder.name}`);
      if (folder) await settle(platform.forgetFolder(folder.folderId));
    },
    async forgetFolder() {
      if (!folder) return;
      switchTo(null, '文件夹授权已撤销');
      await settle(platform.forgetFolder(folder.folderId));
    },
    async readPolicy(documentId) {
      if (!folder) return;
      const mine = (ticket.current += 1);
      setDocument(null);
      setStatus('正在读取…');
      const result = await createPolicyDesk(platform, folder.folderId).readPolicy(documentId);
      if (mine !== ticket.current) return;
      if (result.ok) setDocument(result.document);
      setStatus(result.ok ? '已读取制度原文' : messageOf(result.code));
    },
    async saveNote(documentId, text) {
      if (!folder) return;
      setNoteStatus('正在保存…');
      const result = await createPolicyDesk(platform, folder.folderId).saveNote(documentId, text);
      // 写上文件夹名：保存期间换了文件夹，这句话说的仍然是对的
      setNoteStatus(result.ok ? `已保存到「${folder.name}」` : messageOf(result.code));
    },
  };
}
// #endregion hook
