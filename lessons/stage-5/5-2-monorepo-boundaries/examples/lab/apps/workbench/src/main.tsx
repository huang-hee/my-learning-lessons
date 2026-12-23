import type { RunEvent } from '@desk/contracts';
import { project } from '@desk/projection';
import { Disclosure } from '@desk/ui';
import { renderToStaticMarkup } from 'react-dom/server';

const events: RunEvent[] = [
  { seq: 1, type: 'message.delta', delta: '住宿上限：' },
  { seq: 2, type: 'message.delta', delta: '每晚 650 元' },
  { seq: 3, type: 'tool.approval_required', callId: 'call_1' },
];
const view = project(events);

console.log(renderToStaticMarkup(<Disclosure title={view.status}>{view.text}</Disclosure>));
