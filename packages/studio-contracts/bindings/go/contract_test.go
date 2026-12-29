package contract

import (
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

const root = "../../"

func readFile(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(root + path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

// roundTrip 读进来再写回去，内容要和原来一样。
func roundTrip(t *testing.T, data []byte, target any, read func([]byte, any) error) {
	t.Helper()
	if err := read(data, target); err != nil {
		t.Fatalf("读不进来：%v\n%s", err, data)
	}
	written, err := Encode(target)
	if err != nil {
		t.Fatalf("写不回去：%v", err)
	}
	if want, got := normalize(t, data), normalize(t, written); want != got {
		t.Fatalf("写回去的和原来不一样\n原来：%s\n写回：%s", want, got)
	}
}

// normalize 只抹掉空白和键的先后。数字保留原文：经过浮点数再比，看不出大整数差 1。
func normalize(t *testing.T, data []byte) string {
	t.Helper()
	decoder := json.NewDecoder(strings.NewReader(string(data)))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		t.Fatal(err)
	}
	text, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}

func TestWorkflowsAndPlans(t *testing.T) {
	for _, name := range []string{"hello-claim", "expense-precheck", "batch-check"} {
		roundTrip(t, readFile(t, "fixtures/workflow/valid/"+name+".json"), new(Workflow), DecodeAsset)
		roundTrip(t, readFile(t, "fixtures/plan/valid/"+name+".json"), new(Plan), DecodeAsset)
	}
}

type kernelSample struct {
	Plan  json.RawMessage `json:"plan"`
	RunID string          `json:"run_id"`
	Steps []struct {
		In  map[string]json.RawMessage `json:"in"`
		Out []struct {
			Type string          `json:"type"`
			Data json.RawMessage `json:"data"`
		} `json:"out"`
	} `json:"steps"`
}

func TestKernelFixtures(t *testing.T) {
	paths, err := filepath.Glob(root + "fixtures/kernel/L*/*.json")
	if err != nil || len(paths) == 0 {
		t.Fatalf("没有找到内核样例：%v", err)
	}
	for _, path := range paths {
		t.Run(filepath.Base(path), func(t *testing.T) {
			var sample kernelSample
			if err := json.Unmarshal(readFile(t, strings.TrimPrefix(path, root)), &sample); err != nil {
				t.Fatal(err)
			}
			if sample.Plan[0] == '{' {
				roundTrip(t, sample.Plan, new(Plan), DecodeAsset)
			}
			seq := 0
			check := func(kind string, at string, data json.RawMessage) {
				seq++
				if eventData[kind] == nil {
					t.Fatalf("不认识 %s", kind)
				}
				event, err := json.Marshal(map[string]any{"seq": seq, "run_id": sample.RunID, "type": kind, "at": at, "data": data})
				if err != nil {
					t.Fatal(err)
				}
				roundTripEvent(t, event)
			}
			for _, step := range sample.Steps {
				var kind, at string
				if err := errors.Join(json.Unmarshal(step.In["type"], &kind), json.Unmarshal(step.In["at"], &at)); err != nil {
					t.Fatal(err)
				}
				check(kind, at, step.In["data"])
				for _, command := range step.Out {
					check(command.Type, at, command.Data)
				}
			}
		})
	}
}

// roundTripEvent 信封和载荷各走一遍。载荷按不收未知字段的办法读，漏写的字段才看得出来。
func roundTripEvent(t *testing.T, data []byte) {
	t.Helper()
	var event Event
	roundTrip(t, data, &event, DecodeMessage)
	payload, known := eventData[event.Type]
	if !known {
		// 智能体运行的事件，绑定里没有载荷的类型，信封和 data 原样留着
		return
	}
	roundTrip(t, event.Data, reflect.New(payload).Interface(), DecodeAsset)
}

func TestEveryEventType(t *testing.T) {
	var events []json.RawMessage
	if err := json.Unmarshal(readFile(t, "bindings/testdata/events.json"), &events); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, data := range events {
		roundTripEvent(t, data)
		var event Event
		if err := DecodeMessage(data, &event); err != nil {
			t.Fatal(err)
		}
		seen[event.Type] = true
	}
	for kind := range eventData {
		if !seen[kind] {
			t.Errorf("没有 %s 的例子", kind)
		}
	}
}

func TestExecutorMessages(t *testing.T) {
	types := map[string]func() any{
		"ClaimRequest":      func() any { return new(ClaimRequest) },
		"ClaimResponse":     func() any { return new(ClaimResponse) },
		"HeartbeatRequest":  func() any { return new(HeartbeatRequest) },
		"HeartbeatResponse": func() any { return new(HeartbeatResponse) },
		"CompleteRequest":   func() any { return new(CompleteRequest) },
		"FailRequest":       func() any { return new(FailRequest) },
		"AcceptedResponse":  func() any { return new(AcceptedResponse) },
		"ErrorResponse":     func() any { return new(ErrorResponse) },
	}
	var messages []struct {
		Type  string
		Value json.RawMessage
	}
	if err := json.Unmarshal(readFile(t, "bindings/testdata/executor-messages.json"), &messages); err != nil {
		t.Fatal(err)
	}
	for _, message := range messages {
		roundTrip(t, message.Value, types[message.Type](), DecodeAsset)
	}
}

func TestConditions(t *testing.T) {
	paths, _ := filepath.Glob(root + "fixtures/conditions/*.json")
	count := 0
	for _, path := range paths {
		if filepath.Base(path) == "fixture.schema.json" {
			continue
		}
		var file struct {
			Cases []struct {
				Name      string
				Condition json.RawMessage
			}
		}
		if err := json.Unmarshal(readFile(t, strings.TrimPrefix(path, root)), &file); err != nil {
			t.Fatal(err)
		}
		for _, c := range file.Cases {
			count++
			t.Run(c.Name, func(t *testing.T) { roundTrip(t, c.Condition, new(Condition), DecodeAsset) })
		}
	}
	if count == 0 {
		t.Fatal("没有找到条件样例")
	}
}

// 引用路径、哈希这些格式和 common.schema.json 里的是同一份。
func TestPatternsMatchSchema(t *testing.T) {
	names := map[string]string{
		"asset_name": "AssetName", "node_id": "NodeId", "field_name": "FieldName", "node_type": "NodeType",
		"node_path": "NodePath", "idempotency_key": "IdempotencyKey", "task_kind": "TaskKind",
		"tool_selector": "ToolSelector", "run_id": "RunId", "task_id": "TaskId", "executor_id": "ExecutorId",
		"timer_id": "TimerId", "hash": "Hash", "blob": "BlobRef", "semver": "SemVer", "time": "Timestamp",
		"ref": "RefPath", "args": "ArgsPath",
	}
	var schema struct {
		Defs map[string]struct{ Pattern string } `json:"$defs"`
	}
	if err := json.Unmarshal(readFile(t, "schemas/common.schema.json"), &schema); err != nil {
		t.Fatal(err)
	}
	for _, rule := range slices.Sorted(maps.Keys(names)) {
		if want, got := schema.Defs[names[rule]].Pattern, patterns[rule].String(); want != got {
			t.Errorf("%s 和 %s 不一样\nSchema：%s\nGo：%s", rule, names[rule], want, got)
		}
	}
}

// 标签里的规则名写错了，用到时才会出错；这里把每个类型的标签都看一遍。
func TestTagsAreKnown(t *testing.T) {
	seen := map[reflect.Type]bool{}
	var walk func(reflect.Type)
	walk = func(kind reflect.Type) {
		switch {
		case kind == rawType || seen[kind]:
			return
		case kind.Kind() == reflect.Pointer || kind.Kind() == reflect.Slice || kind.Kind() == reflect.Map:
			walk(kind.Elem())
			return
		case kind.Kind() != reflect.Struct:
			return
		}
		seen[kind] = true
		for i := range kind.NumField() {
			f := kind.Field(i)
			for _, key := range []string{"check", "keys"} {
				if rule := f.Tag.Get(key); rule != "" && patterns[rule] == nil {
					t.Errorf("%s.%s 用了不存在的规则 %q", kind.Name(), f.Name, rule)
				}
			}
			name, _ := field(f)
			if raw := f.Tag.Get("raw"); name == "" || containsRaw(f.Type) != (raw == "object" || raw == "literal") {
				t.Errorf("%s.%s 的标签不对：%s", kind.Name(), f.Name, f.Tag)
			}
			walk(f.Type)
		}
	}
	for _, kind := range eventData {
		walk(kind)
	}
	for _, value := range []any{Workflow{}, Plan{}, Event{}, Condition{}, ClaimRequest{}, ClaimResponse{}, HeartbeatRequest{}, HeartbeatResponse{}, CompleteRequest{}, FailRequest{}, AcceptedResponse{}, ErrorResponse{}} {
		walk(reflect.TypeOf(value))
	}
}

func containsRaw(kind reflect.Type) bool {
	for kind != rawType && (kind.Kind() == reflect.Map || kind.Kind() == reflect.Slice || kind.Kind() == reflect.Pointer) {
		kind = kind.Elem()
	}
	return kind == rawType
}

func TestRejects(t *testing.T) {
	hash := "sha256:" + strings.Repeat("0", 64)
	event := func(kind, data string) string {
		return `{"seq":1,"run_id":"run_1","type":"` + kind + `","at":"2026-01-05T08:00:00.000Z","data":` + data + `}`
	}
	cases := []struct {
		name, json string
		target     any
		want       string
	}{
		{"字段名大小写不同", `{"Run_id":"run_1","node":"a"}`, new(ParentRun), "缺少 run_id"},
		{"缺必填字段", `{"max":1,"backoffMs":1,"factor":1}`, new(Retry), "缺少 maxBackoffMs"},
		{"不认识的字段", `{"from":"a","port":"ok","to":"b"}`, new(InEdge), "不认识的字段 to"},
		{"null", `{"type":"string","title":null}`, new(TypeDescriptor), "title：不能是 null"},
		{"空字符串冒充没写", `{"from":"a","port":"","to":"b"}`, new(WorkflowEdge), "port"},
		{"类型不对", `{"from":1,"port":"ok"}`, new(InEdge), "from：应该是 string"},
		{"小数", `{"x":1.0,"y":0}`, new(Position), "x：1.0 不是范围内的整数"},
		{"负零", `{"x":-0,"y":0}`, new(Position), "x"},
		{"超出范围的整数", `{"x":9007199254740992,"y":0}`, new(Position), "x"},
		{"字面值里的小数", `{"value":{"list":[1,1.5]}}`, new(Binding), "1.5"},
		{"不是 JSON", `{"x":1,}`, new(Position), "不是合法的 JSON"},
		{"绑定写了两种", `{"value":1,"ref":"inputs.a"}`, new(Binding), "恰好写一个"},
		{"绑定一种都没写", `{}`, new(Binding), "恰好写一个"},
		{"引用路径不合规", `{"ref":"nodes.a.input"}`, new(Binding), "引用路径"},
		{"条件缺 right", `{"left":{"value":1},"op":"eq"}`, new(Condition), "right"},
		{"条件写了两种", `{"all":[{"not":{"left":{"value":1},"op":"eq","right":{"value":1}}}],"not":{"left":{"value":1},"op":"eq","right":{"value":1}}}`, new(Condition), "恰好"},
		{"exists 带 default", `{"left":{"ref":"inputs.a","default":1},"op":"exists"}`, new(Condition), "exists"},
		{"条件套了 9 层", strings.Repeat(`{"not":`, 8) + `{"left":{"value":1},"op":"eq","right":{"value":1}}` + strings.Repeat("}", 8), new(Condition), "8 层"},
		{"混用 args 和 inputs", `{"all":[{"left":{"ref":"args.a"},"op":"exists"},{"left":{"ref":"inputs.a"},"op":"exists"}]}`, new(Condition), "引用路径"},
		{"上限小于首次间隔", `{"max":1,"backoffMs":500,"factor":2,"maxBackoffMs":499}`, new(Retry), "不能小于"},
		{"默认上限小于写的间隔", `{"backoffMs":60001}`, new(RetryChoice), "不能小于"},
		{"超出范围", `{"max":11,"backoffMs":500,"factor":2,"maxBackoffMs":500}`, new(Retry), "max：11"},
		{"出口名不合规", `{"from":"a","port":"OK"}`, new(InEdge), "port"},
		{"时间不是三位毫秒", `{"timer_id":"tmr_1","node":"a","purpose":"wait","fire_at":"2026-01-05T08:00:00Z"}`, new(TimerSet), "fire_at"},
		{"不存在的日期", `{"timer_id":"tmr_1","node":"a","purpose":"wait","fire_at":"2026-02-30T08:00:00.000Z"}`, new(TimerSet), "fire_at"},
		{"事件的载荷不合规", event("node.completed", `{"node":"a","attempt":1,"port":"ok"}`), new(Event), "data：output 和 output_ref"},
		{"重试没有时间", event("node.failed", `{"node":"a","attempt":1,"error":{"code":"x","message":"","retryable":true},"will_retry":true}`), new(Event), "retry_at"},
		{"载荷不是对象", event("agent.note", `[]`), new(Event), "data：应该是对象"},
		{"工作区是空的", event("run.started", `{"kind":"workflow","event_schema":1,"definition":{"name":"a","hash":"`+hash+`"},"locked":[],"workspace_id":"","inputs":{},"depth":0}`), new(Event), "workspace_id"},
		{"traceparent 不合规", event("run.started", `{"kind":"workflow","event_schema":1,"definition":{"name":"a","hash":"`+hash+`"},"locked":[],"traceparent":"00-1","inputs":{},"depth":0}`), new(Event), "traceparent"},
		{"插件的版本写成整数", `{"kind":"plugin","name":"a","version":1,"hash":"` + hash + `"}`, new(LockedAsset), "三段"},
		{"流程的版本写成字符串", `{"kind":"workflow","name":"a","version":"1.0.0","hash":"` + hash + `"}`, new(LockedAsset), "整数"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := DecodeAsset([]byte(c.json), c.target)
			if err == nil {
				t.Fatal("应该报错")
			}
			if !strings.Contains(err.Error(), c.want) {
				t.Fatalf("说明里没有 %q：%v", c.want, err)
			}
		})
	}
}

func TestMessagesIgnoreUnknown(t *testing.T) {
	var event Event
	data := `{"seq":1,"run_id":"run_1","type":"node.skipped","at":"2026-01-05T08:00:00.000Z","data":{"node":"a","reason":"no_inbound_taken","later":1},"later":2}`
	if err := DecodeMessage([]byte(data), &event); err != nil {
		t.Fatal(err)
	}
	if skipped, err := EventData[NodeSkipped](event); err != nil || skipped.Node != "a" {
		t.Fatal(skipped, err)
	}
	if _, err := EventData[NodeCompleted](event); err == nil {
		t.Fatal("取成别的类型应该报错")
	}
	event.Type = "node.progress"
	if err := Validate(event); err != nil {
		t.Fatal("不认识的事件类型应该收下：", err)
	}
}

func TestEncode(t *testing.T) {
	written, err := Encode(NodeCompleted{Node: "a", Attempt: 1, Port: "ok", Output: json.RawMessage(`{"s":"<&>"}`)})
	if want := `{"node":"a","attempt":1,"port":"ok","output":{"s":"<&>"}}`; err != nil || string(written) != want {
		t.Fatalf("%s %v", written, err)
	}
	if _, err := Encode(PlanNode{ID: "a", Type: "core/compose", TypeVersion: 1}); err == nil {
		t.Fatal("必填的字段没有给应该报错")
	}
	if _, err := Encode((*Plan)(nil)); err == nil {
		t.Fatal("空指针应该报错")
	}
}

func TestTime(t *testing.T) {
	east := time.Date(2026, 1, 5, 16, 0, 0, 120_999_999, time.FixedZone("", 8*3600))
	if got := FormatTime(east); got != "2026-01-05T08:00:00.120Z" {
		t.Fatal(got)
	}
	if got, err := ParseTime("2026-01-05T08:00:00.120Z"); err != nil || FormatTime(got) != "2026-01-05T08:00:00.120Z" {
		t.Fatal(got, err)
	}
}
