// 在练习目录里运行 mvn test，列出每个测试类里的测试和耗时。
import { runTests } from './report.mjs';

process.exit(runTests({ cwd: process.cwd(), args: ['clean'] }));
