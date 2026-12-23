import { randomBytes } from 'node:crypto';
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
  // 「编号.密钥」：两段都以字母开头，曾被当成 process.env.KEY 这样的变量引用
  dotted: ['c3f9a1e07b2d4c68', 'Kp7Rw3NbQ8Zx2Lm9'].join('.'),
  lowercase: ['tq8zx2lm', '9vt4kp7r'].join(''),
  basic: Buffer.from(['deploy', 'q8Zx2Lm9Vt4K'].join(':')).toString('base64'),
  stripeTest: ['sk', '_test_', '4eC39HqLyjWDarjtT1zdp7dc'].join(''),
  stripeWebhook: ['whsec', '_', 'Zq8vN3kL0pW7rT2yX5bC9mH4aB1cD2eF'].join(''),
  groq: ['gsk', '_', 'Zq8vN3kL0pW7rT2yX5bC9mH4'].join(''),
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
    // 以下几种曾经漏报：点分两段的 Key、只有小写字母和数字的密码、Basic 认证、几个常见前缀
    ['generic-unquoted', `ZHIPU_API_KEY=${fake.dotted}`],
    ['generic-literal', `password: "${fake.lowercase}"`],
    ['generic-unquoted', `DB_PASSWORD=${fake.lowercase}`],
    ['basic-auth', `Authorization: Basic ${fake.basic}`],
    ['stripe-test-key', `STRIPE=${fake.stripeTest}`],
    ['stripe-webhook-secret', `STRIPE_WEBHOOK=${fake.stripeWebhook}`],
    ['groq-key', `GROQ=${fake.groq}`],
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
    'api_key=settings.llm.api_key_v2',
    'password=config.database.password1',
    'password: "secret1"',
    'password: correcthorsebattery',
    'Authorization: Basic <用户名和密码的 Base64>',
    'WWW-Authenticate: Basic realmParameter',
    `Authorization: Basic ${Buffer.from('user:example-password').toString('base64')}`,
    'const prefixes = ["sk_test_", "whsec_", "gsk_"];',
  ])('不把普通代码和占位符当成密钥：%s', (line) => {
    expect(scanLine(line)).toBeUndefined();
  });

  it.each([
    // 右边是代码表达式：路径、函数调用、成员访问
    'let key = std::str::from_utf8(bytes).map_err(|_| PolicyError::InvalidUtf8)?;',
    'let key = String::from_utf8_lossy(bytes);',
    String.raw`"replace": "    let key = String::from_utf8_lossy(bytes);\n"`,
    'let token = generate_sha256_token(seed);',
    'token = self.auth_sha256_provider.current_token',
    'String apiKey = config?.oauth2_credentials?.apiKeyVersion2;',
    'auto key = store->load_base64_value->first;',
    'const secret = await loadBase64Secret(name);',
    'const token = new Sha256TokenProvider(options);',
    'key: Map<String, Sha256DigestValue> = load();',
    // 命令行参数：看等号后面的值
    'SpringApplication.run(FirstToken.class, "--spring.mvc.async.request-timeout=1s")',
    'TOKEN_OPTS=-Dspring.mvc.async.request-timeout=1s',
  ])('不把代码表达式和命令行参数当成密钥：%s', (line) => {
    expect(scanLine(line)).toBeUndefined();
  });

  it.each([
    // 带密钥词的名字和值之间隔着调用、括号、别的成员：比较或赋值的不是它
    "if (buildTimeline(key.run_id, log).status !== 'waiting_approval') {",
    "if (key === current && status !== 'waiting_approval') {",
    "const tokenState = events.at(-1)?.type === 'message.completed_v2';",
    "if (tokens[index].kind === 'string_literal_2') {",
    "function label(key: string) { return 'waiting_approval'; }",
    "render({ token: current, status: 'waiting_approval' });",
    "keys.map((key) => 'waiting_approval');",
    'if (token.status == "waiting_approval") {',
    "keyOf(run, 'waiting_approval');",
    "tokenStore.find('waiting_approval');",
  ])('值不归带密钥词的名字时不报：%s', (line) => {
    expect(scanLine(line)).toBeUndefined();
  });

  describe('直接赋值或比较的随机值仍然报出来', () => {
    const value = randomBytes(20).toString('hex');
    it.each([
      `if (apiKey === '${value}') {`,
      `if (config.apiKey !== "${value}") {`,
      `if api_key == '${value}':`,
      `assert user.token != ("${value}")`,
      `if (find(id).secret === '${value}') {`,
      `headers.token = '${value}';`,
      `const token: string = '${value}';`,
      `const apiKey = enabled ? '${value}' : '';`,
      `const apiKey = read(name, 1) || '${value}';`,
      `const options = { status, apiKey: '${value}' };`,
      `const apiKey = { alice: '${value}' };`,
      `login(name="demo", token="${value}")`,
      `<Client apiKey={'${value}'} />`,
      `var apiKey string = "${value}"`,
      `apiKey := "${value}"`,
      `static const char api_key[] = "${value}";`,
      `user, password = "demo", "${value}"`,
      `:api_key => '${value}', 'token' => '${value}'`,
      `CREATE ROLE app PASSWORD '${value}'`,
      `ENV API_KEY "${value}"`,
      `User.withUsername("demo").password("${value}").build()`,
      `client.setApiKey('${value}');`,
    ])('%s', (line) => {
      expect(scanLine(line)?.rule.id).toBe('generic-literal');
    });
  });

  describe('没加引号的随机值仍然报出来', () => {
    const value = randomBytes(20).toString('hex');
    it.each([
      ['.env', `API_KEY=${value}`],
      ['YAML', `token: ${value}`],
      ['缩进的 YAML', `  client_secret: ${value} # 本地`],
      ['命令行参数的值', `secret = --spring.app.token=${value}`],
      ['后面紧跟括号', `api_key=${value}(旧)`],
      ['用 :: 连起来的随机值', `api_key=a${value}::b${value}`],
      ['点分两段', `api_key=a${value}.b${value}`],
    ])('%s', (_name, line) => {
      expect(scanLine(line)?.rule.id).toBe('generic-unquoted');
    });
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

  it('JSON 字符串里嵌着的代码逐行判断：标记只放行它所在的那一行，几处不同的值都报', () => {
    const [first, second, third] = [0, 1, 2].map(() => randomBytes(20).toString('hex'));
    const code = `API_KEY=${first} # secrets-scan: allow\ntoken: ${second}\nsecret: ${third}\n`;
    const text = `{\n  "replace": ${JSON.stringify(code)}\n}`;
    const previews = scanText(text, 'cases.json', 1, { json: true }).map(({ line, preview }) => [
      line,
      preview.slice(0, 6),
    ]);
    expect(previews).toEqual([
      [2, second!.slice(0, 6)],
      [2, third!.slice(0, 6)],
    ]);
    // 转义过的反斜杠后面跟字母 n 不是换行，标记仍然放行整段
    const escaped = `{"replace": "API_KEY=${first} \\\\n secrets-scan: allow"}`;
    expect(scanText(escaped, 'cases.json', 1, { json: true })).toEqual([]);
  });

  describe('JSON 字符串里带转义引号的值', () => {
    const [first, second] = [0, 1].map(() => randomBytes(20).toString('hex'));
    const scan = (content: string) =>
      scanText(`{\n  "replace": ${JSON.stringify(content)}\n}`, 'cases.json', 1, { json: true });

    it.each([
      ['嵌着的代码', `const apiKey = "${first}";\n`],
      ['比较', `if (apiKey === "${first}") {`],
      ['嵌着的 JSON', JSON.stringify({ token: first })],
      ['嵌了两层的 JSON', JSON.stringify({ body: JSON.stringify({ token: first }) })],
      ['名字和值折成两行', `export const clientSecret =\n  "${first}";`],
    ])('%s：报在所在的那一行', (_name, content) => {
      expect(scan(content).map(({ line, preview }) => [line, preview.slice(0, 6)])).toEqual([
        [2, first!.slice(0, 6)],
      ]);
    });

    it('标记只放行它所在的那一行代码', () => {
      const code = `apiKey = "${first}" # secrets-scan: allow\ntoken = "${second}"\n`;
      expect(scan(code).map(({ preview }) => preview.slice(0, 6))).toEqual([second!.slice(0, 6)]);
    });

    it('同一个值不重复报，普通代码不报', () => {
      expect(scan(`apiKey = "${first}"\nsecret: ${first}\n`)).toHaveLength(1);
      expect(scan('if (view(key.id).status !== "waiting_approval") {\n')).toEqual([]);
    });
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
