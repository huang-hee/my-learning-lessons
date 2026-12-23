import { now } from '../clock.ts';
import { newId } from '../ids.ts';
import { insertNote } from '../store/notes.ts';
import { characterCount } from '../text.ts';
import { unknownFields, type Tool } from './types.ts';

export const saveNote: Tool = {
  name: 'save_note',
  description: '保存一条笔记，执行前需要用户确认',
  parameters: {
    description: '保存一条笔记，执行前需要用户确认',
    type: 'object',
    required: ['title', 'content'],
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 100 },
      content: { type: 'string', minLength: 1, maxLength: 2000 },
    },
    additionalProperties: false,
  },
  // 会产生持久化的副作用，必须先让用户确认
  needsApproval: true,

  validate(args) {
    const invalid = unknownFields(args, ['title', 'content']);
    if (!isTextWithin(args.title, 100)) invalid.push('title');
    if (!isTextWithin(args.content, 2000)) invalid.push('content');
    return invalid;
  },

  execute(args, { owner, runId }) {
    const note = {
      id: newId('note'),
      owner,
      runId,
      title: String(args.title),
      content: String(args.content),
      createdAt: now(),
    };
    return { result: { note_id: note.id }, persist: (db) => insertNote(db, note) };
  },
};

function isTextWithin(value: unknown, max: number): boolean {
  return typeof value === 'string' && characterCount(value) >= 1 && characterCount(value) <= max;
}
