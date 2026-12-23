// region names
/** 状态的六个去处：地址栏、服务端状态、事件流投影，以及界面本地状态的三种寿命 */
export type Layer = 'url' | 'server' | 'stream' | 'draft' | 'preference' | 'transient';

/** 功能模块：每个对应一块用户说得出名字的能力 */
export type Feature = 'session' | 'run' | 'approval' | 'flow' | 'extension' | 'diagnostics';
/** 共享层：被功能模块使用，不知道是谁在用它 */
export type Shared = 'projection' | 'gateway' | 'platform' | 'ui' | 'contracts';
export type ModuleName = 'app' | Feature | Shared;
// endregion names

export interface Placement {
  feature: Feature;
  layer: Layer;
}

// region needs
export const needs = {
  runLink: '把一次运行的链接发给同事，打开就是它',
  timeline: '时间线上每一步的状态和耗时，断线重连后要接得上',
  replayAt: '回放播到第几个事件，关掉回放就丢掉',
  density: '时间线用紧凑还是宽松排版，在这台电脑上长期有效',
  sessionList: '会话列表，在手机上归档，电脑上也要消失',
  question: '写了一半还没发送的问题，刷新后还在',
  answer: '正在逐字出现的回答',
  citation: '回答引用的制度原文，把链接贴进邮件，打开就是当时那一版',
  pending: '等我确认的清单，同事处理掉一条就少一条',
  editedArgs: '审核人改到一半的参数，切走再回来还在',
  submitting: '「批准」按钮正在提交，防止连点',
  canvas: '画布上挪了三个节点，还没点保存',
  nodeState: '画布上的节点随运行进度变色',
  skillSwitch: '某个 Skill 对本团队启用还是停用',
  logFilter: '排障页筛出的时间范围和错误码，要贴进工单',
} as const;
export type NeedId = keyof typeof needs;
// endregion needs

// region placements
/** 每条需求由哪个功能模块负责，状态放在哪一层 */
export const placements: Record<NeedId, Placement | null> = {
  runLink: { feature: 'run', layer: 'url' },
  timeline: { feature: 'run', layer: 'stream' },
  replayAt: { feature: 'run', layer: 'transient' },
  density: { feature: 'run', layer: 'preference' },
  sessionList: { feature: 'session', layer: 'server' },
  question: { feature: 'session', layer: 'draft' },
  answer: { feature: 'session', layer: 'stream' },
  citation: { feature: 'session', layer: 'url' },
  pending: { feature: 'approval', layer: 'stream' },
  editedArgs: { feature: 'approval', layer: 'draft' },
  submitting: { feature: 'approval', layer: 'transient' },
  canvas: { feature: 'flow', layer: 'draft' },
  nodeState: { feature: 'flow', layer: 'stream' },
  skillSwitch: { feature: 'extension', layer: 'server' },
  logFilter: { feature: 'diagnostics', layer: 'url' },
};
// endregion placements

export type Handler = 'gateway' | 'projection' | 'feature' | 'app';

// region situations
export const situations = {
  heartbeat: '收到注释行 `: ping`',
  dropped: '连接断了，最后收到的是 5 号',
  malformed: '6 号事件的 data 里没有 call_id，和契约对不上',
  duplicate: '重连以后又收到一遍 5 号',
  gap: '上一个应用的是 6 号，下一个收到的是 8 号',
  approval: '收到 tool.approval_required，状态要变成等待确认',
  late: '离开任务 A 又回来，第一次打开时发的原文请求才返回',
  expired: '服务返回 401，登录过期了',
} as const;
export type SituationId = keyof typeof situations;
// endregion situations

// region handlers
/** 事件流里的每种情况由哪一层处理 */
export const handlers: Record<SituationId, Handler | null> = {
  heartbeat: 'gateway',
  dropped: 'gateway',
  malformed: 'gateway',
  duplicate: 'projection',
  gap: 'projection',
  approval: 'projection',
  late: 'feature',
  expired: 'app',
};
// endregion handlers

// region sketch
export interface Edge {
  from: ModuleName;
  to: ModuleName;
  why: string;
}

/** 评审会上收到的依赖草图，里面混着违反边界的几条 */
export const sketch: readonly Edge[] = [
  { from: 'app', to: 'run', why: '按路由挂载时间线' },
  { from: 'run', to: 'projection', why: '把事件算成时间线' },
  { from: 'flow', to: 'run', why: '从时间线组件里读状态，给节点上色' },
  { from: 'approval', to: 'gateway', why: '提交确认决定' },
  { from: 'ui', to: 'gateway', why: '按钮自己发归档请求' },
  { from: 'session', to: 'platform', why: '把草稿写进本机存储' },
  { from: 'projection', to: 'gateway', why: '发现缺号就自己重新订阅' },
  { from: 'gateway', to: 'contracts', why: '校验收到的事件' },
  { from: 'contracts', to: 'ui', why: '状态类型引用徽标的颜色' },
  { from: 'diagnostics', to: 'projection', why: '重放一次出问题的运行' },
  { from: 'extension', to: 'app', why: '保存后调用路由跳转' },
  { from: 'app', to: 'platform', why: '启动时判断是网页还是桌面壳' },
];
// endregion sketch

// region may-depend
const features: readonly ModuleName[] = [
  'session',
  'run',
  'approval',
  'flow',
  'extension',
  'diagnostics',
];

/** from 能不能依赖 to */
export function mayDepend(from: ModuleName, to: ModuleName): boolean {
  if (from === to) return true;
  if (from === 'app') return true;
  if (features.includes(from)) return to !== 'app' && !features.includes(to);
  // 共享层之间只剩一种合法方向：需要认识业务数据的两个模块依赖契约
  return (from === 'projection' || from === 'gateway') && to === 'contracts';
}
// endregion may-depend
