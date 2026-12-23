import { ApiError, invalidRequest, notFound } from '../http/errors.ts';
import { sendJson } from '../http/json.ts';
import type { RequestContext } from '../http/router.ts';
import { toNoteJson } from '../http/serialize.ts';
import { findNote, listNotes } from '../store/notes.ts';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/** GET /v1/notes/:noteId */
export function getNote({ app, response, params, owner }: RequestContext): void {
  const note = findNote(app.db, params.noteId ?? '', owner);
  if (note === undefined) throw notFound('笔记');
  sendJson(response, 200, { note: toNoteJson(note) });
}

/** GET /v1/notes?limit=&after= */
export function getNotes({ app, response, url, owner }: RequestContext): void {
  const limit = readLimit(url.searchParams.get('limit'));
  const after = url.searchParams.get('after');
  // 游标不存在时报错，不当成从头开始：否则客户端会把读过的笔记再读一遍，自己却不知道
  if (after !== null && findNote(app.db, after, owner) === undefined) {
    throw new ApiError(400, 'invalid_cursor', 'after 指定的笔记不存在');
  }

  // 多取一条，用来判断后面还有没有
  const notes = listNotes(app.db, owner, { after, limit: limit + 1 });
  const page = notes.slice(0, limit);
  sendJson(response, 200, {
    notes: page.map(toNoteJson),
    next_after: notes.length > limit ? (page.at(-1)?.id ?? null) : null,
  });
}

function readLimit(raw: string | null): number {
  if (raw === null) return DEFAULT_LIMIT;
  const limit = /^[0-9]+$/.test(raw) ? Number(raw) : 0;
  if (limit < 1 || limit > MAX_LIMIT) {
    throw invalidRequest(['limit'], `limit 必须是 1～${MAX_LIMIT} 的整数`);
  }
  return limit;
}
