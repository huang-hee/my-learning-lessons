// 契约的 TypeScript 类型，手写；和 schemas/ 是否一致由 test/ 核对。
// 这个包也在浏览器里用（画布校验定义、算哈希），src/ 里不引用 node: 模块。
import coreNodeTypes from '../schemas/node-types/core.json' with { type: 'json' };
import builtinTools from '../schemas/tools/builtin.json' with { type: 'json' };

export { canonicalize, hashOf } from './canonical.ts';
export { checkLog } from './log.ts';
export type { LogIssue, LogRule } from './log.ts';
export { containerOf, formatNodePath, iterationPath, parseNodePath } from './paths.ts';
export type { NodePathSegment } from './paths.ts';
export { strictParse } from './strict-parse.ts';
export type { StrictParseIssue, StrictParseReason, StrictParseResult } from './strict-parse.ts';
export { toJsonSchema, validateValue } from './typedesc.ts';
export {
  MAX_EVENT_DATA_BYTES,
  MAX_TOTAL_NODES,
  validateAgent,
  validateBinding,
  validateBindings,
  validateCompileRequest,
  validateCompileResponse,
  validateCondition,
  validateDiagnostic,
  validateExecutorMessage,
  validateGuardCondition,
  validateNodeTypeEntry,
  validatePlan,
  validatePluginHostRequest,
  validatePluginInvocation,
  validatePluginManifest,
  validatePluginResult,
  validateRule,
  validateRunEvent,
  validateToolEntry,
  validateTypeDescriptor,
  validateWorkflow,
} from './validate.ts';
export type { ExecutorMessageName, ValidationIssue } from './validate.ts';

// region 公共

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export interface ErrorBody {
  code: string;
  message: string;
  details?: JsonObject;
}

export interface ErrorResponse {
  error: ErrorBody;
}

export type TypeName = 'string' | 'integer' | 'boolean' | 'object' | 'array' | 'any';

/** 本契约自己的小格式，不是 JSON Schema：交给 ajv 之前先过 toJsonSchema() */
export interface TypeDescriptor {
  type: TypeName;
  properties?: Record<string, TypeDescriptor>;
  required?: string[];
  items?: TypeDescriptor;
  enum?: Json[];
  default?: Json;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  title?: string;
  description?: string;
}

export type ObjectDescriptor = TypeDescriptor & { type: 'object' };

export type Binding = { value: Json } | { ref: string; default?: Json } | { template: string };
export type Bindings = Record<string, Binding>;

export type ComparisonOperator =
  'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le' | 'contains' | 'startsWith' | 'in';

export type Condition =
  | { left: Binding; op: ComparisonOperator; right: Binding }
  | { left: { ref: string }; op: 'exists' | 'empty' }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

// endregion 公共

// region 工作流定义

export interface WorkflowDefinition {
  schemaVersion: 1;
  name: string;
  title: string;
  description?: string;
  inputs: ObjectDescriptor;
  outputs?: Bindings;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  layout?: Layout;
}

/** 定义去掉布局：哈希只对这一部分算 */
export type LogicDefinition = Omit<WorkflowDefinition, 'layout'>;

export interface WorkflowNode {
  id: string;
  /** 命名空间/名称 */
  type: string;
  typeVersion: number;
  title?: string;
  params?: JsonObject;
  inputs?: Bindings;
  policy?: NodePolicy;
  body?: WorkflowBody;
}

export interface NodePolicy {
  timeoutMs?: number;
  retry?: Partial<RetryPolicy>;
  onError?: OnError;
}

export interface RetryPolicy {
  /** 首次执行之外最多再试几次 */
  max: number;
  backoffMs: number;
  factor: number;
  maxBackoffMs: number;
}

export type OnError = 'fail' | 'route';

export interface WorkflowBody {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  output: Bindings;
}

export interface WorkflowEdge {
  from: string;
  /** 不写时是 ok */
  port?: string;
  to: string;
}

export interface Layout {
  /** 键是节点路径 */
  nodes: Record<string, { x: number; y: number }>;
  /** zoom 是百分数 */
  viewport?: { x: number; y: number; zoom: number };
}

// endregion 工作流定义

// region 执行计划

export interface Plan {
  planVersion: 1;
  definition: { name: string; hash: string };
  inputs: ObjectDescriptor;
  nodes: PlanNode[];
  entry: string[];
  outputs?: Bindings;
  /** 编译器不填，工作台 API 拿到计划后填 */
  hash?: string;
}

export interface PlanNode {
  id: string;
  type: string;
  typeVersion: number;
  title?: string;
  params: JsonObject;
  inputs: Bindings;
  policy: PlanPolicy;
  /** 要交给执行器的节点才有 */
  kind?: string;
  in: { from: string; port: string }[];
  /** 出口 → 后继节点 id */
  out: Record<string, string[]>;
  refs: string[];
  body?: PlanBody;
}

