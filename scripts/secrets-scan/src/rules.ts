export interface SecretRule {
  id: string;
  label: string;
}

export interface PatternRule extends SecretRule {
  pattern: RegExp;
  /** 取出真正的密钥部分（默认整个匹配），用于遮盖显示和放行清单里的哈希 */
  group?: number;
  /** 取出的值还要满足的条件，如不是占位符 */
  accept?: (value: string) => boolean;
}

/**
 * 常见服务的密钥格式，前缀固定、误报低，排在通用规则前面：一行命中具体规则后不再用通用规则重复报告。
 * 发布前要靠它把关，漏报比误报严重：拿不准时宁可报出来，再用允许标记或放行清单放行。
 */
export const PATTERN_RULES: readonly PatternRule[] = [
  {
    id: 'private-key',
    label: '私钥',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/,
  },
  { id: 'aws-access-key', label: 'AWS Access Key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'github-token', label: 'GitHub Token', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { id: 'github-pat', label: 'GitHub 细粒度 Token', pattern: /\bgithub_pat_[A-Za-z0-9_]{60,}\b/ },
  { id: 'gitlab-token', label: 'GitLab Token', pattern: /\bglpat-[A-Za-z0-9_-]{20,}/ },
  { id: 'anthropic-key', label: 'Anthropic API Key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  {
    id: 'openai-key',
    label: 'OpenAI API Key',
    pattern: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/,
  },
  { id: 'huggingface-token', label: 'Hugging Face Token', pattern: /\bhf_[A-Za-z0-9]{30,}\b/ },
  { id: 'slack-token', label: 'Slack Token', pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}/ },
  {
    id: 'slack-webhook',
    label: 'Slack Webhook',
    pattern: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/]{20,}/,
  },
  {
    id: 'discord-webhook',
    label: 'Discord Webhook',
    pattern:
      /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/,
  },
  { id: 'google-api-key', label: 'Google API Key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  {
    id: 'google-oauth-secret',
    label: 'Google OAuth 客户端密钥',
    pattern: /\bGOCSPX-[A-Za-z0-9_-]{20,}/,
  },
  {
    id: 'stripe-live-key',
    label: 'Stripe 生产密钥',
    pattern: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/,
  },
  { id: 'npm-token', label: 'npm Token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  {
    id: 'jwt',
    label: 'JWT',
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  },
  {
    id: 'bearer-token',
    label: 'Authorization 请求头里的令牌',
    pattern: /\bBearer\s+([A-Za-z0-9._~+/-]{16,}=*)/,
    group: 1,
    accept: (value) => !isPlaceholder(value) && !isWordPhrase(value),
  },
  {
    id: 'api-key-header',
    label: '请求头里的密钥',
    // 写在字符串里的请求头，如 curl -H "x-api-key: …"；名字和值在同一个引号里，通用规则看不到
    pattern:
      /\b(?:x-)?(?:api-?key|auth-?token|access-?token|api-?token|secret-?key|private-token|goog-api-key)\s*:\s*([A-Za-z0-9._~+/=-]{16,})/i,
    group: 1,
    accept: (value) => looksLikeSecretValue(value, false),
  },
  {
    id: 'url-credentials',
    label: '地址里的用户名和密码',
    // scheme://用户名:密码@主机，用户名可以为空（如 redis://:密码@主机）
    pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]*:([^\s/@'"`]{8,})@/i,
    group: 1,
    accept: (value) => !isPlaceholder(value) && entropy(value) >= entropyFloor(value),
  },
];

/** 通用规则：变量名、键名像密钥，值也像密钥。由 scan.ts 按名字和值逐个判断。 */
export const GENERIC_QUOTED: SecretRule = { id: 'generic-literal', label: '疑似密钥赋值' };
export const GENERIC_UNQUOTED: SecretRule = {
  id: 'generic-unquoted',
  label: '疑似密钥赋值（没加引号）',
};

/** 香农熵（每个字符的比特数）：随机密钥通常接近字符集的上限，单词和占位符明显更低。 */
export function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let result = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    result -= probability * Math.log2(probability);
  }
  return result;
}

/**
 * 按字符集定熵门槛：十六进制只有 16 个字符，熵最高 4，随机的 16 位十六进制平均才 3.2 左右，
 * 和字母数字混合的值用同一个门槛会大面积漏报。只在没有密钥名做上下文时使用。
 */
export function entropyFloor(value: string): number {
  if (/^[0-9a-f]+$/i.test(value)) return 2.8;
  return 3.3;
}

