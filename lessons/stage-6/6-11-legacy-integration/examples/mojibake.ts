/** 同一串字节，三种读法。node examples/mojibake.ts */
import { encodeGb18030 } from '../legacy/gb18030.ts';
import { LEGACY_ACCOUNT, startLegacy } from '../legacy/server.ts';

const legacy = await startLegacy();
try {
  const login = await fetch(`${legacy.origin}/zsbz/login.do`, {
    method: 'POST',
    body: new URLSearchParams({ yh: LEGACY_ACCOUNT.user, mm: LEGACY_ACCOUNT.password }),
  });
  const sid = (await login.text()).split('|')[1];
  // #region read-raw
  const response = await fetch(`${legacy.origin}/zsbz/export.do?sid=${sid}&p=4`);
  console.log(response.status, response.headers.get('content-type'));
  const bytes = new Uint8Array(await response.arrayBuffer());
  // 第一行是「业务码|总行数|页码」，第二行起是数据
  const secondLine = bytes.indexOf(0x0a) + 1;
  const sample = bytes.subarray(secondLine, bytes.indexOf(0x0d, secondLine));
  for (const encoding of ['utf-8', 'iso-8859-1', 'gb18030']) {
    console.log(encoding.padEnd(10), new TextDecoder(encoding).decode(sample));
  }
  // #endregion read-raw

  // #region split-bytes
  const row = legacy.rows.find((line) => line.startsWith('1010|')) ?? '';
  const rowBytes = encodeGb18030(row);
  const separators = rowBytes.filter((byte) => byte === 0x7c).length;
  console.log('这一行：', row);
  console.log('字节里有几个 0x7C：', separators, '，解码后有几个 |：', row.split('|').length - 1);
  console.log('「東」的两个字节：', Buffer.from(encodeGb18030('東')).toString('hex'));
  // #endregion split-bytes

  // #region broken-utf8
  const broken = new TextDecoder().decode(sample);
  console.log('解错以后再编回去，和原来一样吗：', Buffer.from(broken).equals(sample));
  // #endregion broken-utf8
} finally {
  await legacy.stop();
}
