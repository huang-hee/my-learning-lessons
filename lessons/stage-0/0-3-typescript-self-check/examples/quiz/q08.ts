// 第 8 题：泛型参数只出现在返回值上。

// region question
interface ToolCall {
  call_id: string;
  name: string;
}

function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

const call = parseJson<ToolCall>('{"id": 1}');
export const upper = call.name.toUpperCase();
// endregion question
