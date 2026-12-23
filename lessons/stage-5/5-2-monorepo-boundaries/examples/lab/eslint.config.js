import tseslint from 'typescript-eslint';

const deep = {
  regex: '^@desk/[^/]+/',
  message: '只从包的公开入口导入，需要的东西让那个包导出来',
};
const crossing = {
  regex: '^(\\.\\./)+(apps|packages|contracts|projection|ui|workbench)/',
  message: '跨包用包名导入，相对路径绕过了依赖声明',
};
const forbid = (...names) => ({
  regex: `^@desk/(${names.join('|')})(/|$)`,
  message: '依赖方向反了',
});
const only = (dir, ...patterns) => ({
  files: [`${dir}/src/**/*.{ts,tsx}`],
  rules: { 'no-restricted-imports': ['error', { patterns: [deep, crossing, ...patterns] }] },
});

export default [
  { ignores: ['**/dist/**', '.base/**', 'outside/**'] },
  { files: ['**/*.{ts,tsx}'], languageOptions: { parser: tseslint.parser } },
  only('packages/contracts', forbid('projection', 'ui', 'workbench')),
  only('packages/ui', forbid('contracts', 'projection', 'workbench')),
  only('packages/projection', forbid('ui', 'workbench')),
  only('apps/workbench'),
];
