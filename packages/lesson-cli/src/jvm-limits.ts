import { JudgeEnvironmentError } from './reporters/types.ts';

/**
 * 判题启动的 Java 进程都带内存上限。不带时堆上限是电脑内存的四分之一，
 * 循环停不下来又一直往集合里追加的代码会把整台电脑拖慢。
 */

const TEST_HEAP_MB = 256;
const MIN_HEAP_MB = 64;
const MAX_HEAP_MB = 1024;

/** 命令行上写了几次 -Xmx 时后面的生效，所以都放在前面：课程和使用者自己写了的以他们的为准 */
const limits = (heapMb: number): string => `-Xmx${heapMb}m -XX:MaxMetaspaceSize=256m`;

/** Maven 自己的进程，编译也在这个进程里 */
export const MAVEN_LIMITS = limits(512);

/** 跑测试的进程。heap 是判题命令里 --heap 后面的数 */
export function testLimits(heap: string | undefined): string {
  if (heap === undefined) return limits(TEST_HEAP_MB);
  const megabytes = Number(heap);
  if (!Number.isInteger(megabytes) || megabytes < MIN_HEAP_MB || megabytes > MAX_HEAP_MB) {
    throw new JudgeEnvironmentError(
      `--heap 后面应为 ${MIN_HEAP_MB}～${MAX_HEAP_MB} 的整数，单位 MB，实际是「${heap}」`,
    );
  }
  return limits(megabytes);
}

/** pom.xml 里写了 argLine 时，命令行的 -DargLine 不起作用，直接加在它前面 */
export function limitArgLine(pom: string, testJvm: string): string {
  return pom.replace(/<argLine>(?=\s*[^\s<])/g, `<argLine>${testJvm} `);
}

/** argLine 写成了属性：命令行的 -DargLine 会盖掉它，不能再加 */
export function hasArgLineProperty(pom: string): boolean {
  return /<properties>(?:(?!<\/properties>)[\s\S])*<argLine>\s*[^\s<]/.test(pom);
}
