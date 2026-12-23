const names = ['policy', 'workbench', 'audit'];
/** 每个包可以使用谁；没列出的都不行 */
const allowed = { policy: [], workbench: ['policy'], audit: [] };

const deep = {
  regex: '^@desk/[^/]+/',
  message: '只从包的公开入口导入，缺什么就让那个包导出来',
};
const crossing = {
  regex: `^(\\.\\./)+(${names.join('|')})/`,
  message: '跨包用包名导入，相对路径绕过了依赖声明',
};

/** 同名规则后写的会整条盖掉先写的，所以每个包一次写全 */
export default names.map((name) => {
  const banned = names.filter((other) => other !== name && !allowed[name].includes(other));
  const reverse = {
    regex: `^@desk/(${banned.join('|')})$`,
    message: `${name} 不能依赖它，依赖方向见 allowed`,
  };
  return {
    files: [`packages/${name}/**/*.mjs`],
    rules: { 'no-restricted-imports': ['error', { patterns: [deep, crossing, reverse] }] },
  };
});
