import { describe, expect, it } from 'vitest';
import { ReplyAccumulator } from '../src/llm/accumulator.ts';

const chunk = (delta: Record<string, unknown>) => ({ choices: [{ index: 0, delta }] });

describe('拼接流式分片', () => {
  it('按到达顺序拼接文字，并返回每片新增的文字', () => {
    const accumulator = new ReplyAccumulator();
    expect(accumulator.add(chunk({ role: 'assistant', content: '' }))).toBe('');
    expect(accumulator.add(chunk({ content: '你好' }))).toBe('你好');
    expect(accumulator.add(chunk({ content: '，世界' }))).toBe('，世界');
    expect(accumulator.result()).toEqual({
      content: '你好，世界',
      toolCalls: [],
      truncated: false,
    });
  });

  it('工具调用按 index 拼接：id 和 name 只在第一片，参数分多片', () => {
    const accumulator = new ReplyAccumulator();
    accumulator.add(
      chunk({
        tool_calls: [
          {
            index: 1,
            id: 'b',
            type: 'function',
            function: { name: 'save_note', arguments: '{"ti' },
          },
        ],
      }),
    );
    accumulator.add(
      chunk({
        tool_calls: [{ index: 0, id: 'a', function: { name: 'calculator', arguments: '{"expr' } }],
      }),
    );
    accumulator.add(chunk({ tool_calls: [{ index: 1, function: { arguments: 'tle":"x"}' } }] }));
    accumulator.add(
      chunk({ tool_calls: [{ index: 0, function: { arguments: 'ession":"1+2"}' } }] }),
    );
    expect(accumulator.result().toolCalls).toEqual([
      { id: 'a', name: 'calculator', arguments: '{"expression":"1+2"}' },
      { id: 'b', name: 'save_note', arguments: '{"title":"x"}' },
    ]);
  });

  it('忽略未知字段和 choices 为空的用量分片', () => {
    const accumulator = new ReplyAccumulator();
    accumulator.add({
      obfuscation: 'xx',
      usage: null,
      choices: [{ index: 0, delta: { content: 'a' } }],
    });
    accumulator.add({ choices: [], usage: { total_tokens: 3 } });
    accumulator.add('不是对象');
    expect(accumulator.result().content).toBe('a');
  });
});
