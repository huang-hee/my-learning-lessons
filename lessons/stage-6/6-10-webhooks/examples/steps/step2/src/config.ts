// 现成的文件：从环境变量读配置，缺了就说清楚缺什么
// #region config
export function readConfig(env = process.env) {
  const secrets = (env['WEBHOOK_SECRETS'] ?? '')
    .split(',')
    .map((text) => text.trim())
    .filter(Boolean);
  if (secrets.length === 0 || secrets.some((text) => !/^([0-9a-f]{2}){32,}$/i.test(text))) {
    throw new Error('WEBHOOK_SECRETS 要写至少一把十六进制密钥，每把不少于 32 字节');
  }
  return {
    source: env['WEBHOOK_SOURCE'] || 'policy-hub',
    secrets: secrets.map((text) => Buffer.from(text, 'hex')),
    inboxPath: env['INBOX_PATH'] || 'inbox.db',
    host: env['HOST'] || '127.0.0.1',
    port: Number(env['PORT'] || 8610),
    /** 查受影响的答复要多久，用来模拟慢的系统 */
    lookupDelayMs: Number(env['LOOKUP_DELAY_MS'] || 0),
  };
}
// #endregion config
