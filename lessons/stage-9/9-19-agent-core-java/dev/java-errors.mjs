const PACKAGE = 'com.mll.agentcore';
const HEADLINE = /^(Caused by: )?((?:[\w$]+\.)+[\w$]*(?:Exception|Error)[\w$]*)(?:: (.*))?$/;
const FRAME = /^\s+at (?:[\w.@-]*\/)*(com\.mll\.agentcore\.[\w.$]+)\.[\w$<>]+\((\w+\.java):(\d+)\)/;

/** 连接池只有一个连接，等不到就是它被谁一直占着；日志里只有等待的一方，占着的一方要自己找 */
const POOL_TIMEOUT = /Connection is not available, request timed out/;
const POOL_ADVICE =
  '唯一的数据库连接一直被占着。看 RunExecutor、ToolCallRunner 的方法上有没有 @Transactional（等模型、等用户时会一直占着它），或者事务里又调用了 REQUIRES_NEW 的方法';

/**
 * 从服务的日志里找出每个异常：最里层原因的类型和原文，加上栈里最靠近它的练习代码。
 * 栈里多数是 Spring、Tomcat 的帧，学习者要看的只有自己写的那一行。
 */
export function findErrors(text, prefix) {
  const errors = [];
  let error;
  for (const line of text.split('\n')) {
    const [, cause, type, message = ''] = HEADLINE.exec(line) ?? [];
    if (type !== undefined) {
      if (cause === undefined || error === undefined) errors.push((error = {}));
      error.type = type;
      error.message = message;
      error.nested = false;
      continue;
    }
    const [, name, file, number] = FRAME.exec(line) ?? [];
    if (error === undefined || name === undefined || error.nested) continue;
    // 每个请求都从过滤器经过，栈底总有这两帧，和出错的地方无关
    if (/\.doFilterInternal\(/.test(line)) continue;
    const path = name.split('.').slice(0, -1).join('/');
    error.frame = `${prefix}src/main/java/${path}/${file} 第 ${number} 行`;
    // 同一层原因只记第一帧，它离出错的地方最近
    error.nested = true;
  }
  // 「第 N 步还没完成」已经写在响应里
  return errors.filter(({ type }) => type !== `${PACKAGE}.Todo`).map(describe);
}

function describe({ type, message, frame }) {
  const short = type.slice(type.lastIndexOf('.') + 1);
  // 等了多少毫秒每次都不同，去掉零头，同一处报错才能合成一条
  const stable = message.replace(/(after \d+)\d{3}ms \(total=.*\)/, '$1000ms');
  return [
    stable === '' ? short : `${short}: ${stable}`,
    ...(frame === undefined ? [] : [`位置：${frame}`]),
  ].join('\n    ');
}

/** 模型请求失败多半是用例故意造的，数据库也出了错时，要看的是数据库那条。 */
export function dropUnrelated(errors) {
  return errors.some((text) => /^SQL\w*Exception\b/.test(text))
    ? errors.filter((text) => !text.startsWith('ModelException'))
    : errors;
}

/** 只看异常不容易想到原因的，补一句往哪里找。 */
export function adviceFor(errors) {
  return errors.some((text) => POOL_TIMEOUT.test(text)) ? [POOL_ADVICE] : [];
}
