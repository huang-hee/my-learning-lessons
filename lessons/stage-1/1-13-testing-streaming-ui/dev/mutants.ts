/**
 * 判题用的错误实现：在 1.7 参考答案上各改一处，每一种对应一个真实会犯的错误。
 * 学习者的测试在正确实现上全部通过、换上某个错误实现后有测试失败，才算「能发现」这种错误。
 */

export type ImplementationFile = 'useChatStream.ts' | 'readEvents.ts';

export interface Mutant {
  id: string;
  /** 判题要求里的说法：「能发现：……」 */
  bug: string;
  /** 这种错误会让用户看到什么 */
  symptom: string;
  /** 想发现它，测试要检查什么（不给代码，只指方向） */
  hint: string;
  file: ImplementationFile;
  /** 在参考答案上做的替换，每一处原文都必须恰好出现一次 */
  patches: readonly (readonly [from: string, to: string])[];
}

export const MUTANTS: readonly Mutant[] = [
  {
    id: 'all-at-once',
    bug: '回复要等到结束才一次性出现',
    symptom: '生成的几十秒里页面上只有一个省略号，整段回复最后一下子冒出来',
    hint: '测试要在流结束之前、每发一片之后就看一次页面，只在最后检查完整文字发现不了它',
    file: 'useChatStream.ts',
    patches: [
      ['let finished = false;', "let finished = false;\n      let pending = '';"],
      ['if (delta) appendToReply(replyId, delta);', 'if (delta) pending += delta;'],
      [
        "if (!finished) throw new Error('连接在回复结束前断开了，回复不完整');",
        "if (!finished) throw new Error('连接在回复结束前断开了，回复不完整');\n      appendToReply(replyId, pending);",
      ],
    ],
  },
  {
    id: 'stale-closure',
    bug: '后到的一片覆盖了前面的内容',
    symptom: '第一片文字到达后，刚发的问题和回复一起从页面上消失（拼接用的是发送那一刻的旧列表）',
    hint: '测试要让回复分几片到达，检查页面上的文字是前后接起来的',
    file: 'useChatStream.ts',
    patches: [
      ['setMessages((current) =>\n      current.map(', 'setMessages(\n      messages.map('],
    ],
  },
  {
    id: 'stop-keeps-request',
    bug: '停止后请求没有中断',
    symptom: '点了停止，页面看着停了，请求却还在跑，模型继续生成、继续计费',
    hint: '测试要在点停止之后，去假服务那一侧检查这个请求是不是被中断了，页面上看不出来',
    file: 'useChatStream.ts',
    patches: [
      [
        '    controllerRef.current?.abort();\n    controllerRef.current = null;',
        '    controllerRef.current = null;',
      ],
    ],
  },
  {
    id: 'stop-shows-error',
    bug: '停止后页面显示出错',
    symptom: '用户自己点了停止，页面却弹出错误提示和重试按钮，像是出了故障',
    hint: '错误提示是停止之后过一会儿才出现的，测试要先等页面回到能发送的状态，再检查没有错误提示',
    file: 'useChatStream.ts',
    patches: [['      if (controller.signal.aborted) return;\n', '']],
  },
  {
    id: 'cut-as-complete',
    bug: '没收到结束标记就断开时被当成正常结束',
    symptom: '网断了，页面却像回复已经完成，用户拿着半截回复，不知道它不完整',
    hint: '测试要让假服务不发结束标记就关闭连接，检查页面提示了回复不完整',
    file: 'useChatStream.ts',
    patches: [
      ["      if (!finished) throw new Error('连接在回复结束前断开了，回复不完整');\n", ''],
    ],
  },
  {
    id: 'split-character',
    bug: '网络分片切开汉字时出现乱码',
    symptom: '回复里偶尔出现乱码、少几个字，只在分片恰好切在一个汉字的几个字节中间时出现，很难复现',
    hint: '这种错误只在分片切在汉字中间时出现：单独测 readEvents，把同一段字节在不同位置切开喂给它',
    file: 'readEvents.ts',
    patches: [['decoder.decode(value, { stream: true })', 'decoder.decode(value)']],
  },
];

/** 在参考答案的源码上应用替换；原文找不到或不唯一时抛错，说明参考答案改过、错误实现要跟着改 */
export function applyPatches(source: string, mutant: Mutant): string {
  let result = source;
  for (const [from, to] of mutant.patches) {
    const count = result.split(from).length - 1;
    if (count !== 1) {
      throw new Error(
        `错误实现「${mutant.id}」的替换原文在 ${mutant.file} 里出现了 ${count} 次，应为 1 次：${from}`,
      );
    }
    result = result.replace(from, to);
  }
  return result;
}
