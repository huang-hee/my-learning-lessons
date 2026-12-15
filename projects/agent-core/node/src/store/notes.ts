import type { Database } from '../db/database.ts';

export interface Note {
  id: string;
  owner: string;
  runId: string;
  title: string;
  content: string;
  createdAt: string;
}

export function insertNote(db: Database, note: Note): void {
  db.prepare(
    'INSERT INTO notes (id, owner, run_id, title, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(note.id, note.owner, note.runId, note.title, note.content, note.createdAt);
}
