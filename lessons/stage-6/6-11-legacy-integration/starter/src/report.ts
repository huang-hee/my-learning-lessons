import type { DatabaseSync } from 'node:sqlite';

export type PolicyEvidence = {
  library: 'travel';
  documentId: 'expense-policy';
  version: number;
  nightlyLimitMinor: number;
  currency: 'CNY';
  updatedAt: string;
};

export function openReport(_path: string): DatabaseSync {
  void _path;
  throw new Error('请打开只读报告连接');
}

export function findPolicy(_db: DatabaseSync, _version: number): PolicyEvidence | undefined {
  void _db;
  void _version;
  return undefined;
}
