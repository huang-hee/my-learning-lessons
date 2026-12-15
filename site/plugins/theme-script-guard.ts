import type { UserConfig } from '@rspress/core';
// 框架没有关闭或替换这段脚本的配置项，只能在构建时改写；从框架内部取原文用于逐字比对
import { getInlineThemeScript } from '@rspress/core/dist/node/constants.js';

type HtmlTagDescriptor = NonNullable<
  NonNullable<NonNullable<UserConfig['builderConfig']>['html']>['tags']
>;
type HtmlTagHandler = Extract<HtmlTagDescriptor, (...args: never[]) => unknown>;

const STORAGE_READ = "localStorage.getItem('rspress-theme-appearance')";
// 浏览器禁用本地存储时读取会抛错：改为读不到就当没有保存过（跟随系统），深色系统不再先闪一下浅色
const SAFE_STORAGE_READ =
  "(function(){try{return localStorage.getItem('rspress-theme-appearance')}catch(e){return null}})()";

/**
 * 改写 Rspress 注入到 <head> 的主题初始化脚本，只把读取本地存储包进 try/catch，其余逻辑不变。
 * 框架升级后脚本内容变了（与框架当前版本生成的原文对不上、或找不到这段脚本），直接让构建失败。
 */
export function rewriteThemeScript(original: string): string {
  const occurrences = original.split(STORAGE_READ).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `[theme-script-guard] 主题初始化脚本里读取本地存储的写法变了（找到 ${occurrences} 处），请对照框架新版本更新改写规则`,
    );
  }
  return original.replace(STORAGE_READ, SAFE_STORAGE_READ);
}

export function guardThemeScript(darkMode: boolean): HtmlTagHandler {
  const expected = getInlineThemeScript(darkMode);
  return (tags) => {
    const index = tags.findIndex(
      (tag) =>
        tag.tag === 'script' &&
        typeof tag.children === 'string' &&
        tag.children.includes('rspress-theme-appearance'),
    );
    const tag = tags[index];
    if (!tag) {
      throw new Error(
        '[theme-script-guard] 没找到框架注入的主题初始化脚本，框架的注入方式可能变了',
      );
    }
    if (tag.children !== expected) {
      throw new Error(
        '[theme-script-guard] 主题初始化脚本与框架当前版本生成的原文不一致，请检查框架升级后的变化',
      );
    }
    const next = [...tags];
    next[index] = { ...tag, children: rewriteThemeScript(expected) };
    return next;
  };
}
