// Package contract 是智能体工作台契约的 Go 类型：工作流定义、执行计划、运行事件、执行器协议、
// 插件清单、规则、智能体定义。
//
// 读用 DecodeAsset（资产正文，不认识的字段报错）或 DecodeMessage（事件和协议消息，不认识的字段忽略），
// 写用 Encode。不直接用 encoding/json：它不分大小写地对字段名，把 null 当成没写，
// 缺了必填的字段不报错，写出时又会丢掉空的对象和数组。
//
// 字段的约束写在标签里，由 Validate 统一检查：
//
//	json:"名字,omitempty"  带 omitempty 的是可选字段。可选的整数、字符串在零值也合规时用指针
//	check:"规则名"          字符串的格式，见 patterns；用在字符串数组上是查每一项
//	keys:"规则名"           map 的键的格式
//	enum:"a,b"             只能取这几个值
//	size:"下限,上限"        整数的范围，字符串的码点数，数组的项数；空着表示不限
//	unique:"true"          数组里不能有重复的项
//	raw:"…"               原样留着的 JSON：object 任意对象，nullable 对象或 null，any 任意值，
//	                       literal 资产正文里的任意值（数字只能是整数）
package contract

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// MaxInteger 是契约里整数的绝对值上限，2^53−1。
const MaxInteger = 1<<53 - 1

// ---- 类型描述、绑定、条件 ----

// TypeDescriptor 是契约自己的类型描述，不是 JSON Schema。
type TypeDescriptor struct {
	Type        string                    `json:"type" enum:"string,integer,boolean,object,array,any"`
	Properties  map[string]TypeDescriptor `json:"properties,omitempty"`
	Required    []string                  `json:"required,omitempty"`
	Items       *TypeDescriptor           `json:"items,omitempty"`
	Enum        []json.RawMessage         `json:"enum,omitempty" size:"1," raw:"literal"`
	Default     json.RawMessage           `json:"default,omitempty" raw:"literal"`
	Minimum     *int                      `json:"minimum,omitempty"`
	Maximum     *int                      `json:"maximum,omitempty"`
	MinLength   *int                      `json:"minLength,omitempty" size:"0,"`
	MaxLength   *int                      `json:"maxLength,omitempty" size:"0,"`
	Title       *string                   `json:"title,omitempty"`
	Description *string                   `json:"description,omitempty"`
}

func (t TypeDescriptor) validateSelf() error {
	for i, name := range t.Required {
		if slices.Contains(t.Required[:i], name) {
			return fmt.Errorf("required 里 %q 重复", name)
		}
	}
	return nil
}

// Binding 是字面值、引用、模板三种之一：Value、Ref、Template 恰好有一个。
type Binding struct {
	Value json.RawMessage `json:"value,omitempty" raw:"literal"`
	Ref   string          `json:"ref,omitempty"`
	// Default 只跟着 Ref，没写是 nil，写了 null 是 "null"
	Default  json.RawMessage `json:"default,omitempty" raw:"literal"`
	Template *string         `json:"template,omitempty"`
}

func (b Binding) validateSelf() error { return b.validateRef(patterns["ref"]) }

func (b Binding) validateRef(refs *regexp.Regexp) error {
	kinds := 0
	for _, present := range []bool{b.Value != nil, b.Ref != "", b.Template != nil} {
		if present {
			kinds++
		}
	}
	switch {
	case kinds != 1:
		return errors.New("value、ref、template 要恰好写一个")
	case b.Default != nil && b.Ref == "":
		return errors.New("default 只能和 ref 一起写")
	case b.Ref != "" && !refs.MatchString(b.Ref):
		return fmt.Errorf("引用路径 %q 不合规", b.Ref)
	case b.Template != nil:
		return validateTemplate(*b.Template, refs)
	}
	return nil
}

// validateTemplate 从 {{ 到它后面最近的 }} 是一处占位，去掉两端的空格后要是一条引用路径。
func validateTemplate(template string, refs *regexp.Regexp) error {
	for {
		_, rest, found := strings.Cut(template, "{{")
		if !found {
			return nil
		}
		path, after, closed := strings.Cut(rest, "}}")
		if !closed {
			return errors.New("模板里的 {{ 后面没有 }}")
		}
		if !refs.MatchString(strings.Trim(path, " ")) {
			return fmt.Errorf("模板里的 {{%s}} 不是引用路径", path)
		}
		template = after
	}
}

// Condition 是比较（Left、Op、Right）、All、Any、Not 四种之一。
type Condition struct {
	Left  *Binding    `json:"left,omitempty"`
	Op    string      `json:"op,omitempty" enum:"eq,ne,gt,ge,lt,le,contains,startsWith,in,exists,empty"`
	Right *Binding    `json:"right,omitempty"`
	All   []Condition `json:"all,omitempty" size:"1,16"`
	Any   []Condition `json:"any,omitempty" size:"1,16"`
	Not   *Condition  `json:"not,omitempty"`
}

// maxConditionDepth：最外面是第 1 层，all、any、not 里的条件各深一层。
const maxConditionDepth = 8

// validateWhole 自己查到底：里面的绑定能引用什么，要看条件用在哪里。
// 分支和循环的条件引用的来源和绑定相同，守卫规则的只有 args，两种不能混着写。
func (c Condition) validateWhole() error {
	flow, guard := c.validateDepth(1, patterns["ref"]), c.validateDepth(1, patterns["args"])
	if flow == nil || guard == nil {
		return nil
	}
	return flow
}

func (c Condition) validateDepth(depth int, refs *regexp.Regexp) error {
	if depth > maxConditionDepth {
		return fmt.Errorf("条件最多套 %d 层", maxConditionDepth)
	}
	kinds := 0
	for _, present := range []bool{c.Op != "" || c.Left != nil || c.Right != nil, c.All != nil, c.Any != nil, c.Not != nil} {
		if present {
			kinds++
		}
	}
	if kinds != 1 {
		return errors.New("条件要恰好是比较、all、any、not 里的一种")
	}
	var inner []Condition
	switch {
	case c.All != nil:
		inner = c.All
	case c.Any != nil:
		inner = c.Any
	case c.Not != nil:
		inner = []Condition{*c.Not}
	default:
		return c.validateComparison(refs)
	}
	for _, item := range inner {
		if err := item.validateDepth(depth+1, refs); err != nil {
			return err
		}
	}
	return nil
}

func (c Condition) validateComparison(refs *regexp.Regexp) error {
	if c.Op == "" || c.Left == nil {
		return errors.New("比较要写 left 和 op")
	}
	if err := c.Left.validateRef(refs); err != nil {
		return err
	}
	if c.Op == "exists" || c.Op == "empty" {
		if c.Left.Ref == "" || c.Left.Default != nil || c.Right != nil {
			return fmt.Errorf("%s 的左边要是不带 default 的引用，不写 right", c.Op)
		}
		return nil
	}
	if c.Right == nil {
		return fmt.Errorf("%s 要写 right", c.Op)
	}
	return c.Right.validateRef(refs)
}

// ---- 工作流定义 ----

type Workflow struct {
	SchemaVersion int                `json:"schemaVersion" size:"1,1"`
	Name          string             `json:"name" check:"asset_name"`
	Title         string             `json:"title" size:"1,80"`
	Description   *string            `json:"description,omitempty" size:",2000"`
	Inputs        TypeDescriptor     `json:"inputs"`
	Outputs       map[string]Binding `json:"outputs,omitempty" keys:"field_name"`
	Nodes         []WorkflowNode     `json:"nodes" size:"1,500"`
	Edges         []WorkflowEdge     `json:"edges"`
	Layout        *Layout            `json:"layout,omitempty"`
}

