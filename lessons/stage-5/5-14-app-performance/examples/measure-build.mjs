import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const lesson = fileURLToPath(new URL('..', import.meta.url));
const staticFiles = new Map();
const typeByExtension = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
};

// #region manifest
function staticResources(manifest, entry) {
  const visited = new Set();
  const files = new Set();
  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    files.add(chunk.file);
    for (const css of chunk.css ?? []) files.add(css);
    for (const asset of chunk.assets ?? []) files.add(asset);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  visit(entry);
  return files;
}
// #endregion manifest

async function measure(root, outDir, label, heap = false) {
  await build({
    root,
    configFile: join(lesson, 'dev', 'vite.config.ts'),
    base: `/${label}/`,
    logLevel: 'silent',
    build: {
      outDir,
      manifest: true,
      sourcemap: false,
      emptyOutDir: true,
      ...(heap ? { minify: false } : {}),
    },
  });
  const manifest = JSON.parse(await readFile(join(outDir, '.vite', 'manifest.json'), 'utf8'));
  const entry = Object.entries(manifest).find(([, chunk]) => chunk.isEntry)?.[0];
  if (entry === undefined) throw new Error('构建清单没有页面入口');
  const initial = staticResources(manifest, entry);
  initial.add('index.html');
  const totals = { initialBytes: 0, initialGzipBytes: 0, deferredBytes: 0, deferredGzipBytes: 0 };
  const auditLocation = new Set();
  for (const path of await readdir(outDir, { recursive: true, withFileTypes: true })) {
    if (!path.isFile() || path.name === 'manifest.json') continue;
    const relative = join(path.parentPath, path.name).slice(outDir.length + 1);
    const bytes = await readFile(join(outDir, relative));
    const gzipped = gzipSync(bytes);
    if (bytes.includes('AR-1600'))
      auditLocation.add(initial.has(relative) ? 'initial' : 'deferred');
    if (initial.has(relative)) {
      totals.initialBytes += bytes.length;
      totals.initialGzipBytes += gzipped.length;
    } else {
      totals.deferredBytes += bytes.length;
      totals.deferredGzipBytes += gzipped.length;
    }
    const contentType = typeByExtension[extname(relative)] ?? 'application/octet-stream';
    staticFiles.set(`/${label}/${relative}`, { bytes, contentType });
  }
  return { ...totals, auditLocation: [...auditLocation].join(', ') };
}

async function serve(port) {
  const script = await readFile(join(lesson, 'examples', 'measure-browser.mjs'));
  staticFiles.set('/measure-browser.mjs', { bytes: script, contentType: typeByExtension['.mjs'] });
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname === '/') {
      response.writeHead(302, { Location: '/optimized/' }).end();
      return;
    }
    const path = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
    const file = staticFiles.get(path);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': file.contentType, 'Cache-Control': 'no-store' });
    response.end(file.bytes);
  });
  await new Promise((listen, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', listen);
  });
  process.stdout.write(
    `基线 http://127.0.0.1:${port}/baseline/\n优化 http://127.0.0.1:${port}/optimized/\n`,
  );
  await new Promise((done) => {
    function stop() {
      process.off('SIGTERM', stop);
      process.off('SIGINT', stop);
      server.close(done);
    }
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  });
}

const temp = await mkdtemp(join(tmpdir(), 'mll-5-14-'));
try {
  const args = process.argv.slice(2);
  const target = args.indexOf('--target');
  if (target !== -1) {
    const result = await measure(resolve(args[target + 1]), join(temp, 'target'), 'target');
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else {
    const heap = args.includes('--heap');
    const serveIndex = args.indexOf('--serve');
    if (heap && serveIndex === -1) throw new Error('堆快照示例需要同时指定 --serve');
    const baseline = await measure(
      join(lesson, 'starter'),
      join(temp, 'baseline'),
      'baseline',
      heap,
    );
    const candidateIndex = args.indexOf('--candidate');
    const candidate =
      candidateIndex === -1 ? join(lesson, 'solution') : resolve(args[candidateIndex + 1]);
    const optimized = await measure(candidate, join(temp, 'optimized'), 'optimized', heap);
    if (!heap) console.table({ baseline, optimized });
    if (serveIndex !== -1) await serve(Number(args[serveIndex + 1] ?? '5314'));
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
