import { existsSync, realpathSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { displayPrefix } from '../../../../packages/lesson-cli/src/judge-tools.ts';

/**
 * 从 Python 的输出里找出每个异常：最后一行的类型和原文，加上学习者目录里最靠近出错处的那一帧。
 * source 是那一帧在栈里的原文。栈里多数是 FastAPI、asyncio 的帧，学习者要看的只有自己写的那几行。
 */
export function findErrors(text, target) {
  const errors = [];
  let frame;
  let source;
  let inside = false;
  for (const raw of text.split('\n')) {
    // ExceptionGroup 的每一行前面多一段竖线
    const line = raw.replace(/^\s*[|+] ?/, '');
    if (/^\s*Traceback \(most recent call last\):$/.test(line)) {
      inside = true;
      frame = undefined;
      source = undefined;
      continue;
    }
    if (!inside) continue;
    const place = /^\s*File "([^"]+)", line (\d+)(?:, in (.+))?$/.exec(line);
    if (place !== null) {
      const file = insideOf(target, place[1]);
      if (file !== undefined) {
        frame = `${file} 第 ${place[2]} 行${place[3] ? `（${place[3]}）` : ''}`;
        source = line.trim();
      }
    } else if (/^[A-Za-z_][\w.]*(?::\s|$)/.test(line)) {
      errors.push({ headline: redact(line.replace(/^agent_core\.[\w.]*\./, '')), frame, source });
      inside = false;
    }
  }
  return errors;
}

/** faulthandler 在超时后写下的调用栈（离得最近的在最前面）里，学习者自己的那一帧。 */
export function findStuckFrame(text, target) {
  for (const [, path, line, name] of text.matchAll(/^\s*File "([^"]+)", line (\d+) in (.+)$/gm)) {
    const file = insideOf(target, path);
    if (file !== undefined) return `${file} 第 ${line} 行（${name}）`;
  }
  return undefined;
}

/** 显示成从仓库根目录能直接打开的路径；不在学习者目录里的文件返回 undefined。 */
function insideOf(target, file) {
  if (!existsSync(file)) return undefined;
  const path = relative(realpathSync(target), realpathSync(file));
  if (path.startsWith('..') || path.split(sep).includes('.venv')) return undefined;
  return displayPath(target, file);
}

export function displayPath(target, file) {
  const path = relative(realpathSync(target), realpathSync(file));
  return `${displayPrefix(realpathSync(target))}${path.split(sep).join('/')}`;
}

/** 异常的原文里可能带着请求头或密钥，不显示出来。 */
export function redact(text) {
  return text
    .replace(/\b(Bearer)\s+[^\s'",)]+/gi, '$1 ***')
    .replace(/\b(?:contract-key|sk|key|api[-_]?key)[-_=][\w-]{4,}/gi, '***');
}