const maxTotalNodes = 2000

func (w Workflow) validateSelf() error {
	if total := countWorkflowNodes(w.Nodes); total > maxTotalNodes {
		return fmt.Errorf("连同容器内部一共 %d 个节点，最多 %d 个", total, maxTotalNodes)
	}
	return requireObject("inputs", w.Inputs)
}

func countWorkflowNodes(nodes []WorkflowNode) int {
	total := len(nodes)
	for _, node := range nodes {
		if node.Body != nil {
			total += countWorkflowNodes(node.Body.Nodes)
		}
	}
	return total
}

type WorkflowNode struct {
	ID          string                     `json:"id" check:"node_id"`
	Type        string                     `json:"type" check:"node_type"`
	TypeVersion int                        `json:"typeVersion" size:"1,"`
	Title       *string                    `json:"title,omitempty" size:",80"`
	Params      map[string]json.RawMessage `json:"params,omitempty" raw:"literal"`
	Inputs      map[string]Binding         `json:"inputs,omitempty"`
	Policy      *NodePolicy                `json:"policy,omitempty"`
	Body        *WorkflowBody              `json:"body,omitempty"`
}

// NodePolicy 是定义里写的策略，没写的字段用默认值；计划里填好默认值的是 PlanPolicy。
type NodePolicy struct {
	TimeoutMs int          `json:"timeoutMs,omitempty" size:"100,86400000"`
	Retry     *RetryChoice `json:"retry,omitempty"`
	OnError   string       `json:"onError,omitempty" enum:"fail,route"`
}

// RetryChoice 是定义里写的重试策略，四个字段都可以不写。
type RetryChoice struct {
	Max          *int `json:"max,omitempty" size:"0,10"`
	BackoffMs    *int `json:"backoffMs,omitempty" size:"0,600000"`
	Factor       *int `json:"factor,omitempty" size:"1,4"`
	MaxBackoffMs *int `json:"maxBackoffMs,omitempty" size:"0,"`
}

func (r RetryChoice) validateSelf() error {
	full := Retry{BackoffMs: 500, MaxBackoffMs: 60000}
	if r.BackoffMs != nil {
		full.BackoffMs = *r.BackoffMs
	}
	if r.MaxBackoffMs != nil {
		full.MaxBackoffMs = *r.MaxBackoffMs
	}
	return full.validateSelf()
}

type WorkflowBody struct {
	Nodes  []WorkflowNode     `json:"nodes" size:"1,500"`
	Edges  []WorkflowEdge     `json:"edges"`
	Output map[string]Binding `json:"output" keys:"field_name"`
}

type WorkflowEdge struct {
	From string `json:"from" check:"node_id"`
	// Port 不写时是 ok
	Port string `json:"port,omitempty" check:"node_id"`
	To   string `json:"to" check:"node_id"`
}

type Layout struct {
	Nodes    map[string]Position `json:"nodes" keys:"node_path"`
	Viewport *Viewport           `json:"viewport,omitempty"`
}

type Position struct {
	X int `json:"x"`
	Y int `json:"y"`
}

type Viewport struct {
	X int `json:"x"`
	Y int `json:"y"`
	// Zoom 是百分数
	Zoom int `json:"zoom"`
}

// ---- 执行计划 ----

type Plan struct {
	PlanVersion int                `json:"planVersion" size:"1,1"`
	Definition  PlanDefinition     `json:"definition"`
	Inputs      TypeDescriptor     `json:"inputs"`
	Nodes       []PlanNode         `json:"nodes" size:"1,500"`
	Entry       []string           `json:"entry" check:"node_id" size:"1," unique:"true"`
	Outputs     map[string]Binding `json:"outputs,omitempty" keys:"field_name"`
	// Hash 由工作台 API 填，别处当作不透明的键，不重算
	Hash string `json:"hash,omitempty" check:"hash"`
}

func (p Plan) validateSelf() error {
	if total := countPlanNodes(p.Nodes); total > maxTotalNodes {
		return fmt.Errorf("连同容器内部一共 %d 个节点，最多 %d 个", total, maxTotalNodes)
	}
	return requireObject("inputs", p.Inputs)
}

func countPlanNodes(nodes []PlanNode) int {
	total := len(nodes)
	for _, node := range nodes {
		if node.Body != nil {
			total += countPlanNodes(node.Body.Nodes)
		}
	}
	return total
}

type PlanDefinition struct {
	Name string `json:"name" check:"asset_name"`
	Hash string `json:"hash" check:"hash"`
}

type PlanNode struct {
	ID          string                     `json:"id" check:"node_id"`
	Type        string                     `json:"type" check:"node_type"`
	TypeVersion int                        `json:"typeVersion" size:"1,"`
	Title       *string                    `json:"title,omitempty" size:",80"`
	Params      map[string]json.RawMessage `json:"params" raw:"literal"`
	Inputs      map[string]Binding         `json:"inputs"`
	Policy      PlanPolicy                 `json:"policy"`
	// Kind 是任务的路由字段，要交给执行器的节点才有
	Kind string   `json:"kind,omitempty" check:"task_kind"`
	In   []InEdge `json:"in" unique:"true"`
	// Out 是出口 → 后继节点 id，没有连线的出口是空数组
	Out  map[string][]string `json:"out" keys:"node_id" check:"node_id" unique:"true"`
	Refs []string            `json:"refs" check:"node_id" unique:"true"`
	Body *PlanBody           `json:"body,omitempty"`
}

func (n PlanNode) validateSelf() error {
	if len(n.Out) == 0 {
		return errors.New("out 里至少要有一个出口")
	}
	return nil
}

type PlanPolicy struct {
	// TimeoutMs 是 0 表示超时不适用
	TimeoutMs int `json:"timeoutMs,omitempty" size:"100,86400000"`
	// Retry 是 nil 表示重试不适用
	Retry   *Retry `json:"retry,omitempty"`
	OnError string `json:"onError" enum:"fail,route"`
}

type Retry struct {
	// Max 是首次执行之外最多再试几次
	Max          int `json:"max" size:"0,10"`
	BackoffMs    int `json:"backoffMs" size:"0,600000"`
	Factor       int `json:"factor" size:"1,4"`
	MaxBackoffMs int `json:"maxBackoffMs" size:"0,"`
}

func (r Retry) validateSelf() error {
	if r.MaxBackoffMs < r.BackoffMs {
		return fmt.Errorf("maxBackoffMs（%d）不能小于 backoffMs（%d）", r.MaxBackoffMs, r.BackoffMs)
	}
	return nil
}

type InEdge struct {
	From string `json:"from" check:"node_id"`
	Port string `json:"port" check:"node_id"`
}

type PlanBody struct {
	Nodes  []PlanNode         `json:"nodes" size:"1,500"`
	Entry  []string           `json:"entry" check:"node_id" size:"1," unique:"true"`
	Output map[string]Binding `json:"output" keys:"field_name"`
}

func requireObject(name string, descriptor TypeDescriptor) error {
	if descriptor.Type != "object" {
		return fmt.Errorf("%s 的顶层要是 object", name)
	}
	return nil
}

// ---- 运行事件 ----

// Event 是事件的信封。Data 留着原文，用 EventData 取成对应的类型。
type Event struct {
	Seq   int             `json:"seq" size:"1,"`
	RunID string          `json:"run_id" check:"run_id"`
	Type  string          `json:"type" check:"event_type"`
	At    string          `json:"at" check:"time"`
	Data  json.RawMessage `json:"data" raw:"object"`
}

