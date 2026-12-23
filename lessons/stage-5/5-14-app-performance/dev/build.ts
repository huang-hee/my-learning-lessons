// 打包一份页面代码，并记下每个产物文件里有哪些模块。判题、体积报告和测量脚本都用这一份。
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { build, type Plugin, type Rolldown } from 'vite';

export type Chunk = {
  file: string;
  /** 打开页面就会下载；false 表示要等代码里的 import() 执行 */
  initial: boolean;
  bytes: number;
  gzip: number;
  /** path 是完整路径，同一个包装了两份时靠它区分 */
  modules: { id: string; path: string; bytes: number }[];
};

export type Bundle = {
  files: Map<string, string | Uint8Array>;
  /** 产物文件对应的源码映射，minify 为 false 时才有 */
  maps: Map<string, string>;
  chunks: Chunk[];
  /** 从页面入口静态导入到这个模块的一条路径；进不了首屏时返回 undefined */
  importPath: (module: string) => string[] | undefined;
};

export type Options = {
  /** 用另一个目录里的同名文件替换这几个，用来一次只改一处 */
  replace?: { from: string; files: readonly string[] };
  minify?: boolean;
  alias?: Record<string, string>;
};

// region name
/** 模块的短名字：依赖写成包内路径，自己的代码写成相对路径 */
export function shortName(id: string, root: string): string {
  const clean = id.replace(/^\0/, '').split('?')[0]!;
  const dependency = clean.split(`${sep}node_modules${sep}`).at(-1)!;
  if (clean.startsWith('vite/')) return clean;
  return (dependency === clean ? relative(root, clean) : dependency).split(sep).join('/');
}
// endregion name

// region copies
/** 装了不止一份的包：同一个包名，文件来自几个不同的目录 */
export function duplicates(chunks: readonly Chunk[]) {
  const packages = new Map<string, Map<string, number>>();
  for (const { id, path, bytes } of chunks.flatMap((chunk) => chunk.modules)) {
    const name = id.split('/', id.startsWith('@') ? 2 : 1).join('/');
    const at = path.lastIndexOf(`/node_modules/${name}/`);
    if (at < 0) continue; // 自己的代码
    const dir = path.slice(0, at) + `/node_modules/${name}`;
    const copies = packages.get(name) ?? new Map<string, number>();
    packages.set(name, copies.set(dir, (copies.get(dir) ?? 0) + bytes));
  }
  return [...packages].flatMap(([name, copies]) => {
    if (copies.size < 2) return [];
    const list = [...copies].map(([dir, bytes]) => {
      const manifest = readFileSync(`${dir}/package.json`, 'utf8');
      return { version: (JSON.parse(manifest) as { version: string }).version, bytes, dir };
    });
    return [{ name, copies: list.sort((a, b) => a.version.localeCompare(b.version)) }];
  });
}
// endregion copies

function replaceFiles(root: string, { from, files }: NonNullable<Options['replace']>): Plugin {
  const replaced = new Map(files.map((file) => [join(root, 'src', file), join(from, 'src', file)]));
  return {
    name: 'lesson-replace-files',
    enforce: 'pre',
    load(id) {
      const other = replaced.get(id);
      return other === undefined ? undefined : readFileSync(other, 'utf8');
    },
  };
}

export async function bundle(root: string, options: Options = {}): Promise<Bundle> {
  /** 每个模块静态导入了谁 */
  const imports = new Map<string, readonly string[]>();
  let entry = '';
  const graph: Plugin = {
    name: 'lesson-import-graph',
    buildEnd() {
      for (const id of this.getModuleIds()) {
        const info = this.getModuleInfo(id);
        if (!info) continue;
        imports.set(id, info.importedIds);
        if (info.isEntry) entry = id;
      }
    },
  };
  const before = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  let output: Rolldown.RolldownOutput['output'];
  try {
    ({ output } = (await build({
      root,
      mode: 'production',
      configFile: false,
      logLevel: 'silent',
      plugins: [react(), graph, ...(options.replace ? [replaceFiles(root, options.replace)] : [])],
      resolve: { dedupe: ['react', 'react-dom'], alias: options.alias ?? {} },
      build: {
        write: false,
        minify: options.minify ?? true,
        sourcemap: options.minify === false && 'hidden',
      },
    })) as Rolldown.RolldownOutput);
  } finally {
    process.env['NODE_ENV'] = before;
  }

  // region initial
  const chunks = output.filter((file) => file.type === 'chunk');
  const initial = new Set<string>();
  function visit(file: string) {
    if (initial.has(file)) return;
    initial.add(file);
    // 只沿着静态导入走；dynamicImports 里的文件要等代码执行到 import() 才下载
    for (const next of chunks.find((chunk) => chunk.fileName === file)?.imports ?? []) visit(next);
  }
  for (const chunk of chunks) if (chunk.isEntry) visit(chunk.fileName);
  // endregion initial

  // region paths
  // 从入口沿静态导入广度优先，先走到的就是最短的一条
  const parents = new Map<string, string | undefined>([[entry, undefined]]);
  for (const id of parents.keys())
    for (const next of imports.get(id) ?? []) if (!parents.has(next)) parents.set(next, id);
  const byName = new Map([...parents.keys()].map((id) => [shortName(id, root), id]));
  // endregion paths

  return {
    files: new Map(
      output.map((file) => [`/${file.fileName}`, file.type === 'chunk' ? file.code : file.source]),
    ),
    maps: new Map(
      chunks.flatMap((chunk) => (chunk.map ? [[`/${chunk.fileName}`, chunk.map.toString()]] : [])),
    ),
    chunks: chunks.map((chunk) => ({
      file: chunk.fileName,
      initial: initial.has(chunk.fileName),
      bytes: Buffer.byteLength(chunk.code),
      gzip: gzipSync(chunk.code).length,
      modules: Object.entries(chunk.modules)
        .map(([id, module]) => ({
          id: shortName(id, root),
          path: id.replace(/^\0/, '').split('?')[0]!,
          bytes: module.renderedLength,
        }))
        .sort((left, right) => right.bytes - left.bytes),
    })),
    importPath(module) {
      let id = byName.get(module);
      if (id === undefined) return undefined;
      const path: string[] = [];
      for (; id !== undefined; id = parents.get(id)) path.unshift(shortName(id, root));
      return path;
    },
  };
}
