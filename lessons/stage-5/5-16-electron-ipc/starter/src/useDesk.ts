import type { Folder, Platform } from './platform.ts';
import type { PolicyDocument } from './policyDesk.ts';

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

export function useDesk(platform: Platform): Desk {
  void platform;
  return {
    folder: null,
    document: null,
    status: '页面还没有接上本机能力',
    noteStatus: '',
    pickFolder: () => Promise.resolve(),
    forgetFolder: () => Promise.resolve(),
    readPolicy: () => Promise.resolve(),
    saveNote: () => Promise.resolve(),
  };
}
