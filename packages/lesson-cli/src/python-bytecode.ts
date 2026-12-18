import { join } from 'node:path';

/** 同一秒内改动前后的文件一样大时，Python 可能沿用旧字节码。每次将读取路径指向空目录，并禁止写入缓存。 */
export function isolatedPythonBytecode(directory: string): NodeJS.ProcessEnv {
  return {
    PYTHONPYCACHEPREFIX: join(directory, 'pycache'),
    PYTHONDONTWRITEBYTECODE: '1',
  };
}
