import { StrictMode, useState, useSyncExternalStore, type ComponentType } from 'react';
import { AttachmentList } from './AttachmentList.tsx';
import { predictions } from './predictions.ts';
import {
  countsVersion,
  FilteredList,
  InlineHeader,
  KeyedModeSwitch,
  ModeSwitch,
  mountCount,
  PinButton,
  renderCount,
  resetCounts,
  SaveDraft,
  ShellHeader,
  subscribeCounts,
} from './scenarios/index.ts';

interface Scene {
  title: string;
  action: string;
  Component: ComponentType;
  /** 读计数：示例页每次计数变化都重新读 */
  actual: () => string;
  prediction: number | null;
}

const SCENES: Scene[] = [
  {
    title: '① SaveDraft',
    action: '点一次「保存」',
    Component: SaveDraft,
    actual: () => `SaveDraft 渲染 ${renderCount('SaveDraft')} 次`,
    prediction: predictions.saveDraftClick,
  },
  {
    title: '② PinButton',
    action: '连点三次「置顶」',
    Component: PinButton,
    actual: () => `PinButton 渲染 ${renderCount('PinButton')} 次`,
    prediction: predictions.pinThreeClicks,
  },
  {
    title: '③-a InlineHeader',
    action: '点一次「置顶」',
    Component: InlineHeader,
    actual: () => `Avatar 渲染 ${renderCount('Avatar')} 次`,
    prediction: predictions.avatarRenders.inline,
  },
  {
    title: '③-b ShellHeader',
    action: '点一次「置顶」',
    Component: ShellHeader,
    actual: () => `Avatar 渲染 ${renderCount('Avatar')} 次`,
    prediction: predictions.avatarRenders.asChildren,
  },
  {
    title: '④-a ModeSwitch',
    action: '点两次「切换」',
    Component: ModeSwitch,
    actual: () => `DraftBox 挂载 ${mountCount('DraftBox')} 次`,
    prediction: predictions.draftBoxMounts.sameType,
  },
  {
    title: '④-b KeyedModeSwitch',
    action: '点两次「切换」',
    Component: KeyedModeSwitch,
    actual: () => `DraftBox 挂载 ${mountCount('DraftBox')} 次`,
    prediction: predictions.draftBoxMounts.withKey,
  },
  {
    title: '⑤ FilteredList',
    action: '在输入框里打一个字',
    Component: FilteredList,
    actual: () => `FilteredList 渲染 ${renderCount('FilteredList')} 次`,
    prediction: predictions.filterOneKey,
  },
];

export function App() {
  const [strict, setStrict] = useState(true);
  const [active, setActive] = useState(0);
  const scene = SCENES[active]!;
  // 一次只挂一个场景：③、④ 的两种写法数的是同一个组件名，同时挂着会数到一起
  const content = <scene.Component key={active} />;

  return (
    <main className="page">
      <header>
        <h1>React 渲染与调和</h1>
        <p className="page__hint">
          选一个场景，点「计数清零」，再照着做一遍操作，对比实际次数和你在 predictions.ts
          里的预测。预测按不开 StrictMode 算。
        </p>
      </header>

      <section className="panel" aria-labelledby="scenes-title">
        <h2 id="scenes-title">渲染次数</h2>
        <div className="panel__toolbar">
          <label className="panel__strict">
            <input
              type="checkbox"
              checked={strict}
              onChange={(event) => {
                setStrict(event.target.checked);
                resetCounts();
              }}
            />
            用 StrictMode 包住场景
          </label>
          <button type="button" onClick={resetCounts}>
            计数清零
          </button>
        </div>
        <div className="panel__tabs" role="group" aria-label="选择场景">
          {SCENES.map((item, index) => (
            <button
              key={item.title}
              type="button"
              aria-pressed={index === active}
              onClick={() => {
                setActive(index);
                resetCounts();
              }}
            >
              {item.title}
            </button>
          ))}
        </div>
        <div className="scene">
          <p className="scene__action">操作：{scene.action}</p>
          <div className="scene__stage">
            {/* 切换 StrictMode 时外层元素的类型变了，场景会整个重新挂载 */}
            {strict ? <StrictMode>{content}</StrictMode> : content}
          </div>
          <Counter scene={scene} strict={strict} />
        </div>
      </section>

      <section className="panel" aria-labelledby="list-title">
        <h2 id="list-title">附件列表</h2>
        <p className="page__hint">
          给每一行填上备注，再移除第一行、或者在最前面加一个同名文件，看备注有没有跟着文件走。
        </p>
        <AttachmentList initialNames={['需求.md', '截图.png', '日志.txt']} />
      </section>
    </main>
  );
}

function Counter({ scene, strict }: { scene: Scene; strict: boolean }) {
  // 计数存在组件外面，变化时由 renderLog 通知这里重新读
  useSyncExternalStore(subscribeCounts, countsVersion);
  return (
    <dl className="scene__counts" aria-live="polite">
      <dt>实际</dt>
      <dd>{scene.actual()}</dd>
      <dt>你的预测</dt>
      <dd>
        {scene.prediction === null ? '还没填' : `${scene.prediction} 次`}
        {strict && '（按不开 StrictMode 算）'}
      </dd>
    </dl>
  );
}