export interface PlanPolicy {
  timeoutMs?: number;
  retry?: RetryPolicy;
  onError: OnError;
}

export interface PlanBody {
  nodes: PlanNode[];
  entry: string[];
  output: Bindings;
}

// endregion 执行计划

// region 编译接口和目录

export interface CompileRequest {
  definition: WorkflowDefinition;
  definitionHash: string;
  catalog: Catalog;
}

export type CompileResponse =
  /** 计划没有 hash，由工作台 API 填 */
  | { ok: true; plan: Omit<Plan, 'hash'>; outputsType: TypeDescriptor; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] };

export interface Catalog {
  nodeTypes: NodeTypeEntry[];
  tools: ToolEntry[];
  workflows: WorkflowEntry[];
  agents: AgentEntry[];
}

export type NodeTypeCatalog = NodeTypeEntry[];

export interface NodeTypeEntry {
  type: string;
  typeVersion: number;
  title: string;
  description?: string;
  paramsSchema: ObjectDescriptor;
  /** 参数路径 → 这个位置用哪一种结构校验 */
  structured?: Record<string, 'condition' | 'bindings' | 'typedesc'>;
  inputs:
    | { from: 'none' }
    | { from: 'schema'; schema: ObjectDescriptor }
    | { from: 'any'; min: number }
    | { from: 'tool'; tool?: string }
    | { from: 'workflow' };
  output:
    | { from: 'schema'; schema: ObjectDescriptor }
    | { from: 'inputs' }
    | { from: 'tool'; tool?: string }
    | { from: 'workflow' };
  /** each 指的数组参数里各项的 id 在前，fixed 在后 */
  ports: { fixed: string[]; each?: string };
  body: 'none' | 'foreach' | 'loop';
  run: { by: 'engine' | 'executor'; kind?: string; timeoutMs?: number; retryable: boolean };
}

export interface ToolEntry {
  name: string;
  title: string;
  description: string;
  input: TypeDescriptor;
  /** 没声明就是 any */
  output?: TypeDescriptor;
  effects: 'read' | 'write';
}

export interface WorkflowEntry {
  name: string;
  version: number;
  hash: string;
  planHash: string;
  inputs: ObjectDescriptor;
  outputs: TypeDescriptor;
  /** 它直接调用的流程名 */
  calls: string[];
}

export interface AgentEntry {
  name: string;
  version: number;
  hash: string;
}

/** 九种内置节点类型 */
export const CORE_NODE_TYPES = coreNodeTypes as unknown as NodeTypeCatalog;
/** 内置工具 */
export const BUILTIN_TOOLS = builtinTools as unknown as ToolEntry[];

// endregion 编译接口和目录

// region 诊断

export type StructureCode =
  | 'invalid_json'
  | 'schema_violation'
  | 'duplicate_node_id'
  | 'unknown_edge_endpoint'
  | 'duplicate_edge'
  | 'self_edge';

export type GraphCode =
  | 'cycle'
  | 'unknown_node_type'
  | 'unknown_port'
  | 'missing_body'
  | 'unexpected_body'
  | 'error_port_without_edge';

export type WarningCode = 'policy_ignored' | 'shadowed_node';

export type ReferenceCode =
  | 'param_invalid'
  | 'unknown_input'
  | 'missing_required_input'
  | 'unknown_tool'
  | 'unknown_asset'
  | 'subflow_cycle'
  | 'ref_unknown_node'
  | 'ref_unknown_field'
  | 'ref_not_guaranteed'
  | 'ref_out_of_scope'
  | 'type_mismatch'
  | 'bad_default';

export type DiagnosticCode = StructureCode | GraphCode | WarningCode | ReferenceCode;

export interface Diagnostic {
  code: DiagnosticCode;
  severity: 'error' | 'warning';
  message: string;
  /** JSON Pointer，整份文件的问题是空字符串 */
  pointer: string;
  /** 节点路径 */
  node?: string;
  edge?: { from: string; port: string; to: string };
  related?: string[];
  hint?: string;
}

// endregion 诊断

// region 运行事件

export interface RunEvent<T extends RunEventType = RunEventType> {
  seq: number;
  run_id: string;
  type: T;
  at: string;
  data: RunEventData[T];
}

/** 按 type 收窄 data 用的联合类型 */
export type AnyRunEvent = { [T in RunEventType]: RunEvent<T> }[RunEventType];

export type RunEventType = keyof RunEventData;

export type CancelReason = 'run_cancelled' | 'run_failed' | 'iteration_stopped';

export type LockedAsset =
  | { kind: 'workflow' | 'agent' | 'rule' | 'skill'; name: string; version: number; hash: string }
  | { kind: 'plugin'; name: string; version: string; hash: string };

