import { extname } from 'node:path';

/** 空壳里的函数怎么回应：什么都不返回，或者返回一个怎么用都不报错的东西 */
export type ShellStyle = 'nothing' | 'anything';

const JS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

const JS_SHELLS: Record<ShellStyle, string> = {
  nothing: 'const shell = function () {};',
  anything: `const shell = new Proxy(function () {}, {
  get: (_target, key) =>
    key === 'then' ? undefined : key === Symbol.toPrimitive ? () => NaN : shell,
  apply: () => shell,
  construct: () => shell,
});`,
};

const PYTHON_SHELLS: Record<ShellStyle, string> = {
  nothing: 'def _shell(*args, **kwargs):\n    return None\n',
  anything: `class _Shell:
    def __getattr__(self, name):
        return self
    def __call__(self, *args, **kwargs):
        return self
    def __iter__(self):
        return iter(())
_shell = _Shell()
`,
};

/** 名字都还在、什么都不做的同名文件；认不出写法的语言返回 undefined */
export function shellOf(file: string, source: string, style: ShellStyle): string | undefined {
  const type = extname(file);
  if (type === '.py') {
    return `${PYTHON_SHELLS[style]}
def __getattr__(name):
    if name.startswith('__'):
        raise AttributeError(name)
    return _shell
`;
  }
  if (!JS.has(type)) return undefined;
  const names = new Set<string>();
  const declared =
    /^export\s+(?:async\s+)?(?:abstract\s+)?(?:function\s*\*?|class|const|let|var)\s+([\w$]+)/gm;
  for (const match of source.matchAll(declared)) names.add(match[1]!);
  for (const match of source.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const item of match[1]!.split(',')) {
      const name = item
        .trim()
        .split(/\s+as\s+/)
        .at(-1)!;
      if (/^[\w$]+$/.test(name)) names.add(name);
    }
  }
  const lines = [JS_SHELLS[style]];
  if (names.delete('default') || /^export\s+default\b/m.test(source)) {
    lines.push('export default shell;');
  }
  for (const name of names) lines.push(`export { shell as ${name} };`);
  if (lines.length === 1 && /\bmodule\.exports\b/.test(source)) {
    lines.push('module.exports = shell;');
  }
  return `${lines.join('\n')}\n`;
}
