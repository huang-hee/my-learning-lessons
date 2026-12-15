import { notFound } from '../http/errors.ts';
import { sendJson } from '../http/json.ts';
import type { RequestContext } from '../http/router.ts';
import { toMessageJson } from '../http/serialize.ts';
import { listMessages } from '../store/messages.ts';
import { findSession } from '../store/sessions.ts';

/** GET /v1/sessions/:sessionId/messages */
export function getSessionMessages({ app, response, params, owner }: RequestContext): void {
  const session = findSession(app.db, params.sessionId ?? '', owner);
  if (session === undefined) throw notFound('会话');
  sendJson(response, 200, { messages: listMessages(app.db, session.id).map(toMessageJson) });
}
