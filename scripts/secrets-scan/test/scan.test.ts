import { describe, expect, it } from 'vitest';
import { entropy } from '../src/rules.ts';
import { mask, scanLine, scanText } from '../src/scan.ts';

// 测试里的假密钥在运行时拼出来，源文件里不出现完整的密钥格式，扫描仓库时不会误报
const fake = {
  aws: ['AKIA', 'Q3XJ7P2LM9RT5WZB'].join(''),
  github: ['ghp', '_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join(''),
  openai: ['sk', '-proj-', 'Xq7bT2mK9pL4vR8nW3zY6cJ1'].join(''),
  anthropic: ['sk', '-ant-', 'api03-Zx8Kq2Lm7Np4Rt9Vw3Yb6'].join(''),
  privateKey: ['-----BEGIN ', 'RSA PRIVATE KEY-----'].join(''),
  random: ['q8Z', 'x2Lm9Vt4Kp7Rw3Nb'].join(''),
  hex: ['3f9a1c', '07e2b8d4'].join('') + ['a1', '5c'].join(''),
  slackHook: [
    'https://hooks.slack.com/services/',
    'T0A1B2C3D/B4E5F6G7H/',
    'q8Zx2Lm9Vt4Kp7Rw3Nb0Yc',
  ].join(''),
  hf: ['hf', '_', 'Zq8vN3kL0pW7rT2yX5bC9mH4aB1cD2eF'].join(''),
  gitlab: ['glpat', '-', 'Zq8vN3kL0pW7rT2yX5bC'].join(''),
  google: ['GOCSPX', '-', 'Zq8vN3kL0pW7rT2yX5bC9mH4'].join(''),
  jwt: ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'Zq8vN3kL0pW7rT2yX5bC9mH4'].join(
    '.',
  ),
};