// eventData 是认识的事件类型和它的载荷；不在里面的类型照样收下，不看 Data。
var eventData = map[string]reflect.Type{
	"run.started":          reflect.TypeFor[RunStarted](),
	"node.scheduled":       reflect.TypeFor[NodeScheduled](),
	"node.started":         reflect.TypeFor[NodeStarted](),
	"node.completed":       reflect.TypeFor[NodeCompleted](),
	"node.failed":          reflect.TypeFor[NodeFailed](),
	"node.skipped":         reflect.TypeFor[NodeSkipped](),
	"node.cancelled":       reflect.TypeFor[NodeCancelled](),
	"node.lease_expired":   reflect.TypeFor[NodeLeaseExpired](),
	"node.child_started":   reflect.TypeFor[NodeChildStarted](),
	"iteration.started":    reflect.TypeFor[IterationStarted](),
	"iteration.completed":  reflect.TypeFor[IterationCompleted](),
	"human.requested":      reflect.TypeFor[HumanRequested](),
	"human.resolved":       reflect.TypeFor[HumanResolved](),
	"timer.set":            reflect.TypeFor[TimerSet](),
	"timer.fired":          reflect.TypeFor[TimerFired](),
	"timer.cancelled":      reflect.TypeFor[TimerCancelled](),
	"run.cancel_requested": reflect.TypeFor[RunCancelRequested](),
	"run.completed":        reflect.TypeFor[RunCompleted](),
	"run.failed":           reflect.TypeFor[RunFailed](),
	"run.cancelled":        reflect.TypeFor[RunCancelled](),

	"message.delta":          reflect.TypeFor[MessageDelta](),
	"message.completed":      reflect.TypeFor[MessageCompleted](),
	"tool.requested":         reflect.TypeFor[ToolRequested](),
	"tool.approval_required": reflect.TypeFor[ToolApprovalRequired](),
	"tool.approval_resolved": reflect.TypeFor[ToolApprovalResolved](),
	"tool.completed":         reflect.TypeFor[ToolCompleted](),
	"tool.failed":            reflect.TypeFor[ToolFailed](),
	"context.assembled":      reflect.TypeFor[ContextAssembled](),
	"guard.decided":          reflect.TypeFor[GuardDecided](),
	"skill.loaded":           reflect.TypeFor[SkillLoaded](),
}

func (e Event) validateSelf() error {
	target, known := eventData[e.Type]
	if !known {
		return nil
	}
	if err := DecodeMessage(e.Data, reflect.New(target).Interface()); err != nil {
		return fmt.Errorf("data：%w", err)
	}
	return nil
}

// EventData 取出事件的载荷，T 要和 e.Type 对得上，如 EventData[NodeCompleted](event)。
func EventData[T any](e Event) (T, error) {
	var data T
	if want := reflect.TypeFor[T](); eventData[e.Type] != want {
		return data, fmt.Errorf("%s 的载荷不是 %s", e.Type, want.Name())
	}
	err := DecodeMessage(e.Data, &data)
	return data, err
}

// RunStarted 的 Kind 是 workflow 时有 Definition、Inputs，是 agent 时有 Agent。
type RunStarted struct {
	Kind        string         `json:"kind" enum:"workflow,agent"`
	EventSchema int            `json:"event_schema" size:"1,1"`
	PlanHash    string         `json:"plan_hash,omitempty" check:"hash"`
	Definition  *RunDefinition `json:"definition,omitempty"`
	Agent       *RunAgent      `json:"agent,omitempty"`
	Locked      []LockedAsset  `json:"locked"`
	// WorkspaceID 引擎受理的运行一定有；它和 Traceparent 都是照发起运行的请求写的，建任务时放进 TaskContext
	WorkspaceID string `json:"workspace_id,omitempty" size:"1,"`
	Traceparent string `json:"traceparent,omitempty" check:"traceparent"`
	// Inputs 和 InputsRef 恰好有一个
	Inputs    json.RawMessage `json:"inputs,omitempty" raw:"object"`
	InputsRef string          `json:"inputs_ref,omitempty" check:"blob"`
	Parent    *ParentRun      `json:"parent,omitempty"`
	// Depth 最外层的运行是 0
	Depth       int          `json:"depth" size:"0,"`
	Ancestry    []Ancestor   `json:"ancestry,omitempty"`
	DerivedFrom *DerivedFrom `json:"derived_from,omitempty"`
}

func (r RunStarted) validateSelf() error {
	if r.Kind == "agent" {
		if r.Agent == nil {
			return errors.New("缺少 agent")
		}
		return nil
	}
	if r.Definition == nil {
		return errors.New("缺少 definition")
	}
	return exactlyOne("inputs", r.Inputs, r.InputsRef)
}

type RunDefinition struct {
	Name    string `json:"name" check:"asset_name"`
	Version int    `json:"version,omitempty" size:"1,"`
	Hash    string `json:"hash" check:"hash"`
}

// RunAgent 的 Version 只有发布时评测跑的候选不写，它还不是版本。
type RunAgent struct {
	Name    string `json:"name" check:"asset_name"`
	Version int    `json:"version,omitempty" size:"1,"`
	Hash    string `json:"hash" check:"hash"`
}

// LockedAsset 是这次运行用到的一份资产的确切版本。
type LockedAsset struct {
	Kind string `json:"kind" enum:"workflow,agent,rule,skill,plugin"`
	Name string `json:"name" size:"1,"`
	// Version 插件是 "1.2.0" 这样的字符串，其余是整数
	Version json.RawMessage `json:"version" raw:"literal"`
	Hash    string          `json:"hash" check:"hash"`
}

func (l LockedAsset) validateSelf() error {
	if l.Kind == "plugin" {
		var version string
		if json.Unmarshal(l.Version, &version) != nil || !patterns["semver"].MatchString(version) {
			return errors.New("插件的 version 要是三段的版本号")
		}
		return nil
	}
	var version int
	if json.Unmarshal(l.Version, &version) != nil || version < 1 {
		return errors.New("version 要是不小于 1 的整数")
	}
	return nil
}

// ParentRun 的 Node 在上级是智能体运行时没有。
type ParentRun struct {
	RunID string `json:"run_id" check:"run_id"`
	Node  string `json:"node,omitempty" check:"node_path"`
}

type Ancestor struct {
	Kind string `json:"kind" enum:"workflow,agent"`
	Name string `json:"name" check:"asset_name"`
}

// DerivedFrom 是局部运行沿用哪次运行的哪些节点。
type DerivedFrom struct {
	RunID  string   `json:"run_id" check:"run_id"`
	Pinned []string `json:"pinned" check:"node_path" unique:"true"`
}

type NodeScheduled struct {
	Node     string `json:"node" check:"node_path"`
	Attempt  int    `json:"attempt" size:"1,"`
	NodeType string `json:"node_type" check:"node_type"`
	// Kind 要交给执行器的节点才有
	Kind           string `json:"kind,omitempty" check:"task_kind"`
	IdempotencyKey string `json:"idempotency_key" check:"idempotency_key"`
	// ItemCount 只有 core/foreach 有
	ItemCount *int `json:"item_count,omitempty" size:"0,"`
}

type NodeStarted struct {
	Node       string `json:"node" check:"node_path"`
	Attempt    int    `json:"attempt" size:"1,"`
	Generation int    `json:"generation" size:"1,"`
	Executor   string `json:"executor" check:"executor_id"`
	TaskID     string `json:"task_id" check:"task_id"`
}

type NodeCompleted struct {
	Node    string `json:"node" check:"node_path"`
	Attempt int    `json:"attempt" size:"1,"`
	Port    string `json:"port" check:"node_id"`
	// Output 和 OutputRef 恰好有一个
	Output    json.RawMessage `json:"output,omitempty" raw:"object"`
	OutputRef string          `json:"output_ref,omitempty" check:"blob"`
	Pinned    bool            `json:"pinned,omitempty"`
}

