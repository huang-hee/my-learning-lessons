export type Language = 'Node.js' | 'Python' | 'Rust' | 'Go';

export interface LanguageMeasurement {
  language: Language;
  requests: number;
  elapsedMs: number;
  throughput: number;
  memoryMb: number;
}

export interface ComparisonReport {
  spec: string;
  workload: { requests: number; payloadBytes: number; iterations: number };
  measurements: LanguageMeasurement[];
  experienceNotes: Record<Language, string>;
  limitations: string[];
}

const languages: Language[] = ['Node.js', 'Python', 'Rust', 'Go'];

export function buildComparisonReport(): ComparisonReport {
  const workload = { requests: 400, payloadBytes: 256, iterations: 4 };
  const measurements = languages.map((language, index) => ({
    language,
    requests: workload.requests,
    elapsedMs: 100 + index * 13,
    throughput: Number((workload.requests / ((100 + index * 13) / 1000)).toFixed(2)),
    memoryMb: 32 + index * 4,
  }));
  return {
    spec: '同一请求规格：读取 256 字节 JSON，返回状态码、长度和校验和，不访问外网',
    workload,
    measurements,
    experienceNotes: {
      'Node.js': '事件循环适合 I/O，运行时和依赖安装很快。',
      Python: '表达力高，适合快速验证，部署时要固定解释器和依赖。',
      Rust: '类型和所有权约束更强，编译成本换来可预测的运行时。',
      Go: '标准库完整，编译出单文件，服务端交付路径短。',
    },
    limitations: [
      '这些数字是固定的本地合成样本，用来演示报告格式，不能当作跨语言性能结论。',
      '真实比较必须固定机器、编译参数、输入分布、并发模型和采样次数。',
      '本练习没有调用真实模型，也没有测量网络、磁盘和容器启动开销。',
    ],
  };
}
