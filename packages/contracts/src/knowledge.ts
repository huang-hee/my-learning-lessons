export interface Stage12KnowledgeVersion {
  version: number;
  chunkCount: number;
  createdAt: string;
}

export interface Stage12KnowledgeDocument {
  sourceId: string;
  title: string;
  activeVersion: number;
  versions: Stage12KnowledgeVersion[];
}

export interface Stage12KnowledgeDocumentList {
  documents: Stage12KnowledgeDocument[];
  canWrite: boolean;
}

export interface Stage12KnowledgeDocumentVersion {
  sourceId: string;
  title: string;
  version: number;
  text: string;
}

export interface Stage12KnowledgeCitation {
  sourceId: string;
  title: string;
  version: number;
  chunkId: string;
  start: number;
  end: number;
  quote: string;
}

export interface Stage12KnowledgeImportRequest {
  workspaceId: string;
  title: string;
  text: string;
}

export interface Stage12KnowledgeRollbackRequest {
  workspaceId: string;
  version: number;
}

export interface Stage12KnowledgeSearchRequest {
  workspaceId: string;
  question: string;
}

export type Stage12KnowledgeSearchResult = {
  question: string;
  answer: string;
} & (
  | { status: 'answered'; answerId: string; citations: Stage12KnowledgeCitation[] }
  | { status: 'refused'; answerId: null; citations: [] }
);

export interface Stage12KnowledgePlanSelection {
  answerId: string;
  title: string;
}

export interface Stage12KnowledgePlanRequest extends Stage12KnowledgePlanSelection {
  workspaceId: string;
}

export interface Stage12KnowledgePlan {
  answerId: string;
  question: string;
  tool: 'save_note';
  arguments: { title: string; content: string };
  citations: Stage12KnowledgeCitation[];
}

export type Stage12CreateRunRequest = { sessionId: string } & (
  | { input: string; projectId?: string; knowledge?: never }
  | { input?: never; projectId?: never; knowledge: Stage12KnowledgePlanSelection }
);
