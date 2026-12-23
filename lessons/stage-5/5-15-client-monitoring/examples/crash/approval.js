import { createElement } from 'react';

/** 服务端漏给了 request，渲染时抛错 */
export function ApprovalCard({ approval }) {
  return createElement('p', null, approval.request.arguments.note);
}
