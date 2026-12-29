// 按 1.0 写的使用方代码。每次发版前都拿它检查新的类型，它报错就说明不兼容
import { createClient, type AskResult } from '@example/kb-sdk';

// #region app
const client = createClient({ origin: 'https://kb.example.com' });

export function describe(result: AskResult): string {
  switch (result.status) {
    case 'answered':
      return result.answer;
    case 'refused':
      return `转人工：${result.reason}`;
    default: {
      const never: never = result;
      return never;
    }
  }
}

export const policy = client.read('travel', 'expense-policy', 1);
// #endregion app
