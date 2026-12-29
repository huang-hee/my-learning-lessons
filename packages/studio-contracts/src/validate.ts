import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import agentSchema from '../schemas/agent.schema.json' with { type: 'json' };
import commonSchema from '../schemas/common.schema.json' with { type: 'json' };
import compileSchema from '../schemas/compile.schema.json' with { type: 'json' };
import diagnosticSchema from '../schemas/diagnostic.schema.json' with { type: 'json' };
import executorSchema from '../schemas/executor.schema.json' with { type: 'json' };
import planSchema from '../schemas/plan.schema.json' with { type: 'json' };
import pluginAbiSchema from '../schemas/plugin-abi.schema.json' with { type: 'json' };
import pluginManifestSchema from '../schemas/plugin-manifest.schema.json' with { type: 'json' };
import ruleSchema from '../schemas/rule.schema.json' with { type: 'json' };
import runEventSchema from '../schemas/run-event.schema.json' with { type: 'json' };
import workflowSchema from '../schemas/workflow.schema.json' with { type: 'json' };
import type {
  Binding,
  Bindings,
  Condition,
  Plan,
  PlanNode,
  Rule,
  RunEvent,
  WorkflowDefinition,
  WorkflowNode,
} from './index.ts';

export interface ValidationIssue {
  /** 不合规的位置，JSON Pointer；少了字段时指向缺字段的那个对象 */
  pointer: string;
  /** 中文 */
  message: string;
}

export type ExecutorMessageName =
  | 'ClaimRequest'
  | 'ClaimResponse'
  | 'HeartbeatRequest'
  | 'HeartbeatResponse'
  | 'CompleteRequest'
  | 'FailRequest'
  | 'AcceptedResponse'
  | 'ErrorResponse'
  | 'Task';

/** 一份定义连同容器内部最多有多少个节点 */
export const MAX_TOTAL_NODES = 2000;
/** 事件的 data 序列化成 UTF-8 之后的上限 */
export const MAX_EVENT_DATA_BYTES = 32 * 1024;

/** 和 schemas/workflow.schema.json 里的默认值相同 */
const DEFAULT_RETRY = { backoffMs: 500, maxBackoffMs: 60_000 };

const ajv = new Ajv2020({
  allErrors: true,
  // Schema 里用 $ref 带兄弟关键字收窄，ajv 的类型推断跟不进去，会误报缺 type
  strictTypes: false,
  schemas: [
    commonSchema,
    workflowSchema,
    planSchema,
    diagnosticSchema,
    compileSchema,
    runEventSchema,
    executorSchema,
    pluginAbiSchema,
    pluginManifestSchema,
    ruleSchema,
    agentSchema,
  ],
});
// 两个包都是 CommonJS：在 Node 里默认导入拿到的是 module.exports，它自己就是这个函数
(addFormats as unknown as (instance: Ajv2020) => void)(ajv);

// region ajv 的错误转成问题列表

/** 只说明「里面哪一支没过」的关键字：里面已经报出具体位置时不再单独报 */
const WRAPPERS = new Set(['if', 'anyOf', 'oneOf', 'not', 'propertyNames', 'contains']);

const escapePointer = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1');

function pointerOf(error: ErrorObject): string {
  const params = error.params as Record<string, string>;
  const extra = params.additionalProperty ?? params.unevaluatedProperty ?? error.propertyName;
  return extra === undefined ? error.instancePath : `${error.instancePath}/${escapePointer(extra)}`;
}