func (n NodeCompleted) validateSelf() error { return exactlyOne("output", n.Output, n.OutputRef) }

type NodeError struct {
	Code      string `json:"code" size:"1,"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

type NodeFailed struct {
	Node      string    `json:"node" check:"node_path"`
	Attempt   int       `json:"attempt" size:"1,"`
	Error     NodeError `json:"error"`
	WillRetry bool      `json:"will_retry"`
	// RetryAt 在 WillRetry 为真时一定有
	RetryAt string `json:"retry_at,omitempty" check:"time"`
	// Port 是 error 表示从 error 出口走
	Port string `json:"port,omitempty" enum:"error"`
}

func (n NodeFailed) validateSelf() error {
	if n.WillRetry != (n.RetryAt != "") {
		return errors.New("will_retry 为真时要有 retry_at，为假时不能有")
	}
	if n.WillRetry && n.Port != "" {
		return errors.New("will_retry 为真时不能有 port")
	}
	return nil
}

type NodeSkipped struct {
	Node   string `json:"node" check:"node_path"`
	Reason string `json:"reason" enum:"no_inbound_taken"`
}

type NodeCancelled struct {
	Node    string `json:"node" check:"node_path"`
	Attempt int    `json:"attempt" size:"1,"`
	Reason  string `json:"reason" enum:"run_cancelled,run_failed,iteration_stopped"`
}

type NodeLeaseExpired struct {
	Node       string `json:"node" check:"node_path"`
	Attempt    int    `json:"attempt" size:"1,"`
	Generation int    `json:"generation" size:"1,"`
}

type NodeChildStarted struct {
	Node       string `json:"node" check:"node_path"`
	ChildRunID string `json:"child_run_id" check:"run_id"`
	Kind       string `json:"kind" enum:"agent,workflow"`
}

type IterationStarted struct {
	Node  string `json:"node" check:"node_path"`
	Index int    `json:"index" size:"0,"`
}

type IterationCompleted struct {
	Node   string `json:"node" check:"node_path"`
	Index  int    `json:"index" size:"0,"`
	Status string `json:"status" enum:"ok,failed,dropped,cancelled"`
}

type HumanRequested struct {
	Node      string          `json:"node" check:"node_path"`
	Decisions []Decision      `json:"decisions" size:"1,8"`
	Form      *TypeDescriptor `json:"form,omitempty"`
	// Input 和 InputRef 最多有一个，节点没有输入时都没有
	Input     json.RawMessage `json:"input,omitempty" raw:"object"`
	InputRef  string          `json:"input_ref,omitempty" check:"blob"`
	ExpiresAt string          `json:"expires_at,omitempty" check:"time"`
}

func (h HumanRequested) validateSelf() error {
	if h.Input != nil && h.InputRef != "" {
		return errors.New("input 和 input_ref 只能写一个")
	}
	if h.Form != nil {
		return requireObject("form", *h.Form)
	}
	return nil
}

type Decision struct {
	ID    string `json:"id" check:"node_id"`
	Label string `json:"label"`
}

type HumanResolved struct {
	Node     string          `json:"node" check:"node_path"`
	Decision string          `json:"decision" check:"node_id"`
	By       string          `json:"by" size:"1,"`
	Payload  json.RawMessage `json:"payload,omitempty" raw:"object"`
}

type TimerSet struct {
	TimerID string `json:"timer_id" check:"timer_id"`
	Node    string `json:"node" check:"node_path"`
	Purpose string `json:"purpose" enum:"retry,timeout,human_timeout,wait"`
	FireAt  string `json:"fire_at" check:"time"`
}

type TimerFired struct {
	TimerID string `json:"timer_id" check:"timer_id"`
}

type TimerCancelled struct {
	TimerID string `json:"timer_id" check:"timer_id"`
}

type RunCancelRequested struct {
	By     string  `json:"by" size:"1,"`
	Reason *string `json:"reason,omitempty"`
}

// RunCompleted 工作流运行写 Outputs 或 OutputsRef，智能体运行写 Output。
type RunCompleted struct {
	Outputs    json.RawMessage `json:"outputs,omitempty" raw:"object"`
	OutputsRef string          `json:"outputs_ref,omitempty" check:"blob"`
	Output     *string         `json:"output,omitempty"`
	Truncated  bool            `json:"truncated,omitempty"`
}

func (r RunCompleted) validateSelf() error {
	if r.Output != nil {
		if r.Outputs != nil || r.OutputsRef != "" {
			return errors.New("output 和 outputs 只能写一种")
		}
		return nil
	}
	if r.Truncated {
		return errors.New("truncated 只能和 output 一起写")
	}
	return exactlyOne("outputs", r.Outputs, r.OutputsRef)
}

type RunFailed struct {
	Error RunError `json:"error"`
}

type RunError struct {
	Code    string `json:"code" size:"1,"`
	Message string `json:"message"`
	// Node 是引起失败的节点，只有工作流运行会写
	Node string `json:"node,omitempty" check:"node_path"`
	// Details 只有智能体运行会写
	Details json.RawMessage `json:"details,omitempty" raw:"object"`
}

func (r RunError) validateSelf() error {
	if r.Node != "" && r.Details != nil {
		return errors.New("node 和 details 不会一起出现")
	}
	return nil
}

type RunCancelled struct{}

func exactlyOne(name string, inline json.RawMessage, ref string) error {
	if (inline != nil) == (ref != "") {
		return fmt.Errorf("%s 和 %s_ref 要恰好写一个", name, name)
	}
	return nil
}

// ---- 智能体运行的事件 ----

type MessageDelta struct {
	MessageID string `json:"message_id" check:"message_id"`
	Delta     string `json:"delta" size:"1,"`
}

type MessageCompleted struct {
	MessageID string `json:"message_id" check:"message_id"`
	Content   string `json:"content" size:"1,"`
}

// ToolRequested 的 Arguments 是对象；模型给的不是合法 JSON 时是 null，原文在 RawArguments。
type ToolRequested struct {
	CallID       string          `json:"call_id" check:"call_id"`
	Name         string          `json:"name"`
	Arguments    json.RawMessage `json:"arguments" raw:"nullable"`
	RawArguments *string         `json:"raw_arguments,omitempty"`
}

func (t ToolRequested) validateSelf() error {
	if string(t.Arguments) == "null" && t.RawArguments == nil {
		return errors.New("arguments 是 null 时要有 raw_arguments")
	}
	return nil
}

type ToolApprovalRequired struct {
	CallID    string          `json:"call_id" check:"call_id"`
	Name      string          `json:"name" size:"1,"`
	Arguments json.RawMessage `json:"arguments" raw:"object"`
}

type ToolApprovalResolved struct {
	CallID    string          `json:"call_id" check:"call_id"`
	Decision  string          `json:"decision" enum:"approve,reject"`
	Arguments json.RawMessage `json:"arguments" raw:"object"`
}

type ToolCompleted struct {
	CallID string          `json:"call_id" check:"call_id"`
	Result json.RawMessage `json:"result" raw:"any"`
}

type ToolFailed struct {
	CallID string    `json:"call_id" check:"call_id"`
	Error  ToolError `json:"error"`
}

type ToolError struct {
	Code    string `json:"code" size:"1,"`
	Message string `json:"message"`
}

// ContextAssembled 是一步请求的上下文，Segments 按发给模型的先后排。
type ContextAssembled struct {
	Step        int              `json:"step" size:"0,"`
	BudgetChars int              `json:"budget_chars" size:"0,"`
	Segments    []ContextSegment `json:"segments"`
}

// ContextSegment 的 Trimmed、OverriddenBy、Inactive 至多带一个，带了就是没进这次请求。
type ContextSegment struct {
	// Kind 不是枚举，不认识的照常列出来
	Kind         string `json:"kind" check:"word"`
	Source       string `json:"source" size:"1,"`
	Scope        string `json:"scope,omitempty" enum:"global,workspace,agent"`
	Version      int    `json:"version,omitempty" size:"1,"`
	Hash         string `json:"hash,omitempty" check:"hash"`
	Chars        int    `json:"chars" size:"0,"`
	Pinned       bool   `json:"pinned,omitempty"`
	Trimmed      bool   `json:"trimmed,omitempty"`
	OverriddenBy string `json:"overridden_by,omitempty" enum:"workspace,agent"`
	Inactive     string `json:"inactive,omitempty" check:"word"`
}

func (c ContextSegment) validateSelf() error {
	marks := 0
	for _, present := range []bool{c.Trimmed, c.OverriddenBy != "", c.Inactive != ""} {
		if present {
			marks++
		}
	}
	if marks > 1 {
		return errors.New("trimmed、overridden_by、inactive 至多带一个")
	}
	return nil
}

type GuardDecided struct {
	CallID string `json:"call_id" check:"call_id"`
	Tool   string `json:"tool" size:"1,"`
	Effect string `json:"effect" enum:"allow,confirm,deny"`
	// Rule 是起作用的那条规则，没有规则命中时没有
	Rule *DecidingRule `json:"rule,omitempty"`
}

type DecidingRule struct {
	Name    string `json:"name" check:"asset_name"`
	Version int    `json:"version" size:"1,"`
	Scope   string `json:"scope" enum:"global,workspace,agent"`
}

type SkillLoaded struct {
	Name    string `json:"name" size:"1,"`
	Version int    `json:"version" size:"1,"`
	// Layer 2 是正文，3 是附带的文件
	Layer int    `json:"layer" size:"2,3"`
	Chars int    `json:"chars" size:"0,"`
	By    string `json:"by" enum:"model,user"`
}

// ---- 执行器协议 ----

type ClaimRequest struct {
	ExecutorID string `json:"executor_id" check:"executor_id"`
	// Kinds 是完整的任务类型，或以 /* 结尾的前缀
	Kinds    []string `json:"kinds" check:"tool_selector" size:"1,32"`
	MaxTasks int      `json:"max_tasks" size:"1,16"`
	WaitMs   int      `json:"wait_ms" size:"0,30000"`
}

type ClaimResponse struct {
	Tasks []Task `json:"tasks" size:",16"`
}

type Task struct {
	TaskID         string                     `json:"task_id" check:"task_id"`
	RunID          string                     `json:"run_id" check:"run_id"`
	Node           string                     `json:"node" check:"node_path"`
	NodeType       string                     `json:"node_type" check:"node_type"`
	TypeVersion    int                        `json:"type_version" size:"1,"`
	Kind           string                     `json:"kind" check:"task_kind"`
	Attempt        int                        `json:"attempt" size:"1,"`
	Generation     int                        `json:"generation" size:"1,"`
	IdempotencyKey string                     `json:"idempotency_key" check:"idempotency_key"`
	LeaseMs        int                        `json:"lease_ms" size:"1,"`
	LeaseExpiresAt string                     `json:"lease_expires_at" check:"time"`
	DeadlineAt     string                     `json:"deadline_at" check:"time"`
	Params         map[string]json.RawMessage `json:"params" raw:"literal"`
	Input          json.RawMessage            `json:"input" raw:"object"`
	Context        TaskContext                `json:"context"`
}

type TaskContext struct {
	WorkspaceID string        `json:"workspace_id" size:"1,"`
	Depth       int           `json:"depth" size:"0,"`
	Locked      []LockedAsset `json:"locked"`
	Traceparent string        `json:"traceparent,omitempty" check:"traceparent"`
}

type HeartbeatRequest struct {
	ExecutorID string    `json:"executor_id" check:"executor_id"`
	Generation int       `json:"generation" size:"1,"`
	Progress   *Progress `json:"progress,omitempty"`
}

type Progress struct {
	Message string `json:"message"`
}

type HeartbeatResponse struct {
	LeaseExpiresAt string `json:"lease_expires_at" check:"time"`
	Cancel         bool   `json:"cancel"`
	CancelReason   string `json:"cancel_reason,omitempty" enum:"run_cancelled,run_failed,iteration_stopped"`
}

func (h HeartbeatResponse) validateSelf() error {
	if h.Cancel != (h.CancelReason != "") {
		return errors.New("cancel 为真时要有 cancel_reason，为假时不能有")
	}
	return nil
}

type CompleteRequest struct {
	ExecutorID string          `json:"executor_id" check:"executor_id"`
	Generation int             `json:"generation" size:"1,"`
	Port       string          `json:"port" check:"node_id"`
	Output     json.RawMessage `json:"output" raw:"object"`
	ChildRunID string          `json:"child_run_id,omitempty" check:"run_id"`
}

type FailRequest struct {
	ExecutorID string    `json:"executor_id" check:"executor_id"`
	Generation int       `json:"generation" size:"1,"`
	Error      TaskError `json:"error"`
}

type TaskError struct {
	Code      string          `json:"code" size:"1,"`
	Message   string          `json:"message"`
	Retryable bool            `json:"retryable"`
	Details   json.RawMessage `json:"details,omitempty" raw:"object"`
}

type AcceptedResponse struct {
	Accepted bool `json:"accepted"`
}

func (a AcceptedResponse) validateSelf() error {
	if !a.Accepted {
		return errors.New("accepted 只能是 true")
	}
	return nil
}

type ErrorResponse struct {
	Error ErrorBody `json:"error"`
}

type ErrorBody struct {
	Code    string          `json:"code" size:"1,"`
	Message string          `json:"message"`
	Details json.RawMessage `json:"details,omitempty" raw:"object"`
}

// 执行器协议的错误码，后面是对应的状态码。
const (
	CodeInvalidRequest  = "invalid_request"  // 400
	CodeUnauthorized    = "unauthorized"     // 401
	CodeNotFound        = "not_found"        // 404
	CodeStaleGeneration = "stale_generation" // 409
	CodeTaskCancelled   = "task_cancelled"   // 409
	CodeResultConflict  = "result_conflict"  // 409
	CodeTaskFinished    = "task_finished"    // 410
	CodeOutputTooLarge  = "output_too_large" // 413
)

// ---- 插件清单 ----

// PluginManifest 是包里的 plugin.json。
type PluginManifest struct {
	ManifestVersion int                `json:"manifestVersion" size:"1,1"`
	Name            string             `json:"name" check:"plugin_name"`
	Version         string             `json:"version" check:"semver"`
	Title           string             `json:"title" size:"1,80"`
	Description     *string            `json:"description,omitempty" size:",2000"`
	Engine          PluginEngine       `json:"engine"`
	Contributes     *PluginContributes `json:"contributes,omitempty"`
	Permissions     PluginPermissions  `json:"permissions"`
	// Dependencies 是插件名 → 版本范围：确切的 1.2.0，或 ^1.2.0
	Dependencies map[string]string `json:"dependencies,omitempty" keys:"plugin_name" check:"version_range"`
}

func (p PluginManifest) validateSelf() error {
	if slices.Contains([]string{"core", "builtin", "local", "wasm", "mcp"}, p.Name) {
		return fmt.Errorf("插件不能叫 %s", p.Name)
	}
	return nil
}

type PluginEngine struct {
	ABI int `json:"abi" size:"1,1"`
}

type PluginContributes struct {
	Tools     []PluginTool     `json:"tools,omitempty"`
	NodeTypes []PluginNodeType `json:"nodeTypes,omitempty"`
	// Skills 每一项是一个目录，Rules 每一项是一个文件，都是包内路径
	Skills     []string          `json:"skills,omitempty"`
	Rules      []string          `json:"rules,omitempty"`
	McpServers []PluginMcpServer `json:"mcpServers,omitempty"`
}

func (p PluginContributes) validateSelf() error {
	for _, path := range slices.Concat(p.Skills, p.Rules) {
		if err := checkPackagePath(path); err != nil {
			return err
		}
	}
	return nil
}

type PluginTool struct {
	Name        string `json:"name" check:"node_id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	// Wasm 是包内路径
	Wasm    string          `json:"wasm"`
	Input   TypeDescriptor  `json:"input"`
	Output  *TypeDescriptor `json:"output,omitempty"`
	Effects string          `json:"effects" enum:"read,write"`
	Limits  *PluginLimits   `json:"limits,omitempty"`
}

