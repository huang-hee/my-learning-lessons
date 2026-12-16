// 字符串有长度上限：几百 MB 以上的文件读进来能放进 Buffer，却转不成一个字符串。
// 在课程目录 lessons/stage-2/2-4-buffer-stream 下运行：node examples/string-limit.ts
import { constants } from 'node:buffer';

// region limit
console.log('一个字符串最多', constants.MAX_STRING_LENGTH, '个字符');
// 相当于 readFile 读进一个比上限多 1 字节的日志文件
const whole = Buffer.alloc(constants.MAX_STRING_LENGTH + 1, 'a');
try {
  whole.toString('utf8');
} catch (error) {
  console.log('转成字符串：', (error as NodeJS.ErrnoException).code, (error as Error).message);
}
// endregion limit
