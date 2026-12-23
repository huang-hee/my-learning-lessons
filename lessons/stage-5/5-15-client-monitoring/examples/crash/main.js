import { createElement } from 'react';
import { renderToString } from 'react-dom/server.edge';
import { ApprovalCard } from './approval.js';
import { greeting } from './greeting.js';

const page = createElement('main', null, greeting, createElement(ApprovalCard, { approval: {} }));

globalThis.renderPage = () => renderToString(page);