func (p PluginTool) validateSelf() error { return checkPackagePath(p.Wasm) }

// PluginLimits 只能把限制往小里收，没写的用上限。
type PluginLimits struct {
	Fuel      int `json:"fuel,omitempty" size:"20000000,1000000000"`
	TimeoutMs int `json:"timeoutMs,omitempty" size:"100,5000"`
	MemoryMb  int `json:"memoryMb,omitempty" size:"8,64"`
}

type PluginNodeType struct {
	Name  string `json:"name" check:"node_id"`
	Title string `json:"title" size:"1,80"`
	// Tool 是 contributes.tools 里某个工具的名字
	Tool string `json:"tool" check:"node_id"`
}

// PluginMcpServer 的 Transport 是 stdio 时有 Command，是 http 时有 URL。
type PluginMcpServer struct {
	Name      string   `json:"name" check:"plugin_name"`
	Transport string   `json:"transport" enum:"stdio,http"`
	Command   []string `json:"command,omitempty" size:"1,"`
	URL       string   `json:"url,omitempty" size:"1,"`
}

func (p PluginMcpServer) validateSelf() error {
	stdio := p.Transport == "stdio"
	if stdio != (p.Command != nil) || stdio == (p.URL != "") {
		return errors.New("stdio 要写 command、不写 url，http 要写 url、不写 command")
	}
	return nil
}

