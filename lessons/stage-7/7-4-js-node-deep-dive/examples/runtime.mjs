import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs';
import { setImmediate as nextTurn } from 'node:timers/promises';

// #region q01
export function q01() {
  let selected = { version: 1 };
  const captured = selected;
  const fromVariable = () => selected.version;
  const fromCaptured = () => captured.version;

  selected = { version: 2 };
  captured.version = 3;
  return [fromVariable(), fromCaptured()];
}
// #endregion q01

// #region q02
export async function q02() {
  const trace = [];
  const thenable = {
    then(resolve) {
      trace.push('thenable.then');
      resolve('第 2 版');
    },
  };

  const promise = new Promise((resolve) => {
    trace.push('executor');
    resolve(thenable);
    trace.push('after resolve');
  });
  promise.then((value) => trace.push(value));
  trace.push('sync end');
  await promise;
  return trace;
}
// #endregion q02

// #region q03
export function q03() {
  const script = `
    process.nextTick(() => console.log('nextTick'));
    Promise.resolve().then(() => console.log('promise'));
    queueMicrotask(() => console.log('microtask'));
    console.log('sync');
  `;
  function run(type) {
    return execFileSync(process.execPath, [`--input-type=${type}`, '-e', script], {
      encoding: 'utf8',
      timeout: 5000,
    })
      .trim()
      .split('\n');
  }

  return { cjs: run('commonjs'), esm: run('module') };
}
// #endregion q03

// #region q04
export function q04() {
  return new Promise((resolve, reject) => {
    readFile(new URL(import.meta.url), (error) => {
      if (error) {
        reject(error);
        return;
      }

      const trace = [];
      setTimeout(() => {
        trace.push('timeout');
        resolve(trace);
      }, 0);
      setImmediate(() => trace.push('immediate'));
    });
  });
}
// #endregion q04

// #region q05
export async function q05() {
  async function scan(yieldToLoop) {
    const trace = [];
    const heartbeat = nextTurn().then(() => trace.push('heartbeat'));
    for (let batch = 1; batch <= 3; batch++) {
      trace.push(`batch ${batch}`);
      await yieldToLoop();
    }
    await heartbeat;
    return trace;
  }

  return {
    microtasks: await scan(() => Promise.resolve()),
    turns: await scan(() => nextTurn()),
  };
}
// #endregion q05