const PLACEHOLDER =
  /example|sample|placeholder|changeme|dummy|your[_-]|xxxx|\*{4}|<|\$\{|\$\(|\{\{/i;

/** 取出的值本身是不是占位符。只看值，不看整行。 */
export function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value);
}

/** 由三段以上单词组成的词组，如 `demo-key-for-tests-only`、`OPENAI_API_KEY_FOR_PRODUCTION`、`mll:progress:probe`：是名字，不是密钥。 */
export function isWordPhrase(value: string): boolean {
  const parts = value.split(/[-_\s.:/]+/).filter((part) => part !== '');
  // 每段是正常的单词写法（全小写、全大写或首字母大写）；随机值的字母大小写是乱的
  return parts.length >= 3 && parts.every((part) => /^(?:[a-z]+|[A-Z]+|[A-Z][a-z]+)$/.test(part));
}

/** 像路径或文件名：导入路径、缓存目录之类。 */
export function isPathLike(value: string): boolean {
  return (
    /^(?:\.{1,2}\/|\/|~\/)/.test(value) ||
    value.includes('node_modules') ||
    // 小写单词和数字组成的多级路径，如 stage-1/1-7-minimal-chat/stream-flow；随机值的大小写是乱的
    /^[a-z0-9._-]+(?:\/[a-z0-9._-]+)+\/?$/.test(value) ||
    /\.(?:[cm]?[jt]sx?|py|json|ya?ml|toml|mdx?|txt|sh|css|html|png|svg|lock)$/i.test(value)
  );
}

/** 名字拆成小写的单词：`apiKey`、`API_KEY`、`x-api-key` 都得到 api、key。 */
export function nameParts(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part !== '')
    .map((part) => part.toLowerCase());
}

const SECRET_WORDS = new Set([
  'key',
  'apikey',
  'secret',
  'token',
  'password',
  'passwd',
  'pwd',
  'passphrase',
  'credential',
  'credentials',
  'auth',
]);

const PASSWORD_WORDS = new Set(['password', 'passwd', 'pwd', 'passphrase']);

/** 名字最后一个词是这些时，说的是密钥的名字、长度、哈希等，不是密钥本身。 */
const NOT_SECRET_TAIL = new Set([
  'sha',
  'hash',
  'id',
  'ids',
  'name',
  'names',
  'header',
  'headers',
  'dir',
  'path',
  'file',
  'files',
  'pattern',
  'regex',
  'count',
  'length',
  'len',
  'size',
  'type',
  'types',
  'prefix',
  'suffix',
  'field',
  'fields',
  'env',
  'var',
  'label',
  'version',
  'format',
  'mode',
  'limit',
  'ttl',
  'expiry',
  'expires',
  'timeout',
  'url',
  'uri',
  'endpoint',
  'index',
  'kind',
  'scope',
  'scopes',
  'hint',
]);

/**
 * 名字以 key 结尾时，前面是这些词说的是「某种东西的键」，不是密钥：
 * 幂等键、各种 id 的键、缓存键等在课文里大量出现，不能逐处加放行注释。
 */
const NOT_SECRET_KEY_QUALIFIERS = new Set([
  'idempotency',
  'id',
  'ids',
  'cache',
  'storage',
  'cursor',
  'dedupe',
  'dedup',
  'lock',
  'sort',
  'map',
  'query',
  'route',
  'event',
  'row',
  'item',
  'list',
  'primary',
  'foreign',
  'partition',
  'lookup',
  'index',
  'unique',
  'react',
]);

/** 名字是否像存放密钥的变量或键：含 key、secret、token 等词，且不是「密钥的名字」「某种东西的键」之类。 */
export function isSecretName(name: string): boolean {
  const parts = nameParts(name);
  const last = parts.at(-1);
  if (last === undefined || NOT_SECRET_TAIL.has(last)) return false;
  if (last === 'key' && NOT_SECRET_KEY_QUALIFIERS.has(parts.at(-2) ?? '')) return false;
  return parts.some((part) => SECRET_WORDS.has(part));
}

export function isPasswordName(name: string): boolean {
  return nameParts(name).some((part) => PASSWORD_WORDS.has(part));
}

/** 有密钥名做上下文时，值是否像密钥。 */
export function looksLikeSecretValue(value: string, passwordName: boolean): boolean {
  if (isPlaceholder(value) || isWordPhrase(value) || isPathLike(value)) return false;
  if (passwordName) {
    // 密码常带符号、也可能较短：至少 8 位，并且混用三类以上字符（小写、大写、数字、符号）
    const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;
    return value.length >= 8 && classes >= 3 && !/\s/.test(value);
  }
  return value.length >= 16 && /^[A-Za-z0-9+/_\-.=~:]+$/.test(value);
}