describe('scanLine', () => {
  it.each([
    ['aws-access-key', `aws_key_id = ${fake.aws}`],
    ['github-token', `token: ${fake.github}`],
    ['openai-key', `OPENAI=${fake.openai}`],
    ['anthropic-key', `const key = '${fake.anthropic}';`],
    ['private-key', fake.privateKey],
    ['generic-literal', `const apiKey = "${fake.random}";`],
    ['generic-unquoted', `OPENAI_KEY=${fake.random}`],
    // 以下几种曾经漏报：占位符判断作用于整行、值没加引号、同一行有泛型或 JSX
    ['generic-literal', `const apiKey = process.env.API_KEY ?? '${fake.random}';`],
    ['generic-literal', `const token: Array<string> = ['${fake.random}'];`],
    ['generic-literal', `<input value="x" /> secret = "${fake.random}"`],
    ['generic-unquoted', `password: ${fake.random}`],
    ['url-credentials', `const url = 'https://admin:${fake.random}@db.internal:5432/app';`],
    ['huggingface-token', `hf_token = "${fake.hf}"`],
    ['gitlab-token', `token: ${fake.gitlab}`],
    ['google-oauth-secret', `client_secret: ${fake.google}`],
    ['jwt', `Authorization: Bearer ${fake.jwt}`],
    // 以下几种曾经漏报：十六进制值的熵天然偏低、请求头、带引号或注释的 .env、反引号、JSON 键值
    ['generic-literal', `api_key = "${fake.hex.slice(0, 16)}"`],
    ['generic-unquoted', `secret: ${fake.hex}`],
    ['bearer-token', `curl -H "Authorization: Bearer ${fake.random}" https://api.example.invalid`],
    ['generic-literal', `API_KEY="${fake.random}"`],
    ['generic-unquoted', `DEEPSEEK_KEY=${fake.random}  # 本地测试用`],
    ['generic-unquoted', `MY_AUTH=${fake.random}`],
    ['url-credentials', `REDIS_URL=redis://:${fake.random}@cache:6379/0`],
    ['slack-webhook', `SLACK=${fake.slackHook}`],
    ['generic-literal', `apiKey: \`${fake.random}\``],
    ['generic-literal', `{ "key": "${fake.random}" }`],
    // 请求头写在字符串里，名字和值在同一个引号里
    ['api-key-header', `curl -H "x-api-key: ${fake.random}" https://api.example.invalid`],
    ['api-key-header', `fetch(url, { headers: ['X-Auth-Token: ${fake.random}'] })`],
    ['api-key-header', `-H 'api-key: ${fake.random}'`],
  ])('识别 %s', (id, line) => {
    expect(scanLine(line)?.rule.id).toBe(id);
  });

  it.each([
    'prompt_tokens: request.promptCharacters,',
    'LLM_API_KEY=',
    'const apiKey = process.env.LLM_API_KEY;',
    'password: "your-password-here-please"',
    'API_KEYS=example-key-one,example-key-two',
    'sha512-AbCdEf0123456789AbCdEf0123456789',
    'const url = "postgres://user:pass@localhost/app";',
    '- 现有自动化：`pnpm secrets:scan`、CI 工作流 `.github/workflows/ci.yml`',
    'tokenizer: createTokenizerWithOptions,',
    "import { tokenizeSecretValues } from './tokenize-secret-values.ts';",
    "const secretName = 'OPENAI_API_KEY_FOR_PRODUCTION';",
    "const API_KEY_HEADER = 'x-api-key-authorization';",
    `commit_token_sha = "${'0123456789abcdef'.repeat(2)}"`,
    "const secretsDir = 'node_modules/.cache/secrets-scan-tmp';",
    "headers: { authorization: 'Bearer test-key-alice' }",
    "const PROBE_KEY = 'mll:progress:probe';",
    "await sleep(firstTokenMs, 'model.firstToken');",
    // 幂等键、各种 id 的键在课文里大量出现，不是密钥
    "'Idempotency-Key': 'idem-create-run-0001',",
    "const runIdKey = 'run_01HZXYABCDEF';",
    "headers: { 'Idempotency-Key': 'idem_01HZXYABCDEF0123' }",
    "const cacheKey = 'chat:session:01HZXYABCDEF';",
  ])('不把普通代码和占位符当成密钥：%s', (line) => {
    expect(scanLine(line)).toBeUndefined();
  });

  it('同一行写了允许标记时不报', () => {
    expect(scanLine(`${fake.aws} // secrets-scan: allow`)).toBeUndefined();
  });
});

describe('scanText', () => {
  it.each([
    ['Prettier 折行', `export const clientSecret =\n  "${fake.random}";`],
    ['YAML 下一行缩进', `api_key:\n  ${fake.random}`],
    ['YAML 块标量', `password: |\n  ${fake.random}A!`],
    ['Python 括号换行', `API_KEY = (\n    "${fake.random}"\n)`],
  ])('名字和值被折成两行时也能识别：%s', (_name, text) => {
    expect(scanText(text, 'a.txt').map((finding) => finding.line)).toEqual([2]);
  });

  it('Markdown 里反引号是行内代码，不当作引号', () => {
    const line = `apiKey: \`${fake.random}\``;
    expect(scanText(line, 'a.md', 1, { markdown: true })).toEqual([]);
    expect(scanText(line, 'a.ts')).toHaveLength(1);
  });

  it('报出行号，预览里遮盖密钥', () => {
    const [finding] = scanText(`第一行\n${fake.aws}`, 'a.txt');
    expect(finding).toMatchObject({ location: 'a.txt', line: 2 });
    expect(finding?.preview).not.toContain(fake.aws);
    expect(finding?.preview.startsWith(fake.aws.slice(0, 4))).toBe(true);
  });
});

describe('辅助函数', () => {
  it('随机字符串的熵明显高于单词', () => {
    expect(entropy(fake.random)).toBeGreaterThan(3.5);
    expect(entropy('aaaaaaaaaaaaaaaa')).toBe(0);
  });

  it('mask 至少遮盖 4 位', () => {
    expect(mask('abcd')).toBe('a****');
  });
});