function describe(error: ErrorObject): string {
  const params = error.params as Record<string, unknown>;
  if (error.propertyName !== undefined) return `名字 ${error.propertyName} 不合规`;
  switch (error.keyword) {
    case 'required':
    case 'dependentRequired':
      return `缺少 ${String(params.missingProperty)}`;
    case 'additionalProperties':
    case 'unevaluatedProperties':
      return '不认识的字段';
    case 'false schema':
      return '这里不能写这个字段';
    case 'type':
      return `类型应该是 ${String(params.type)}`;
    case 'enum':
      return `只能是 ${(params.allowedValues as unknown[]).map(String).join('、')} 之一`;
    case 'const':
      return `只能是 ${JSON.stringify(params.allowedValue)}`;
    case 'pattern':
      return `格式不符合 ${String(params.pattern)}`;
    case 'format':
      return `不是合法的 ${String(params.format)}`;
    case 'minimum':
    case 'maximum':
      return `应该 ${String(params.comparison)} ${String(params.limit)}`;
    case 'minLength':
      return `至少 ${String(params.limit)} 个字符`;
    case 'maxLength':
      return `最多 ${String(params.limit)} 个字符`;
    case 'minItems':
      return `至少 ${String(params.limit)} 项`;
    case 'maxItems':
      return `最多 ${String(params.limit)} 项`;
    case 'minProperties':
      return `至少 ${String(params.limit)} 个字段`;
    case 'uniqueItems':
      return '有重复的项';
    case 'oneOf':
      return '要恰好符合几种写法里的一种';
    case 'anyOf':
      return '不符合允许的任何一种写法';
    default:
      return error.message ?? '不合规';
  }
}

/**
 * 同一个位置只留第一条（少了几个字段时各留一条）。
 * 写在 oneOf、anyOf 里面的几支各报各的没有意义，并成一条。
 */
export function toIssues(errors: readonly ErrorObject[] | null | undefined): ValidationIssue[] {
  const all = errors ?? [];
  const choices = all.filter(({ keyword }) => keyword === 'oneOf' || keyword === 'anyOf');
  const specific = all.filter(
    (error) => !choices.some((choice) => error.schemaPath.startsWith(`${choice.schemaPath}/`)),
  );
  const issues = new Map<string, ValidationIssue>();
  for (const error of specific) {
    const pointer = pointerOf(error);
    const covered =
      WRAPPERS.has(error.keyword) &&
      specific.some((other) => {
        const at = pointerOf(other);
        return at.startsWith(`${pointer}/`) || (at === pointer && !WRAPPERS.has(other.keyword));
      });
    if (covered) continue;
    const message = describe(error);
    const missing = error.keyword === 'required' || error.keyword === 'dependentRequired';
    const key = missing ? `${pointer} ${message}` : pointer;
    if (!issues.has(key)) issues.set(key, { pointer, message });
  }
  return [...issues.values()];
}

// endregion ajv 的错误转成问题列表

/** 按 Schema 的地址取校验函数，第一次用到时才编译 */
function bySchema(id: string): (value: unknown) => ValidationIssue[] {
  const uri = new URL(id, commonSchema.$id).href;
  let validate: ValidateFunction | undefined;
  return (value) => {
    validate ??= ajv.getSchema(uri);
    if (validate === undefined) throw new Error(`没有这份 Schema：${uri}`);
    return validate(value) ? [] : toIssues(validate.errors);
  };
}

/** 过了 Schema 再查它写不下的；没过的话里面的内容未必读得动，不往下查 */
function bySchemaAnd<T>(
  id: string,
  checkRest: (value: T) => ValidationIssue[],
): (value: unknown) => ValidationIssue[] {
  const checkShape = bySchema(id);
  return (value) => {
    const issues = checkShape(value);
    return issues.length > 0 ? issues : checkRest(value as T);
  };
}

/**
 * 自由值里超出双精度范围的数，JSON.parse 读成无穷大，写出去又会变成 null。
 * 自由值套多深没有上限，所以不用递归。
 */
export function checkFinite(root: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const pending: [value: unknown, pointer: string][] = [[root, '']];
  for (const [value, pointer] of pending) {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      issues.push({ pointer, message: '数字超出了双精度浮点数的范围' });
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        pending.push([item, `${pointer}/${escapePointer(key)}`]);
      }
    }
  }
  return issues;
}

// region 模板里的占位

const REF_PATH = new RegExp(commonSchema.$defs.RefPath.pattern);
const ARGS_PATH = new RegExp(commonSchema.$defs.ArgsPath.pattern);

/** 从 {{ 到它后面最近的 }} 是一处占位，去掉两端的空格后要是一条引用路径；一条绑定只报第一处 */
function checkTemplate(binding: Binding, pointer: string, refs = REF_PATH): ValidationIssue[] {
  if (!('template' in binding)) return [];
  const { template } = binding;
  let open = template.indexOf('{{');
  while (open !== -1) {
    const close = template.indexOf('}}', open + 2);
    if (close === -1) return [{ pointer, message: '模板里的 {{ 后面没有 }}' }];
    const path = template.slice(open + 2, close).replace(/^ +| +$/g, '');
    if (!refs.test(path)) {
      return [{ pointer, message: `模板里的 {{${template.slice(open + 2, close)}}} 不是引用路径` }];
    }
    open = template.indexOf('{{', close + 2);
  }
  return [];
}