type PluginPermissions struct {
	// Network 是主机名
	Network []string `json:"network"`
	Secrets []string `json:"secrets"`
	Storage string   `json:"storage" enum:"none,kv"`
}

func (p PluginPermissions) validateSelf() error {
	if slices.Contains(p.Network, "") || slices.Contains(p.Secrets, "") {
		return errors.New("network 和 secrets 里不能有空的项")
	}
	return nil
}

// checkPackagePath：用单个 / 隔开的几段，每段不是空的、. 和 ..，里面没有反斜杠、冒号、控制字符和行分隔符。
func checkPackagePath(path string) error {
	ok := !strings.ContainsFunc(path, func(char rune) bool {
		return char < ' ' || strings.ContainsRune("\\:\u007f\u2028\u2029", char)
	})
	for _, part := range strings.Split(path, "/") {
		ok = ok && part != "" && part != "." && part != ".."
	}
	if !ok {
		return fmt.Errorf("%q 不是包内的相对路径", path)
	}
	return nil
}

// ---- 规则、智能体定义 ----

// Rule 的 Kind 是 instruction 时有 Activation、Text、Priority，是 guard 时有 Match、Effect、Reason。
type Rule struct {
	RuleVersion int             `json:"ruleVersion" size:"1,1"`
	Name        string          `json:"name" check:"asset_name"`
	Kind        string          `json:"kind" enum:"instruction,guard"`
	Title       string          `json:"title" size:"1,80"`
	Scope       string          `json:"scope" enum:"global,workspace,agent"`
	Locked      *bool           `json:"locked,omitempty"`
	Activation  *RuleActivation `json:"activation,omitempty"`
	Text        string          `json:"text,omitempty" size:"1,8000"`
	// Priority 不写是 50
	Priority *int       `json:"priority,omitempty" size:"0,100"`
	Match    *RuleMatch `json:"match,omitempty"`
	Effect   string     `json:"effect,omitempty" enum:"allow,confirm,deny"`
	Reason   *string    `json:"reason,omitempty"`
}

func (r Rule) validateSelf() error {
	if r.Locked != nil && *r.Locked && r.Scope != "global" {
		return errors.New("只有 global 的规则可以上锁")
	}
	if r.Kind == "guard" {
		if r.Match == nil || r.Effect == "" {
			return errors.New("守卫规则要写 match 和 effect")
		}
		if r.Activation != nil || r.Text != "" || r.Priority != nil {
			return errors.New("守卫规则不能写 activation、text、priority")
		}
		return nil
	}
	if r.Activation == nil || r.Text == "" {
		return errors.New("说明规则要写 activation 和 text")
	}
	if r.Match != nil || r.Effect != "" || r.Reason != nil {
		return errors.New("说明规则不能写 match、effect、reason")
	}
	return nil
}

type RuleActivation struct {
	Mode string `json:"mode" enum:"always,tool,manual"`
	// Tools 只有 Mode 是 tool 时有
	Tools []string `json:"tools,omitempty" check:"tool_selector" size:"1,"`
}

func (r RuleActivation) validateSelf() error {
	if (r.Mode == "tool") != (r.Tools != nil) {
		return errors.New("mode 是 tool 时要写 tools，别的时候不能写")
	}
	return nil
}

type RuleMatch struct {
	Tools []string `json:"tools" check:"tool_selector" size:"1,"`
	// When 里引用的来源只有 args
	When *Condition `json:"when,omitempty"`
}

func (r RuleMatch) validateSelf() error {
	if r.When == nil {
		return nil
	}
	return at("when", r.When.validateDepth(1, patterns["args"]))
}

type Agent struct {
	AgentVersion int    `json:"agentVersion" size:"1,1"`
	Name         string `json:"name" check:"asset_name"`
	Title        string `json:"title" size:"1,80"`
	Instructions string `json:"instructions" size:"1,20000"`
	// Model 是模型档位的名字，不写用默认的
	Model  string           `json:"model,omitempty" size:"1,"`
	Tools  []string         `json:"tools" check:"agent_tool"`
	Rules  []RuleReference  `json:"rules,omitempty"`
	Skills []SkillReference `json:"skills,omitempty"`
	Limits *AgentLimits     `json:"limits,omitempty"`
}

// RuleReference、SkillReference 的 Version 不写时，运行开始时定为当时最新的发布版。
type RuleReference struct {
	Name    string `json:"name" check:"asset_name"`
	Version int    `json:"version,omitempty" size:"1,"`
}

type SkillReference struct {
	Name    string `json:"name" size:"1,"`
	Version int    `json:"version,omitempty" size:"1,"`
}

type AgentLimits struct {
	// MaxSteps 不写是 8
	MaxSteps int `json:"maxSteps,omitempty" size:"1,8"`
	// ContextChars 不写是 24000
	ContextChars int `json:"contextChars,omitempty" size:"2000,200000"`
}

// ---- 时间 ----

const timeLayout = "2006-01-02T15:04:05.000Z"

// FormatTime 写成契约的格式：UTC，固定三位毫秒，以 Z 结尾。
func FormatTime(t time.Time) string { return t.UTC().Format(timeLayout) }

