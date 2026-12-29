package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// captureLogs 把默认日志换到 w，用例结束时换回来。
func captureLogs(t *testing.T, w io.Writer) {
	t.Helper()
	previous := slog.Default()
	slog.SetDefault(newLogger(w))
	t.Cleanup(func() { slog.SetDefault(previous) })
}

func logLines(t *testing.T, output *bytes.Buffer) []map[string]any {
	t.Helper()
	var lines []map[string]any
	for _, raw := range strings.Split(strings.TrimSpace(output.String()), "\n") {
		var line map[string]any
		if err := json.Unmarshal([]byte(raw), &line); err != nil {
			t.Fatalf("日志应逐行都是 JSON，实际 %q", raw)
		}
		lines = append(lines, line)
	}
	return lines
}

func TestEveryPersistedTransitionIsLoggedWithItsIDs(t *testing.T) {
	var output bytes.Buffer
	captureLogs(t, &output)
	s := newTestStore(t)
	now := time.Now().UTC()
	s.now = func() time.Time { return now }
	created := mustCreate(t, s, testOwner, "run-1", testPlan)
	if _, _, err := s.create(testOwner, "run-1", testPlan); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= maxAttempts; i++ {
		if err := s.finish(mustClaim(t, s), Outcome{Status: attemptFailed, Message: "下游暂不可用"}); err != nil {
			t.Fatal(err)
		}
		now = now.Add(RetryBackoff(i))
	}

	lines := logLines(t, &output)
	want := []struct{ status, level string }{
		{"queued", "INFO"},
		{"running", "INFO"}, {"retry_wait", "WARN"},
		{"running", "INFO"}, {"retry_wait", "WARN"},
		{"running", "INFO"}, {"dead_letter", "ERROR"},
	}
	if len(lines) != len(want) {
		t.Fatalf("每次状态变化写一行，重放不写，预期 %d 行，实际 %d 行", len(want), len(lines))
	}
	for i, line := range lines {
		if _, err := time.Parse(logTimeLayout, fmt.Sprint(line["time"])); err != nil {
			t.Fatalf("时间应是精确到毫秒的 UTC，实际 %v", line["time"])
		}
		if line["status"] != want[i].status || line["level"] != want[i].level || line["seq"] != float64(i+1) {
			t.Fatalf("第 %d 行应为 %+v，实际 %v", i+1, want[i], line)
		}
		if line["runId"] != "run-1" || line["jobId"] != created.ID || line["traceId"] != testPlan.TraceID ||
			line["executionId"] != created.Executions[0].ID {
			t.Fatalf("第 %d 行缺少关联编号: %v", i+1, line)
		}
		if attempt, found := line["attempt"]; found != (i > 0) || found && attempt != float64((i+1)/2) {
			t.Fatalf("第 %d 行的尝试号不对: %v", i+1, line)
		}
	}
	if strings.Contains(output.String(), testPlan.Title) || strings.Contains(output.String(), testPlan.Description) {
		t.Fatal("日志不应包含用户填写的标题和说明")
	}
}

// post 按 testOwner 的身份发一次写请求。
func post(t *testing.T, s *store, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	identity, err := json.Marshal(edgeContext{
		RequestID: "request-1", RunID: "run-1", TenantID: "tenant-1", SubjectID: "operator-1",
		Scopes: []string{"runs:read", "runs:write"},
	})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	request.Header.Set("x-task-token", "internal-test")
	request.Header.Set("x-edge-context", base64.RawURLEncoding.EncodeToString(identity))
	response := httptest.NewRecorder()
	newHandler(s, "internal-test").ServeHTTP(response, request)
	return response
}

func TestFailedPersistenceIsReportedWithoutClaimingATransition(t *testing.T) {
	var output bytes.Buffer
	captureLogs(t, &output)
	s := newTestStore(t)
	s.path = filepath.Join(t.TempDir(), "missing", "tasks.json")

	response := post(t, s, "/v1/jobs", createBody)
	if response.Code != 503 || strings.Contains(response.Body.String(), "missing") {
		t.Fatalf("保存失败应返回 503，且不带内部路径，实际 %d %s", response.Code, response.Body)
	}
	lines := logLines(t, &output)
	if len(lines) != 1 || lines[0]["level"] != "ERROR" || lines[0]["runId"] != "run-1" || lines[0]["requestId"] != "request-1" {
		t.Fatalf("应只有一行带请求和运行编号的错误，实际 %v", lines)
	}
}

func TestFailedPersistenceIsLoggedWithTheTraceID(t *testing.T) {
	const workspace = `{"workspaceId":"workspace-1"}`
	for _, tt := range []struct {
		name, path, body string
		traceID          any
	}{
		{"create", "/v1/jobs", strings.Replace(createBody, "run-1", "run-2", 1), "0123456789abcdef0123456789abcdef"},
		{"cancel", "/v1/jobs/run-1/cancel", workspace, testPlan.TraceID},
		{"cancel-before-arrival", "/v1/jobs/run-2/cancel-dispatch", workspace, nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			s := newTestStore(t)
			mustCreate(t, s, testOwner, "run-1", testPlan)
			s.path = filepath.Join(t.TempDir(), "missing", "tasks.json")
			var output bytes.Buffer
			captureLogs(t, &output)
			if response := post(t, s, tt.path, tt.body); response.Code != 503 {
				t.Fatalf("保存失败应返回 503，实际 %d %s", response.Code, response.Body)
			}
			line := logLines(t, &output)[0]
			if line["msg"] != "任务库操作失败" || line["traceId"] != tt.traceID {
				t.Fatalf("保存失败的日志应带追踪 ID %v，实际 %v", tt.traceID, line)
			}
		})
	}
}

// blockedWriter 收到日志就卡住，release 关闭后放行。
// 用例结束后标准库 log 的输出仍然指向它，后面的日志还会写进来，所以通知时不能等人接收。
type blockedWriter struct {
	entered, release chan struct{}
}

func (w blockedWriter) Write(p []byte) (int, error) {
	select {
	case w.entered <- struct{}{}:
	default:
	}
	<-w.release
	return len(p), nil
}

func TestStuckLogOutputDoesNotHoldTheStoreLock(t *testing.T) {
	w := blockedWriter{make(chan struct{}, 1), make(chan struct{})}
	captureLogs(t, w)
	s := newTestStore(t)
	created := make(chan error, 1)
	go func() {
		_, _, err := s.create(testOwner, "run-1", testPlan)
		created <- err
	}()
	<-w.entered

	queried := make(chan error, 1)
	go func() {
		_, err := s.get(testOwner, "run-1")
		queried <- err
	}()
	select {
	case err := <-queried:
		if err != nil {
			t.Error(err)
		}
	case <-time.After(3 * time.Second):
		t.Error("日志写不出去时，查询也被挡住了")
	}
	close(w.release)
	if err := <-created; err != nil {
		t.Fatal(err)
	}
}

func TestPanicIsLoggedWithTheAttempt(t *testing.T) {
	var output bytes.Buffer
	captureLogs(t, &output)
	work := Work{RunID: "run-1", JobID: "job-1", ExecutionID: "exec-1", TraceID: testPlan.TraceID, Attempt: 2}
	executeAttempt(context.Background(), func(context.Context, Work) Outcome { panic("测试用的异常") }, work)
	line := logLines(t, &output)[0]
	if line["reason"] != "测试用的异常" || line["runId"] != "run-1" || line["traceId"] != testPlan.TraceID || line["attempt"] != 2.0 {
		t.Fatalf("panic 的日志应带着这次尝试的编号，实际 %v", line)
	}
}
