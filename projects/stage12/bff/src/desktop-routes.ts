import type { Stage12DesktopSaveRequest, Stage12RequestContext } from '@mll/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DesktopStore } from './desktop-store.ts';
import { invalid, notFound, sendJson } from './errors.ts';
import { requireScope } from './identity.ts';
import {
  hasFields,
  idValue,
  queryId,
  readBody,
  readIdempotencyKey,
  stringValue,
} from './request.ts';

export async function routeDesktopNotes(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  context: Stage12RequestContext,
  store: DesktopStore,
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'POST') throw notFound();
  requireScope(context, 'runs:read');

  if (request.method === 'GET') {
    const workspaceId = queryId(url, 'workspaceId');
    const eventId = queryId(url, 'eventId');
    if (url.searchParams.size !== 2) throw invalid('query');
    sendJson(response, 200, store.read(context, workspaceId, eventId));
    return;
  }

  requireScope(context, 'runs:write');
  if (url.searchParams.size !== 0) throw invalid('query');
  const key = readIdempotencyKey(request, context);
  const body = await readBody(request);
  if (!hasFields(body, 'workspaceId', 'eventId', 'deviceId', 'baseVersion', 'text')) {
    throw invalid('body');
  }
  const { baseVersion } = body;
  if (typeof baseVersion !== 'number' || !Number.isSafeInteger(baseVersion) || baseVersion < 0) {
    throw invalid('baseVersion');
  }
  const text = stringValue(body.text, 'text', 500);
  if (!text.isWellFormed()) throw invalid('text');
  const submission: Stage12DesktopSaveRequest = {
    workspaceId: idValue(body.workspaceId, 'workspaceId'),
    eventId: idValue(body.eventId, 'eventId'),
    deviceId: idValue(body.deviceId, 'deviceId'),
    baseVersion,
    text,
  };
  sendJson(response, 200, store.save(context, submission, key));
}