function checkTemplates(bindings: Bindings | undefined, pointer: string): ValidationIssue[] {
  return Object.entries(bindings ?? {}).flatMap(([name, binding]) =>
    checkTemplate(binding, `${pointer}/${escapePointer(name)}`),
  );
}

function checkConditionTemplates(
  condition: Condition,
  pointer: string,
  refs = REF_PATH,
): ValidationIssue[] {
  if ('not' in condition) return checkConditionTemplates(condition.not, `${pointer}/not`, refs);
  for (const key of ['all', 'any'] as const) {
    if (key in condition) {
      const items = (condition as Record<typeof key, Condition[]>)[key];
      return items.flatMap((item, index) =>
        checkConditionTemplates(item, `${pointer}/${key}/${index}`, refs),
      );
    }
  }
  const { left, right } = condition as { left: Binding; right?: Binding };
  return [
    ...checkTemplate(left, `${pointer}/left`, refs),
    ...(right === undefined ? [] : checkTemplate(right, `${pointer}/right`, refs)),
  ];
}

// endregion 模板里的占位

// 下面的函数都返回问题列表，空数组就是合规。对资产正文要先过 strictParse()

export const validateDiagnostic = bySchema('diagnostic.schema.json');
export const validateNodeTypeEntry = bySchema('compile.schema.json#/$defs/NodeTypeEntry');
export const validateToolEntry = bySchema('compile.schema.json#/$defs/ToolEntry');
export const validateTypeDescriptor = bySchema('common.schema.json#/$defs/TypeDescriptor');
export const validateBinding = bySchemaAnd('common.schema.json#/$defs/Binding', (value: Binding) =>
  checkTemplate(value, ''),
);
export const validateBindings = bySchemaAnd(
  'common.schema.json#/$defs/Bindings',
  (value: Bindings) => checkTemplates(value, ''),
);
/** 分支和循环用的条件，引用的来源和绑定相同 */
export const validateCondition = bySchemaAnd(
  'common.schema.json#/$defs/Condition',
  (value: Condition) => checkConditionTemplates(value, ''),
);
/** 守卫规则用的条件，引用的来源只有 args */
export const validateGuardCondition = bySchemaAnd(
  'common.schema.json#/$defs/GuardCondition',
  (value: Condition) => checkConditionTemplates(value, '', ARGS_PATH),
);
export const validatePluginManifest = bySchema('plugin-manifest.schema.json');
export const validatePluginInvocation = bySchemaAnd(
  'plugin-abi.schema.json#/$defs/Invocation',
  checkFinite,
);
export const validatePluginResult = bySchemaAnd(
  'plugin-abi.schema.json#/$defs/Result',
  checkFinite,
);
export const validatePluginHostRequest = bySchema('plugin-abi.schema.json#/$defs/HostRequest');
export const validateRule = bySchemaAnd('rule.schema.json', (rule: Rule) =>
  rule.kind === 'guard' && rule.match.when !== undefined
    ? checkConditionTemplates(rule.match.when, '/match/when', ARGS_PATH)
    : [],
);
export const validateAgent = bySchema('agent.schema.json');

const executorMessages = new Map<ExecutorMessageName, (value: unknown) => ValidationIssue[]>();

export function validateExecutorMessage(
  name: ExecutorMessageName,
  value: unknown,
): ValidationIssue[] {
  let validate = executorMessages.get(name);
  if (validate === undefined) {
    validate = bySchemaAnd(`executor.schema.json#/$defs/${name}`, checkFinite);
    executorMessages.set(name, validate);
  }
  return validate(value);
}

const checkWorkflowShape = bySchema('workflow.schema.json');
const checkPlanShape = bySchema('plan.schema.json');
const checkCompileRequestShape = bySchema('compile.schema.json#/$defs/CompileRequest');
const checkCompileResponseShape = bySchema('compile.schema.json#/$defs/CompileResponse');
const checkEvent = bySchemaAnd('run-event.schema.json', checkFinite);

