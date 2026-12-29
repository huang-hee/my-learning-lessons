import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { expect, test } from 'vitest';
import type { ReleaseManifest } from '../solution/src/manifest.ts';
import type { InstalledApp, UpdateDecision } from '../solution/src/update.ts';
import { compare, decideUpdate, outcome, readManifest } from './support.ts';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const file = {
  platform: 'darwin',
  arch: 'arm64',
  url: 'https://updates.example.com/TravelPolicyDesk-1.10.0-arm64.zip',
  size: 119_300_000,
  sha256: 'ab'.repeat(32),
} as const;
const manifest: ReleaseManifest = {
  version: '1.10.0',
  channel: 'stable',
  minimumVersion: '1.5.0',
  rollout: 100,
  notes: '可以按版本查看制度原文。',
  files: [file],
};
const installed: InstalledApp = {
  version: '1.9.0',
  platform: 'darwin',
  arch: 'arm64',
  channel: 'stable',
  installId: 'device-1',
};

function seal(payload: string, key: KeyObject = privateKey) {
  return JSON.stringify({
    payload,
    signature: sign(null, Buffer.from(payload), key).toString('base64'),
  });
}

const read = (body: string) => outcome(() => readManifest(body, pem));

test('更新清单先核对签名，签名不对或内容不合约定都不采用', async () => {
  const payload = JSON.stringify(manifest);
  compare(await read(seal(payload)), manifest, '读一份签名正确的清单');
  compare(
    await read(seal(JSON.stringify(manifest, null, 2))),
    manifest,
    '清单的原文带换行和缩进，签名算在这份原文上',
  );

  const envelope = JSON.parse(seal(payload)) as { payload: string; signature: string };
  const forged = payload.replace('ab'.repeat(32), 'cd'.repeat(32));
  const stranger = generateKeyPairSync('ed25519').privateKey;
  for (const [action, body] of [
    ['清单里的摘要被换掉，签名还是原来的', JSON.stringify({ ...envelope, payload: forged })],
    ['清单被换掉，并用另一把私钥重新签名', seal(forged, stranger)],
    ['签名是空的', JSON.stringify({ ...envelope, signature: '' })],
    [
      '签名不对，内容也不是 JSON。先核对签名，不要去解析没有核对过的内容',
      JSON.stringify({ ...envelope, payload: '<html>' }),
    ],
  ] as const) {
    compare(await read(body), '抛出 untrusted', action);
  }

  // 值是 undefined 的字段，转成 JSON 时会去掉
  const missingVersion = { ...manifest, version: undefined };
  for (const [action, body] of [
    ['更新源返回了一张网页', '<!doctype html>'],
    ['返回的 JSON 里没有签名', JSON.stringify({ payload })],
    ...(
      [
        ['少了版本号', missingVersion],
        ['版本号只有两段', { ...manifest, version: '1.10' }],
        ['版本号带前导零', { ...manifest, version: '1.010.0' }],
        ['最低版本比新版还高', { ...manifest, minimumVersion: '2.0.0' }],
        ['渠道不认识', { ...manifest, channel: 'nightly' }],
        ['放量比例超过 100', { ...manifest, rollout: 101 }],
        ['放量比例写成了文字', { ...manifest, rollout: '10' }],
        ['更新说明是数字', { ...manifest, notes: 1100 }],
        ['files 不是数组', { ...manifest, files: file }],
        ['包的地址不是网址', { ...manifest, files: [{ ...file, url: '../package.zip' }] }],
        ['包的大小是负数', { ...manifest, files: [{ ...file, size: -1 }] }],
        ['包的摘要不是 64 位十六进制', { ...manifest, files: [{ ...file, sha256: '../x' }] }],
      ] as const
    ).map(([action, value]) => [action, seal(JSON.stringify(value))] as const),
  ] as const) {
    compare(await read(body), '抛出 bad_manifest', `签名没有问题，但是${action}`);
  }
});

const decide = (app: Partial<InstalledApp>, release: Partial<ReleaseManifest>) =>
  outcome(() => decideUpdate({ ...installed, ...app }, { ...manifest, ...release }));

/** 只看要紧的几项，更新说明之类不比较 */
async function verdict(app: Partial<InstalledApp>, release: Partial<ReleaseManifest>) {
  const decision = await decide(app, release);
  if (typeof decision === 'string') return decision;
  if (decision.status !== 'available') return decision.status;
  const { version, required } = decision.release;
  return `${required ? '必须' : '可以'}更新到 ${version}`;
}