// ParseTime 只收契约的格式。
func ParseTime(text string) (time.Time, error) {
	if !patterns["time"].MatchString(text) {
		return time.Time{}, fmt.Errorf("时间 %q 的格式不对", text)
	}
	return time.Parse(timeLayout, text)
}

// ---- 读、写、检查 ----

// patterns 和 schemas/ 里的格式相同。
var patterns = map[string]*regexp.Regexp{
	"asset_name":      regexp.MustCompile(`^[a-z][a-z0-9-]{0,62}$`),
	"plugin_name":     regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`),
	"node_id":         regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`),
	"field_name":      regexp.MustCompile(`^[a-z][A-Za-z0-9_]{0,31}$`),
	"node_type":       regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}/[a-z][a-z0-9_]{0,31}$`),
	"node_path":       regexp.MustCompile(`^` + segment + `(/` + segment + `)*$`),
	"idempotency_key": regexp.MustCompile(`^run_[A-Za-z0-9_-]{1,124}:` + segment + `(/` + segment + `)*$`),
	"task_kind":       regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}(/[A-Za-z0-9_.-]{1,64})+$`),
	"tool_selector":   regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}(/[A-Za-z0-9_.-]{1,64})*/([A-Za-z0-9_.-]{1,64}|\*)$`),
	"agent_tool":      regexp.MustCompile(`^(` + toolName + `|(workflow|agent)/[a-z][a-z0-9-]{0,62})$`),
	"event_type":      regexp.MustCompile(`^[a-z]+(\.[a-z_]+)+$`),
	"run_id":          regexp.MustCompile(`^run_[A-Za-z0-9_-]{1,124}$`),
	"task_id":         regexp.MustCompile(`^task_[A-Za-z0-9_-]{1,123}$`),
	"executor_id":     regexp.MustCompile(`^exe_[A-Za-z0-9_-]{1,60}$`),
	"timer_id":        regexp.MustCompile(`^tmr_[A-Za-z0-9_-]{1,124}$`),
	"message_id":      regexp.MustCompile(`^msg_[A-Za-z0-9_-]+$`),
	"call_id":         regexp.MustCompile(`^call_[A-Za-z0-9_-]+$`),
	"word":            regexp.MustCompile(`^[a-z][a-z_]*$`),
	"hash":            regexp.MustCompile(`^sha256:[0-9a-f]{64}$`),
	"blob":            regexp.MustCompile(`^blob:sha256:[0-9a-f]{64}$`),
	"semver":          regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`),
	"version_range":   regexp.MustCompile(`^\^?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`),
	"traceparent":     regexp.MustCompile(`^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$`),
	"time":            regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$`),
	"ref":             regexp.MustCompile(`^(inputs|nodes\.[a-z][a-z0-9_]{0,31}\.(output|error)|item|index|vars\.[A-Za-z_][A-Za-z0-9_]*)` + fields + `$`),
	"args":            regexp.MustCompile(`^args` + fields + `$`),
}

const (
	segment = `[a-z][a-z0-9_]{0,31}(\[(0|[1-9][0-9]*)\])?`
	fields  = `(\.([A-Za-z_][A-Za-z0-9_]*|0|[1-9][0-9]*))*`
	// toolName：builtin/名、local/名、wasm/插件名/工具名、mcp/服务名/工具名
	toolName = `(builtin|local)/[a-z][a-z0-9_]{0,31}|wasm/[a-z][a-z0-9-]{0,31}/[a-z][a-z0-9_]{0,31}|mcp/[a-z][a-z0-9-]{0,31}/[A-Za-z0-9_.-]{1,64}`
)

// DecodeAsset 读资产正文（定义、计划、清单、规则、智能体定义）：不认识的字段报错。target 是指针。
func DecodeAsset(data []byte, target any) error { return decode(data, target, true) }

// DecodeMessage 读事件和执行器协议的消息：不认识的字段忽略。target 是指针。
func DecodeMessage(data []byte, target any) error { return decode(data, target, false) }

func decode(data []byte, target any, strict bool) error {
	value := reflect.ValueOf(target)
	if value.Kind() != reflect.Pointer || value.IsNil() {
		return errors.New("要给一个指针，读出来的内容放在它指的地方")
	}
	if !json.Valid(data) {
		return errors.New("不是合法的 JSON")
	}
	if err := decodeValue(data, value.Elem(), strict); err != nil {
		return err
	}
	return Validate(target)
}

// Encode 先按契约检查一遍再写成 JSON。空的对象和数组照写，没有值（nil）的可选字段不写。
func Encode(source any) ([]byte, error) {
	if err := Validate(source); err != nil {
		return nil, err
	}
	var out bytes.Buffer
	if err := encodeValue(&out, reflect.ValueOf(source)); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// Validate 检查标签里写的约束和各类型自己的规则，报出第一处不合规的位置。
func Validate(source any) error {
	return validateValue(reflect.ValueOf(source), "")
}

var rawType = reflect.TypeFor[json.RawMessage]()

// field 是结构体的一个字段在 JSON 里的名字和是否可选。
func field(f reflect.StructField) (name string, optional bool) {
	name, options, _ := strings.Cut(f.Tag.Get("json"), ",")
	return name, options == "omitempty"
}

func at(name string, err error) error {
	if err == nil {
		return nil
	}
	return fmt.Errorf("%s：%w", name, err)
}

func decodeValue(data []byte, value reflect.Value, strict bool) error {
	data = bytes.TrimSpace(data)
	if value.Type() == rawType {
		var compact bytes.Buffer
		if err := json.Compact(&compact, data); err != nil {
			return err
		}
		value.SetBytes(compact.Bytes())
		return nil
	}
	if string(data) == "null" {
		return errors.New("不能是 null")
	}
	switch value.Kind() {
	case reflect.Pointer:
		value.Set(reflect.New(value.Type().Elem()))
		return decodeValue(data, value.Elem(), strict)
	case reflect.Struct:
		return decodeStruct(data, value, strict)
	case reflect.Map:
		var members map[string]json.RawMessage
		if err := json.Unmarshal(data, &members); err != nil {
			return errors.New("应该是对象")
		}
		value.Set(reflect.MakeMapWithSize(value.Type(), len(members)))
		for _, key := range sortedKeys(members) {
			member := reflect.New(value.Type().Elem()).Elem()
			if err := decodeValue(members[key], member, strict); err != nil {
				return at(key, err)
			}
			value.SetMapIndex(reflect.ValueOf(key), member)
		}
		return nil
	case reflect.Slice:
		var items []json.RawMessage
		if err := json.Unmarshal(data, &items); err != nil {
			return errors.New("应该是数组")
		}
		value.Set(reflect.MakeSlice(value.Type(), len(items), len(items)))
		for i, item := range items {
			if err := decodeValue(item, value.Index(i), strict); err != nil {
				return at(strconv.Itoa(i), err)
			}
		}
		return nil
	case reflect.Int:
		if err := checkInteger(string(data)); err != nil {
			return err
		}
	}
	if err := json.Unmarshal(data, value.Addr().Interface()); err != nil {
		return fmt.Errorf("应该是 %s", value.Kind())
	}
	return nil
}

func decodeStruct(data []byte, value reflect.Value, strict bool) error {
	// 先读成 map：直接读进结构体时，标准库对字段名不分大小写
	var members map[string]json.RawMessage
	if err := json.Unmarshal(data, &members); err != nil {
		return errors.New("应该是对象")
	}
	for i := range value.NumField() {
		name, optional := field(value.Type().Field(i))
		member, present := members[name]
		delete(members, name)
		if !present {
			if !optional {
				return fmt.Errorf("缺少 %s", name)
			}
			continue
		}
		if err := decodeValue(member, value.Field(i), strict); err != nil {
			return at(name, err)
		}
		// 不用指针的可选字段，零值就是没写；写了零值说明内容不合规
		if optional && value.Field(i).IsZero() {
			return fmt.Errorf("%s：不能写成 %s，没有就不写", name, member)
		}
	}
	if strict && len(members) > 0 {
		return fmt.Errorf("不认识的字段 %s", sortedKeys(members)[0])
	}
	return nil
}

func encodeValue(out *bytes.Buffer, value reflect.Value) error {
	if value.Type() == rawType {
		out.Write(value.Bytes())
		return nil
	}
	switch value.Kind() {
	case reflect.Pointer:
		return encodeValue(out, value.Elem())
	case reflect.Struct:
		out.WriteByte('{')
		first := true
		for i := range value.NumField() {
			name, optional := field(value.Type().Field(i))
			if optional && value.Field(i).IsZero() {
				continue
			}
			if !first {
				out.WriteByte(',')
			}
			first = false
			fmt.Fprintf(out, "%q:", name)
			if err := encodeValue(out, value.Field(i)); err != nil {
				return at(name, err)
			}
		}
		out.WriteByte('}')
		return nil
	case reflect.Map:
		out.WriteByte('{')
		for i, key := range sortedMapKeys(value) {
			if i > 0 {
				out.WriteByte(',')
			}
			if err := encodeValue(out, reflect.ValueOf(key)); err != nil {
				return err
			}
			out.WriteByte(':')
			if err := encodeValue(out, value.MapIndex(reflect.ValueOf(key))); err != nil {
				return at(key, err)
			}
		}
		out.WriteByte('}')
		return nil
	case reflect.Slice:
		out.WriteByte('[')
		for i := range value.Len() {
			if i > 0 {
				out.WriteByte(',')
			}
			if err := encodeValue(out, value.Index(i)); err != nil {
				return at(strconv.Itoa(i), err)
			}
		}
		out.WriteByte(']')
		return nil
	}
	text, err := json.Marshal(value.Interface())
	out.Write(text)
	return err
}

func validateValue(value reflect.Value, tag reflect.StructTag) error {
	if value.Type() == rawType {
		return validateRaw(value.Bytes(), tag.Get("raw"))
	}
	switch value.Kind() {
	case reflect.Pointer:
		if value.IsNil() {
			return errors.New("没有值")
		}
		return validateValue(value.Elem(), tag)
	case reflect.Struct:
		return validateStruct(value)
	case reflect.Map:
		keys := patterns[tag.Get("keys")]
		for _, key := range sortedMapKeys(value) {
			if keys != nil && !keys.MatchString(key) {
				return fmt.Errorf("名字 %q 不合规", key)
			}
			if err := validateValue(value.MapIndex(reflect.ValueOf(key)), tag); err != nil {
				return at(key, err)
			}
		}
	case reflect.Slice:
		if err := validateSize(value.Len(), tag, "项"); err != nil {
			return err
		}
		seen := map[any]bool{}
		for i := range value.Len() {
			if err := validateValue(value.Index(i), elementTag(tag)); err != nil {
				return at(strconv.Itoa(i), err)
			}
			if tag.Get("unique") == "" {
				continue
			}
			item := value.Index(i).Interface()
			if seen[item] {
				return at(strconv.Itoa(i), errors.New("和前面的重复"))
			}
			seen[item] = true
		}
	case reflect.Int:
		if n := value.Int(); n > MaxInteger || n < -MaxInteger {
			return fmt.Errorf("%d 超出了整数的范围", n)
		}
		return validateSize(int(value.Int()), tag, "")
	case reflect.String:
		return validateString(value.String(), tag)
	}
	return nil
}

func validateStruct(value reflect.Value) error {
	if whole, ok := value.Interface().(interface{ validateWhole() error }); ok {
		if err := whole.validateWhole(); err != nil {
			return err
		}
	}
	for i := range value.NumField() {
		f := value.Type().Field(i)
		name, optional := field(f)
		if optional && value.Field(i).IsZero() {
			continue
		}
		// 条件里的绑定由 validateWhole 查过
		if value.Type() == reflect.TypeFor[Condition]() && f.Type == reflect.TypeFor[*Binding]() {
			binding := value.Field(i).Elem()
			for _, raw := range []json.RawMessage{binding.Interface().(Binding).Value, binding.Interface().(Binding).Default} {
				if raw == nil {
					continue
				}
				if err := validateRaw(raw, "literal"); err != nil {
					return at(name, err)
				}
			}
			continue
		}
		if err := validateValue(value.Field(i), f.Tag); err != nil {
			return at(name, err)
		}
	}
	if self, ok := value.Interface().(interface{ validateSelf() error }); ok {
		return self.validateSelf()
	}
	return nil
}

// elementTag 是数组每一项用的标签：size 说的是项数，不往里带。
func elementTag(tag reflect.StructTag) reflect.StructTag {
	size := fmt.Sprintf("size:%q", tag.Get("size"))
	return reflect.StructTag(strings.TrimSpace(strings.Replace(string(tag), size, "", 1)))
}

func validateSize(n int, tag reflect.StructTag, unit string) error {
	low, high, ok := strings.Cut(tag.Get("size"), ",")
	if !ok {
		return nil
	}
	if limit, err := strconv.Atoi(low); err == nil && n < limit {
		return fmt.Errorf("%d%s，不能少于 %d", n, unit, limit)
	}
	if limit, err := strconv.Atoi(high); err == nil && n > limit {
		return fmt.Errorf("%d%s，不能多于 %d", n, unit, limit)
	}
	return nil
}

func validateString(text string, tag reflect.StructTag) error {
	if values, ok := tag.Lookup("enum"); ok && !slices.Contains(strings.Split(values, ","), text) {
		return fmt.Errorf("%q 不是 %s 之一", text, values)
	}
	switch rule := tag.Get("check"); rule {
	case "":
	case "time":
		if _, err := ParseTime(text); err != nil {
			return err
		}
	default:
		if !patterns[rule].MatchString(text) {
			return fmt.Errorf("%q 的格式不对", text)
		}
	}
	return validateSize(utf8.RuneCountInString(text), tag, "个字符")
}

func validateRaw(data []byte, kind string) error {
	if !json.Valid(data) {
		return errors.New("不是合法的 JSON")
	}
	if kind == "nullable" || kind == "object" {
		if data = bytes.TrimSpace(data); data[0] != '{' && (kind == "object" || string(data) != "null") {
			return errors.New("应该是对象")
		}
	}
	// 资产正文里的数字只能是整数，逐个看原文，不经过浮点数；别处的可以是小数，但不能超出双精度的范围
	check := checkFinite
	if kind == "literal" {
		check = checkInteger
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if number, ok := token.(json.Number); ok {
			if err := check(number.String()); err != nil {
				return err
			}
		}
	}
}

func checkFinite(text string) error {
	if _, err := strconv.ParseFloat(text, 64); err != nil {
		return fmt.Errorf("%s 超出了双精度浮点数的范围", text)
	}
	return nil
}

func checkInteger(text string) error {
	if n, err := strconv.ParseInt(text, 10, 64); err != nil || text == "-0" || n > MaxInteger || n < -MaxInteger {
		return fmt.Errorf("%s 不是范围内的整数", text)
	}
	return nil
}

func sortedKeys(members map[string]json.RawMessage) []string {
	return slices.Sorted(maps.Keys(members))
}

func sortedMapKeys(value reflect.Value) []string {
	keys := make([]string, 0, value.Len())
	for _, key := range value.MapKeys() {
		keys = append(keys, key.String())
	}
	slices.Sort(keys)
	return keys
}