/**
 * 工作流定义的 Schema，加上它写不下的三条：连同容器内部的节点总数、maxBackoffMs 不小于 backoffMs、
 * inputs 和 outputs 里模板的占位。不查重名的节点、边连到哪里这些结构问题；params 里哪些位置是绑定和条件，
 * 要看节点类型目录，由有目录的一方用 validateBindings()、validateCondition() 查。
 */
export function validateWorkflow(value: unknown): ValidationIssue[] {
  const issues = checkWorkflowShape(value);
  return issues.length > 0 ? issues : checkDefinition(value as WorkflowDefinition, '');
}

/** 执行计划的 Schema，加上和定义相同的三条 */
export function validatePlan(value: unknown): ValidationIssue[] {
  const issues = checkPlanShape(value);
  return issues.length > 0 ? issues : checkDefinition(value as Plan, '');
}

export function validateCompileRequest(value: unknown): ValidationIssue[] {
  const issues = checkCompileRequestShape(value);
  if (issues.length > 0) return issues;
  return checkDefinition((value as { definition: WorkflowDefinition }).definition, '/definition');
}

/** 编译成功的响应里带着计划，和 validatePlan() 查的一样 */
export function validateCompileResponse(value: unknown): ValidationIssue[] {
  const issues = checkCompileResponseShape(value);
  if (issues.length > 0) return issues;
  const response = value as { ok: true; plan: Plan } | { ok: false };
  return response.ok ? checkDefinition(response.plan, '/plan') : [];
}

function checkDefinition(
  { nodes, outputs }: Pick<WorkflowDefinition | Plan, 'nodes' | 'outputs'>,
  pointer: string,
): ValidationIssue[] {
  return [
    ...checkNodes(nodes, `${pointer}/nodes`),
    ...checkTemplates(outputs, `${pointer}/outputs`),
  ];
}

function checkNodes(top: (WorkflowNode | PlanNode)[], topPointer: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  let total = 0;
  const visit = (nodes: (WorkflowNode | PlanNode)[], pointer: string) => {
    total += nodes.length;
    nodes.forEach((node, index) => {
      const at = `${pointer}/${index}`;
      const retry = node.policy?.retry;
      if (retry !== undefined) {
        const { backoffMs, maxBackoffMs } = { ...DEFAULT_RETRY, ...retry };
        if (maxBackoffMs < backoffMs) {
          const field = retry.maxBackoffMs === undefined ? '' : '/maxBackoffMs';
          issues.push({
            pointer: `${at}/policy/retry${field}`,
            message: `maxBackoffMs（${maxBackoffMs}）不能小于 backoffMs（${backoffMs}）`,
          });
        }
      }
      issues.push(...checkTemplates(node.inputs, `${at}/inputs`));
      if (node.body !== undefined) {
        visit(node.body.nodes, `${at}/body/nodes`);
        issues.push(...checkTemplates(node.body.output, `${at}/body/output`));
      }
    });
  };
  visit(top, topPointer);
  if (total > MAX_TOTAL_NODES) {
    issues.push({
      pointer: topPointer,
      message: `连同容器内部一共 ${total} 个节点，最多 ${MAX_TOTAL_NODES} 个`,
    });
  }
  return issues;
}

/**
 * 写出方的标准：信封和 data 都不能有多余的字段，自由值里没有超出双精度范围的数，data 不超过 32 KiB，
 * 能写成 JSON（套几千层就写不成）。
 * 读入方不能拿它去拒绝：不认识的字段和事件类型要忽略。
 */
export function validateRunEvent(value: unknown): ValidationIssue[] {
  const issues = checkEvent(value);
  if (issues.length > 0) return issues;
  let text: string;
  try {
    text = JSON.stringify((value as RunEvent).data);
  } catch (error) {
    // 套了几千层的 data 序列化时会用完调用栈，它同样写不出去
    if (!(error instanceof RangeError)) throw error;
    return [{ pointer: '/data', message: 'data 嵌套太深，写不成 JSON' }];
  }
  const bytes = new TextEncoder().encode(text).length;
  if (bytes <= MAX_EVENT_DATA_BYTES) return [];
  return [
    { pointer: '/data', message: `data 有 ${bytes} 字节，最多 ${MAX_EVENT_DATA_BYTES} 字节` },
  ];
}