/** 最外层的运行 depth 是 0，不写 parent 和 ancestry */
export interface RunLineage {
  /** 上级是智能体运行时没有 node */
  parent?: { run_id: string; node?: string };
  depth: number;
  ancestry?: { kind: 'workflow' | 'agent'; name: string }[];
}

export interface WorkflowRunStarted extends RunLineage {
  kind: 'workflow';
  event_schema: 1;
  plan_hash?: string;
  definition: { name: string; version?: number; hash: string };
  locked: LockedAsset[];
  /** 引擎受理的运行一定有 */
  workspace_id?: string;
  traceparent?: string;
  inputs?: JsonObject;
  inputs_ref?: string;
  derived_from?: { run_id: string; pinned: string[] };
}

export interface AgentRunStarted extends RunLineage {
  kind: 'agent';
  event_schema: 1;
  /** version 只有发布时评测跑的候选不写，它还不是版本 */
  agent: { name: string; version?: number; hash: string };
  locked: LockedAsset[];
}

export interface NodeError {
  code: string;
  message: string;
  retryable: boolean;
}

/** 带 _ref 的字段是内容文件的编号，和内联的写法二选一 */
export interface RunEventData {
  'run.started': WorkflowRunStarted | AgentRunStarted;
  'node.scheduled': {
    node: string;
    attempt: number;
    node_type: string;
    kind?: string;
    idempotency_key: string;
    item_count?: number;
  };
  'node.started': {
    node: string;
    attempt: number;
    generation: number;
    executor: string;
    task_id: string;
  };
  'node.completed': {
    node: string;
    attempt: number;
    port: string;
    output?: JsonObject;
    output_ref?: string;
    pinned?: true;
  };
  'node.failed': {
    node: string;
    attempt: number;
    error: NodeError;
    will_retry: boolean;
    retry_at?: string;
    port?: 'error';
  };
  'node.skipped': { node: string; reason: 'no_inbound_taken' };
  'node.cancelled': { node: string; attempt: number; reason: CancelReason };
  'node.lease_expired': { node: string; attempt: number; generation: number };
  'node.child_started': { node: string; child_run_id: string; kind: 'agent' | 'workflow' };
  'iteration.started': { node: string; index: number };
  'iteration.completed': {
    node: string;
    index: number;
    status: 'ok' | 'failed' | 'dropped' | 'cancelled';
  };
  'human.requested': {
    node: string;
    decisions: { id: string; label: string }[];
    form?: ObjectDescriptor;
    input?: JsonObject;
    input_ref?: string;
    expires_at?: string;
  };
  'human.resolved': { node: string; decision: string; by: string; payload?: JsonObject };
  'timer.set': {
    timer_id: string;
    node: string;
    purpose: 'retry' | 'timeout' | 'human_timeout' | 'wait';
    fire_at: string;
  };
  'timer.fired': { timer_id: string };
  'timer.cancelled': { timer_id: string };
  'run.cancel_requested': { by: string; reason?: string };
  'run.completed':
    { outputs?: JsonObject; outputs_ref?: string } | { output: string; truncated?: true };
  'run.failed': {
    error: { code: string; message: string; node?: string; details?: JsonObject };
  };
  'run.cancelled': Record<string, never>;
  'message.delta': { message_id: string; delta: string };
  'message.completed': { message_id: string; content: string };
  'tool.requested': {
    call_id: string;
    name: string;
    arguments: JsonObject | null;
    raw_arguments?: string;
  };
  'tool.approval_required': { call_id: string; name: string; arguments: JsonObject };
  'tool.approval_resolved': {
    call_id: string;
    decision: 'approve' | 'reject';
    arguments: JsonObject;
  };
  'tool.completed': { call_id: string; result: Json };
  'tool.failed': { call_id: string; error: { code: string; message: string } };
  'context.assembled': {
    step: number;
    budget_chars: number;
    segments: {
      /** 不是枚举，不认识的照常列出来 */
      kind: string;
      source: string;
      scope?: RuleScope;
      version?: number;
      hash?: string;
      chars: number;
      pinned?: true;
      /** 下面三个至多带一个，带了就是没进这次请求 */
      trimmed?: true;
      overridden_by?: 'workspace' | 'agent';
      /** 现有 tool_unavailable、not_mentioned */
      inactive?: string;
    }[];
  };
  'guard.decided': {
    call_id: string;
    tool: string;
    effect: GuardEffect;
    rule?: { name: string; version: number; scope: RuleScope };
  };
  'skill.loaded': {
    name: string;
    version: number;
    layer: 2 | 3;
    chars: number;
    by: 'model' | 'user';
  };
}

// endregion 运行事件

// region 执行器协议

export interface ClaimRequest {
  executor_id: string;
  /** 完整的任务类型，或以 /* 结尾的前缀 */
  kinds: string[];
  max_tasks: number;
  wait_ms: number;
}

