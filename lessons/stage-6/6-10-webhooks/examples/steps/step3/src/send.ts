// 现成的文件：扮演发送方，签名后发一次。用法见课文
import { readFileSync } from 'node:fs';
import { readConfig } from './config.ts';
import { signedHeaders } from './sign.ts';

// send [编号] [版本]，或者 send file <文件>：发一份保存下来的原始正文
const [first = 'evt-1', second = '3'] = process.argv.slice(2);
const { source, secrets, host, port } = readConfig();
const body =
  first === 'file'
    ? readFileSync(second)
    : Buffer.from(
        JSON.stringify({
          id: first,
          type: 'policy.published',
          library: 'travel',
          policyId: 'expense-policy',
          version: Number(second),
        }),
      );
const response = await fetch(`http://${host}:${port}/webhooks/${source}`, {
  method: 'POST',
  headers: signedHeaders(body, secrets[0] as Buffer, Date.now()),
  body,
  signal: AbortSignal.timeout(10_000),
});
console.log(response.status, await response.text());
