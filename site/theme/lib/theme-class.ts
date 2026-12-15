/**
 * Rspress 切换深色时加在 html 上的类名。框架的公开 Hook（useDark）在 hydration 时与服务端结果不一致，
 * 所以顶栏和设计变量直接依赖这个类名；单测 test/theme-class-contract.test.ts 会在框架改名时报错。
 */
export const DARK_CLASS = 'rp-dark';
