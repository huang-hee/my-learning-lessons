const LOCAL = ['127.0.0.1', 'localhost', '::1'];

/**
 * 判题、示例和里面起的服务连本机地址时不走代理：reqwest、httpx 会读代理变量，macOS、Windows 上还会读系统代理，
 * 本机的请求进了代理就到不了。代理变量本身要留着，下载依赖时用得上。
 */
export function withLocalNoProxy(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const current = (env['NO_PROXY'] || env['no_proxy'] || '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
  // 有的库只认单独一个 *
  const value = current.includes('*') ? '*' : [...new Set([...current, ...LOCAL])].join(',');
  return { ...env, NO_PROXY: value, no_proxy: value };
}