export interface ClaimResponse {
  tasks: Task[];
}

export interface Task {
  task_id: string;
  run_id: string;
  node: string;
  node_type: string;
  type_version: number;
  kind: string;
  attempt: number;
  generation: number;
  idempotency_key: string;
  lease_ms: number;
  lease_expires_at: string;
  deadline_at: string;
  params: JsonObject;
  input: JsonObject;
  context: { workspace_id: string; depth: number; locked: LockedAsset[]; traceparent?: string };
}

export interface HeartbeatRequest {
  executor_id: string;
  generation: number;
  progress?: { message: string };
}

export type HeartbeatResponse =
  | { lease_expires_at: string; cancel: false }
  | { lease_expires_at: string; cancel: true; cancel_reason: CancelReason };

export interface CompleteRequest {
  executor_id: string;
  generation: number;
  port: string;
  output: JsonObject;
  child_run_id?: string;
}

export interface FailRequest {
  executor_id: string;
  generation: number;
  error: NodeError & { details?: JsonObject };
}

export interface AcceptedResponse {
  accepted: true;
}

export type ProtocolErrorCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'not_found'
  | 'stale_generation'
  | 'task_cancelled'
  | 'result_conflict'
  | 'task_finished'
  | 'output_too_large';

// endregion 执行器协议

// region 插件

export interface PluginInvocation {
  tool: string;
  input: JsonObject;
  context: { call_id: string; idempotency_key: string };
}

export type PluginResult =
  { ok: true; output: JsonObject } | { ok: false; error: { code: string; message: string } };

export type PluginHostRequest =
  | {
      op: 'fetch';
      url: string;
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      secret?: { name: string; header: string };
    }
  | { op: 'kv_get'; key: string }
  | { op: 'kv_put'; key: string; value: string };

/** 状态码是 0 时 mll_host.read 读到的响应，和请求的 op 一一对应 */
export interface PluginFetchResponse {
  status: number;
  body: string;
}
export type PluginKvGetResponse = { found: true; value: string } | { found: false };
export type PluginKvPutResponse = Record<string, never>;

/** mll_host.call 的返回值：0 成功、13 没有权限、22 请求不合规、28 超出配额、110 超时 */
export type PluginHostStatus = 0 | 13 | 22 | 28 | 110;

export type PluginErrorCode =
  | 'plugin_timeout'
  | 'plugin_out_of_fuel'
  | 'plugin_output_too_large'
  | 'plugin_memory_exceeded'
  | 'plugin_crashed'
  | 'plugin_bad_output';

export interface PluginManifest {
  manifestVersion: 1;
  name: string;
  version: string;
  title: string;
  description?: string;
  engine: { abi: 1 };
  contributes?: {
    tools?: PluginTool[];
    nodeTypes?: { name: string; title: string; tool: string }[];
    skills?: string[];
    rules?: string[];
    mcpServers?: PluginMcpServer[];
  };
  permissions: { network: string[]; secrets: string[]; storage: 'none' | 'kv' };
  dependencies?: Record<string, string>;
}

export interface PluginTool {
  name: string;
  title: string;
  description: string;
  /** 包内路径 */
  wasm: string;
  input: TypeDescriptor;
  output?: TypeDescriptor;
  effects: 'read' | 'write';
  limits?: { fuel?: number; timeoutMs?: number; memoryMb?: number };
}

export type PluginMcpServer =
  | { name: string; transport: 'stdio'; command: string[] }
  | { name: string; transport: 'http'; url: string };

// endregion 插件

// region 规则和智能体定义

export type RuleScope = 'global' | 'workspace' | 'agent';
export type GuardEffect = 'allow' | 'confirm' | 'deny';
export type Rule = InstructionRule | GuardRule;

interface RuleBase {
  ruleVersion: 1;
  name: string;
  title: string;
  scope: RuleScope;
  /** 只有 global 的规则可以上锁 */
  locked?: boolean;
}

export interface InstructionRule extends RuleBase {
  kind: 'instruction';
  activation: { mode: 'always' } | { mode: 'tool'; tools: string[] } | { mode: 'manual' };
  text: string;
  priority?: number;
}

export interface GuardRule extends RuleBase {
  kind: 'guard';
  /** when 里引用的来源只有 args */
  match: { tools: string[]; when?: Condition };
  effect: GuardEffect;
  reason?: string;
}

export interface AgentDefinition {
  agentVersion: 1;
  name: string;
  title: string;
  instructions: string;
  model?: string;
  tools: string[];
  rules?: AssetReference[];
  skills?: AssetReference[];
  limits?: { maxSteps?: number; contextChars?: number };
}

/** version 不写时，运行开始时定为当时最新的发布版 */
export interface AssetReference {
  name: string;
  version?: number;
}

// endregion 规则和智能体定义
