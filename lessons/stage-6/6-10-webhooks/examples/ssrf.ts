// 发送方：接收地址是客户填的，发之前先看它指向哪里
import { BlockList, isIPv6 } from 'node:net';

// #region blocklist
const internal = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // 云主机的元数据服务在这里
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 3],
] as const)
  internal.addSubnet(network, prefix, 'ipv4');
internal.addAddress('::', 'ipv6');
internal.addAddress('::1', 'ipv6');
internal.addSubnet('fc00::', 7, 'ipv6');
internal.addSubnet('fe80::', 10, 'ipv6');
// #endregion blocklist

type Lookup = (host: string) => Promise<string[]>;

// #region check-target
/** 返回可以连接的 IP。之后就连这个 IP，不再查一次域名 */
async function checkTarget(address: string, lookup: Lookup): Promise<string> {
  const url = new URL(address);
  if (url.protocol !== 'https:') throw new Error('只接受 https');
  if (url.username || url.password) throw new Error('地址里不能带用户名和密码');
  const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ''));
  for (const ip of addresses) {
    if (internal.check(ip, isIPv6(ip) ? 'ipv6' : 'ipv4')) throw new Error(`${ip} 是内部地址`);
  }
  const [first] = addresses;
  if (!first) throw new Error('域名没有地址');
  return first;
}
// #endregion check-target

// 假的域名解析，不联网。填的本来就是 IP 时原样返回
const names: Record<string, string[]> = {
  'hooks.customer.example': ['203.0.113.10'],
  'intranet.customer.example': ['10.0.3.7'],
  'mixed.customer.example': ['203.0.113.11', '127.0.0.1'],
};
const lookup: Lookup = (host) => Promise.resolve(names[host] ?? [host]);

for (const address of [
  'https://hooks.customer.example/webhooks/policy-hub',
  'http://hooks.customer.example/webhooks/policy-hub',
  'https://169.254.169.254/latest/meta-data/',
  'https://0x7f000001/admin',
  'https://[::1]:8610/',
  'https://[::ffff:127.0.0.1]/',
  'https://intranet.customer.example/',
  'https://mixed.customer.example/',
]) {
  const result = await checkTarget(address, lookup).then(
    (ip) => `可以，连接 ${ip}`,
    (error: Error) => `拒绝，${error.message}`,
  );
  console.log(`${address}\n   ${result}`);
}
