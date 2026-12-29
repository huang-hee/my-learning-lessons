import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ReleaseFile, ReleaseManifest } from './manifest.ts';

/** 下载时服务器怎么表现 */
export type Delivery = 'normal' | 'tampered' | 'cut' | 'silent' | 'endless';

/**
 * 本机的更新源：每次启动现做一对实验密钥。
 * 正式发布时私钥只放在发布任务里，清单和包放在普通的静态文件服务上。
 */
export async function startReleaseServer() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  let delivery: Delivery = 'normal';
  let downloads = 0;
  let archive = new Uint8Array();
  let envelope = '';

  const server = createServer((request, response) => {
    if (!envelope) {
      response.writeHead(404).end();
    } else if (request.url === '/latest.json') {
      response.setHeader('content-type', 'application/json').end(envelope);
    } else {
      downloads += 1;
      send(response, archive, delivery);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // #region publish
  /** 发布一个版本：算摘要，写清单，用私钥签名 */
  function publish(content: Uint8Array<ArrayBuffer>, details: Partial<ReleaseManifest> = {}) {
    archive = content;
    const file: ReleaseFile = {
      platform: 'darwin',
      arch: process.arch === 'x64' ? 'x64' : 'arm64',
      url: `${origin}/package.zip`,
      size: content.byteLength,
      sha256: createHash('sha256').update(content).digest('hex'),
    };
    const manifest: ReleaseManifest = {
      version: '1.10.0',
      channel: 'stable',
      minimumVersion: '1.0.0',
      rollout: 100,
      notes: '可以按版本查看制度原文。',
      files: [file],
      ...details,
    };
    const payload = JSON.stringify(manifest);
    const signature = sign(null, Buffer.from(payload), privateKey).toString('base64');
    envelope = JSON.stringify({ payload, signature });
    return file;
  }
  // #endregion publish

  return {
    feed: `${origin}/latest.json`,
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    publish,
    behave: (next: Delivery) => void (delivery = next),
    downloads: () => downloads,
    async close() {
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    },
  };
}

function send(response: ServerResponse, archive: Uint8Array, delivery: Delivery) {
  const half = archive.subarray(0, Math.floor(archive.byteLength / 2));
  if (delivery === 'tampered') {
    const changed = Uint8Array.from(archive);
    changed[0] = (changed[0] ?? 0) ^ 1;
    response.end(changed);
  } else if (delivery === 'cut') {
    response.writeHead(200, { 'content-length': archive.byteLength });
    response.write(half, () => response.destroy());
  } else if (delivery === 'silent') {
    response.write(half);
  } else if (delivery === 'endless') {
    // 真有恶意的服务器不会停，这里最多发 50 份，免得撑满内存
    let copies = 0;
    const again = () => {
      if (response.destroyed) return;
      copies += 1;
      if (copies > 50) response.end();
      else if (response.write(archive)) setImmediate(again);
      else response.once('drain', again);
    };
    again();
  } else {
    response.end(archive);
  }
}