test('按数字逐段比较版本，平台、架构和渠道都对得上才提供更新', async () => {
  for (const [now, next, expected] of [
    ['1.9.0', '1.10.0', '可以更新到 1.10.0'],
    ['1.9.0', '1.9.1', '可以更新到 1.9.1'],
    ['1.9.9', '2.0.0', '可以更新到 2.0.0'],
    ['1.0.2026', '1.1.0', '可以更新到 1.1.0'],
    ['1.9.0', '1.999999999.0', '可以更新到 1.999999999.0'],
    ['1.10.0', '1.10.0', 'up-to-date'],
    ['1.10.0', '1.9.0', 'up-to-date'],
    ['2.0.0', '1.99.99', 'up-to-date'],
  ] as const) {
    compare(
      await verdict({ version: now }, { version: next, minimumVersion: '0.1.0' }),
      expected,
      `装的是 ${now}，清单里是 ${next}`,
    );
  }
  const unknown = await verdict({ version: '1.10' }, { version: '1.10.0' });
  compare(
    unknown.startsWith('抛出') ? '报错' : unknown,
    '报错',
    '这台电脑上的版本号写成了 1.10，只有两段，认不出来',
  );
  const intel = { ...file, arch: 'x64', url: 'https://updates.example.com/x64.zip' } as const;
  const both = await decide({ arch: 'x64' }, { files: [file, intel] });
  compare(
    typeof both === 'object' && both.status === 'available' ? both.release.file : both,
    intel,
    '清单里有 arm64 和 x64 两个包，这台电脑是 x64',
  );
  for (const [action, app] of [
    ['清单里只有 arm64 的包，这台电脑是 x64', { arch: 'x64' }],
    ['清单里只有 macOS 的包，这台电脑是 Windows', { platform: 'win32' }],
    ['这台电脑装的是 beta 渠道，清单是 stable', { channel: 'beta' }],
  ] as const) {
    compare(await verdict(app, {}), 'incompatible', action);
  }
});

test('按设备分批放量，放大比例时先前的设备都还在，调到 0 就停止', async () => {
  const ids = Array.from({ length: 1000 }, (_, index) => `device-${index}`);
  const selected = (version: string, rollout: number) =>
    ids.filter((installId) => {
      const result: UpdateDecision = decideUpdate(
        { ...installed, installId },
        { ...manifest, version, rollout },
      );
      return result.status === 'available';
    });
  const count = (list: string[]) => list.length;
  const small = await outcome(() => selected('1.10.0', 10));
  if (typeof small === 'string') return compare(small, '一组设备', '给 1000 台设备放量 10%');

  expect(
    small.length > 50 && small.length < 200,
    `发生了什么：给 1000 台设备放量 10%\n期望：100 台上下拿到更新\n实际：${small.length} 台`,
  ).toBe(true);
  const again = new Set(selected('1.10.0', 10));
  const lost = small.filter((id) => !again.has(id)).length;
  const added = again.size - (small.length - lost);
  compare(
    lost + added === 0 ? '还是同一批' : `少了 ${lost} 台，多了 ${added} 台`,
    '还是同一批',
    '还是放量 10%，这 1000 台设备再检查一次，和刚才轮到的比',
  );
  const wide = new Set(selected('1.10.0', 40));
  compare(
    small.filter((id) => !wide.has(id)).length,
    0,
    '从 10% 放大到 40%，数一数先前轮到、现在又轮不到的设备',
  );
  compare(count(selected('1.10.0', 100)), 1000, '放量 100%');
  compare(count(selected('1.10.0', 0)), 0, '放量 0%');
  compare(
    await verdict({ version: '1.4.0' }, { rollout: 0 }),
    'not-in-rollout',
    '发现新版有问题，放量调到 0。装着 1.4.0 的设备低于最低版本 1.5.0',
  );
  const next = selected('1.11.0', 10);
  expect(
    next.filter((id) => small.includes(id)).length < small.length / 2,
    '发生了什么：下一个版本也放量 10%\n期望：换一批设备先试\n实际：大半还是上次那一批',
  ).toBe(true);
});

test('低于最低版本时必须更新，不受放量比例影响，并且从不提供更旧的版本', async () => {
  // 找一台 1% 放量轮不到的设备，它低于最低版本时仍然要拿到更新
  const ids = Array.from({ length: 50 }, (_, index) => `device-${index}`);
  const results = new Set<string>();
  for (const installId of ids) {
    results.add(await verdict({ version: '1.4.9', installId }, { rollout: 1 }));
  }
  compare([...results], ['必须更新到 1.10.0'], '50 台装着 1.4.9 的设备，最低版本 1.5.0，放量 1%');
  compare(await verdict({ version: '1.5.0' }, {}), '可以更新到 1.10.0', '装的正好是最低版本 1.5.0');
  compare(
    await verdict({ version: '1.10.0' }, { version: '1.8.0', minimumVersion: '1.8.0' }),
    'up-to-date',
    '更新源退回到一份旧清单，里面是 1.8.0，这台电脑已经是 1.10.0',
  );
});
