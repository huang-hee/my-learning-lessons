// 把地址换成路由模板，地址里的内容不会进上报。练习里不用改。

// region route
export const ROUTES = ['/', '/runs/:runId', '/invite/:code', '/settings'];
/** 服务端生成的运行编号长这样 */
const RUN_ID = /^run_[0-9a-z]{1,32}$/;

export function placeOf(pathname: string): { route: string; runId?: string } {
  const parts = pathname.split('/');
  const route = ROUTES.find((template) => {
    const expected = template.split('/');
    return (
      expected.length === parts.length &&
      expected.every((part, index) => part.startsWith(':') || part === parts[index])
    );
  });
  // 没登记的地址写成 unknown，不照抄
  if (!route) return { route: 'unknown' };
  const runId = route === '/runs/:runId' ? parts[2]! : '';
  return RUN_ID.test(runId) ? { route, runId } : { route };
}
// endregion route
