// 用工具定位到的结论。名字照工具里显示的写（区分大小写），不用写文件名和行号。

// region diagnosis
export interface Leak {
  /** 堆快照对比里，数量随请求一直增长的构造函数（类名） */
  className: string;
  /** 保留路径（Retainers）往上找，第一个在你的代码里能找到的名字：模块级变量名或函数名 */
  retainedBy: string;
}

export interface Diagnosis {
  /** 两处泄漏，先后不限 */
  leaks: Leak[];
  hotspot: {
    /** CPU 分析里自身耗时（Self time）最多的函数 */
    selfTime: string;
    /** 调用它、要改写的那个函数 */
    caller: string;
  };
}

export const diagnosis: Diagnosis = {
  leaks: [
    { className: 'RenderedMessage', retainedBy: 'renderCache' },
    { className: 'TurnState', retainedBy: 'onChange' },
  ],
  hotspot: { selfTime: 'countTokens', caller: 'fitToContext' },
};
// endregion diagnosis
