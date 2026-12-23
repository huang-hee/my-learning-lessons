/** 把工作区改坏一处：node change.mjs <名字>；还原：node change.mjs reset */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = import.meta.dirname;
const at = (path) => join(root, path);
const write = (path, text) => {
  mkdirSync(join(at(path), '..'), { recursive: true });
  writeFileSync(at(path), text);
  console.log(`写入 ${path}`);
};
const json = (path, change) => {
  const value = JSON.parse(readFileSync(at(path), 'utf8'));
  change(value);
  write(path, `${JSON.stringify(value, null, 2)}\n`);
};
const replace = (path, before, after) =>
  write(path, readFileSync(at(path), 'utf8').replace(before, after));
/** 锁文件跟着依赖声明一起改，安装时不用重新选版本 */
const lock = (before, after) => replace('pnpm-lock.yaml', before, after);

const PROJECTION = `      '@desk/projection':
        specifier: workspace:^
        version: link:../projection
`;

const changes = {
  // region reverse
  /** 组件库开始认识「运行」：不成环的反向依赖 */
  reverse() {
    write(
      'packages/ui/src/RunBadge.tsx',
      `import type { RunView } from '@desk/projection';

export const RunBadge = ({ view }: { view: RunView }) => <span>{view.status}</span>;
`,
    );
    json('packages/ui/package.json', (manifest) => {
      manifest.dependencies = { '@desk/projection': 'workspace:^' };
    });
    json('packages/ui/tsconfig.json', (config) => {
      config.references = [{ path: '../projection' }];
    });
    lock('  packages/ui:\n', `  packages/ui:\n    dependencies:\n${PROJECTION}`);
  },
  // endregion reverse
  // region cycle
  /** 契约反过来用投影：成环的反向依赖 */
  cycle() {
    write(
      'packages/contracts/src/label.ts',
      `import { project } from '@desk/projection';

export const label = (seq: number) => project([{ seq, type: 'run.completed' }]).status;
`,
    );
    json('packages/contracts/package.json', (manifest) => {
      manifest.devDependencies = { '@desk/projection': 'workspace:^' };
    });
    json('packages/contracts/tsconfig.json', (config) => {
      config.references = [{ path: '../projection' }];
    });
    lock(
      '  packages/contracts: {}\n',
      `  packages/contracts:\n    devDependencies:\n${PROJECTION}`,
    );
  },
  // endregion cycle
  // region imports
  /** 深层导入：从包名后面接内部路径 */
  deep() {
    useStatus('@desk/projection/dist/status.js');
  },
  /** 用相对路径读别的包的源码 */
  source() {
    useStatus('../../../packages/projection/src/status.js');
  },
  /** 用相对路径读别的包的产物 */
  output() {
    useStatus('../../../packages/projection/dist/status.js');
  },
  /** 给别的包的内部目录起一个路径别名 */
  alias() {
    json('apps/workbench/tsconfig.json', (config) => {
      config.compilerOptions.paths = { '~projection/*': ['../../packages/projection/src/*'] };
    });
    useStatus('~projection/status.js');
  },
  // endregion imports
  // region react-copy
  /** 组件库自己带一份 React，版本还和工作台不同 */
  react() {
    json('packages/ui/package.json', (manifest) => {
      delete manifest.peerDependencies;
      delete manifest.devDependencies;
      manifest.dependencies = { react: '19.2.8' };
    });
  },
  // endregion react-copy
  /** 把组件库搬到工作区外面单独安装，再用 link: 接回来 */
  linked() {
    cpSync(at('packages/ui'), at('outside/ui'), {
      recursive: true,
      filter: (path) => !/[\\/](node_modules|dist)$|\.tsbuildinfo$/.test(path),
    });
    // 另一个仓库有自己的工作区配置和锁文件，装出来的是自己的一份 react
    const text = readFileSync(at('pnpm-lock.yaml'), 'utf8');
    const [react] = / {2}react@19\S+:\n {4}resolution: .*\n {4}engines: .*\n/.exec(text);
    const version = /react@([\d.]+)/.exec(react)[1];
    write('outside/ui/pnpm-workspace.yaml', `catalog:\n  react: ${version}\n`);
    write(
      'outside/ui/pnpm-lock.yaml',
      `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

catalogs:
  default:
    react:
      specifier: ${version}
      version: ${version}

importers:

  .:
    devDependencies:
      react:
        specifier: 'catalog:'
        version: ${version}

packages:

${react}
snapshots:

  react@${version}: {}
`,
    );
    json('apps/workbench/package.json', (manifest) => {
      manifest.dependencies['@desk/ui'] = 'link:../../outside/ui';
    });
    replace('apps/workbench/tsconfig.json', '../../packages/ui', '../../outside/ui');
    lock(
      `workspace:^\n        version: link:../../packages/ui`,
      `link:../../outside/ui\n        version: link:../../outside/ui`,
    );
  },
  /** 组件库声明只支持旧版 React */
  peer() {
    json('packages/ui/package.json', (manifest) => {
      manifest.peerDependencies.react = '^18.0.0';
    });
  },
  /** 恢复成刚建好的样子，装好的依赖留着 */
  reset() {
    for (const dir of ['apps', 'packages', 'outside']) {
      rmSync(at(dir), { recursive: true, force: true });
    }
    cpSync(at('.base'), root, { recursive: true });
    console.log('已还原，再运行一次 pnpm install');
  },
};

function useStatus(specifier) {
  const path = 'apps/workbench/src/main.tsx';
  const server = "import { renderToStaticMarkup } from 'react-dom/server';\n";
  const source = readFileSync(at(path), 'utf8')
    .replace(server, `${server}import { statusOf } from '${specifier}';\n`)
    .replace('console.log(render', 'console.log(statusOf(events[2]!));\nconsole.log(render');
  write(path, source);
}

const change = changes[process.argv[2]];
if (!change) {
  console.error(`用法：node change.mjs <${Object.keys(changes).join('|')}>`);
  process.exit(1);
}
change();
