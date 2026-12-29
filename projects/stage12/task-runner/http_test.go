package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

const createBody = `{"workspaceId":"workspace-1","runId":"run-1","traceId":"0123456789abcdef0123456789abcdef","title":"上海住宿超标复核","description":"请补充说明","scenario":"normal"}`

func TestJobHTTPGuardsAndStatusCodes(t *testing.T) {
	handler := newHandler(newTestStore(t), "internal-test")
	write := edgeContext{
		RequestID: "request-1", TenantID: testOwner.TenantID, SubjectID: testOwner.SubjectID,
		Scopes: []string{"runs:read", "runs:write"},
	}
	read := write
	read.Scopes = []string{"runs:read"}
	otherTenant := read
	otherTenant.TenantID = "tenant-2"
	otherSubject := read
	otherSubject.SubjectID = "operator-2"

	tests := []struct {
		name, method, path, body, token, key string
		context                              edgeContext
		want                                 int
		code                                 string
	}{
		{name: "health", method: "GET", path: "/healthz", want: 200},
		{name: "missing-token", method: "POST", path: "/v1/jobs", body: createBody, context: write, want: 401, code: "unauthorized"},
		{name: "malformed-context", method: "GET", path: "/v1/jobs/run-1?workspaceId=workspace-1", token: "internal-test", want: 401, code: "unauthorized"},
		{name: "read-only-cannot-create", method: "POST", path: "/v1/jobs", body: createBody, token: "internal-test", context: read, want: 403, code: "forbidden"},
		{name: "create", method: "POST", path: "/v1/jobs", body: createBody, token: "internal-test", context: write, want: 201},
		{name: "same-arguments-replay", method: "POST", path: "/v1/jobs", body: createBody, token: "internal-test", context: write, want: 200},
		{name: "changed-arguments-conflict", method: "POST", path: "/v1/jobs", body: strings.Replace(createBody, "normal", "slow", 1), token: "internal-test", context: write, want: 409, code: "idempotency_conflict"},
		{name: "get", method: "GET", path: "/v1/jobs/run-1?workspaceId=workspace-1", token: "internal-test", context: read, want: 200},
		{name: "other-tenant", method: "GET", path: "/v1/jobs/run-1?workspaceId=workspace-1", token: "internal-test", context: otherTenant, want: 404, code: "not_found"},
		{name: "other-subject", method: "GET", path: "/v1/jobs/run-1?workspaceId=workspace-1", token: "internal-test", context: otherSubject, want: 404, code: "not_found"},
		{name: "other-workspace", method: "GET", path: "/v1/jobs/run-1?workspaceId=workspace-2", token: "internal-test", context: read, want: 404, code: "not_found"},
		{name: "duplicate-json-field", method: "POST", path: "/v1/jobs/run-1/cancel", body: `{"workspaceId":"workspace-1","workspaceId":"workspace-2"}`, token: "internal-test", context: write, want: 400, code: "invalid_request"},
		{name: "oversized-body", method: "POST", path: "/v1/jobs", body: strings.Repeat(" ", maxBodyBytes+1), token: "internal-test", context: write, want: 413, code: "invalid_request"},
		{name: "retry-without-key", method: "POST", path: "/v1/jobs/run-1/retry", body: `{"workspaceId":"workspace-1","executionId":"exec-1"}`, token: "internal-test", context: write, want: 400, code: "invalid_request"},
		{name: "queued-retry-conflict", method: "POST", path: "/v1/jobs/run-1/retry", body: `{"workspaceId":"workspace-1","executionId":"exec-1"}`, token: "internal-test", context: write, key: strings.Repeat("a", 127) + " " + strings.Repeat("b", 127), want: 409, code: "invalid_request"},
		{name: "read-only-cannot-cancel", method: "POST", path: "/v1/jobs/run-1/cancel", body: `{"workspaceId":"workspace-1"}`, token: "internal-test", context: read, want: 403, code: "forbidden"},
		{name: "cancel", method: "POST", path: "/v1/jobs/run-1/cancel", body: `{"workspaceId":"workspace-1"}`, token: "internal-test", context: write, want: 200},
		{name: "replay-cancel", method: "POST", path: "/v1/jobs/run-1/cancel", body: `{"workspaceId":"workspace-1"}`, token: "internal-test", context: write, want: 200},
		{name: "read-only-cannot-cancel-dispatch", method: "POST", path: "/v1/jobs/run-missing/cancel-dispatch", body: `{"workspaceId":"workspace-1"}`, token: "internal-test", context: read, want: 403, code: "forbidden"},
		{name: "cancel-missing-job", method: "POST", path: "/v1/jobs/run-missing/cancel", body: `{"workspaceId":"workspace-1"}`, token: "internal-test", context: write, want: 404, code: "not_found"},
		{name: "cancel-before-arrival", method: "POST", path: "/v1/jobs/run-missing/cancel-dispatch", body: `{"workspaceId":"workspace-1"}`, token: "internal-test", context: write, want: 204},
		{name: "late-create", method: "POST", path: "/v1/jobs", body: strings.Replace(createBody, "run-1", "run-missing", 1), token: "internal-test", context: write, want: 409, code: "invalid_request"},
	}
	var first job
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.path, strings.NewReader(tt.body))
			req.Header.Set("x-task-token", tt.token)
			encoded, err := json.Marshal(tt.context)
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("x-edge-context", base64.RawURLEncoding.EncodeToString(encoded))
			if tt.key != "" {
				req.Header.Set("Idempotency-Key", tt.key)
			}
			out := httptest.NewRecorder()
			handler.ServeHTTP(out, req)
			if out.Code != tt.want {
				t.Fatalf("预期 HTTP %d，实际 %d，响应 %s", tt.want, out.Code, out.Body.String())
			}
			if tt.want == 204 && out.Body.Len() != 0 {
				t.Fatalf("未接单时取消响应不应包含任务: %s", out.Body.String())
			}
			if tt.code != "" {
				var envelope struct{ Error apiError }
				if err := json.Unmarshal(out.Body.Bytes(), &envelope); err != nil || envelope.Error.Code != tt.code ||
					envelope.Error.RequestID == "" {
					t.Fatalf("预期错误 %q 且带请求 ID，实际 %s", tt.code, out.Body.String())
				}
			}
			if tt.name == "create" || tt.name == "same-arguments-replay" || tt.name == "get" ||
				tt.name == "cancel" || tt.name == "replay-cancel" {
				var envelope struct{ Job job }
				if err := json.Unmarshal(out.Body.Bytes(), &envelope); err != nil {
					t.Fatal(err)
				}
				j := envelope.Job
				if tt.name == "create" {
					first = j
				}
				if j.ID == "" || j.ID != first.ID || j.WorkspaceID != "workspace-1" || j.TraceID != testPlan.TraceID ||
					j.TicketID != nil || len(j.Executions) != 1 || j.Executions[0].Attempts == nil {
					t.Fatalf("无效任务响应: %s", out.Body.String())
				}
				if tt.name == "replay-cancel" && (j.Status != statusCancelled || len(j.Events) != 2) {
					t.Fatalf("重放取消不得新增事件: %s", out.Body.String())
				}
			}
			if out.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("任务响应应禁用 HTTP 缓存")
			}
		})
	}
}

func TestJobHTTPPreservesApprovedUnicode(t *testing.T) {
	owner := scope{strings.Repeat("租", 128), strings.Repeat("人", 128), testOwner.WorkspaceID}
	identity := edgeContext{
		RequestID: "request-1", TenantID: owner.TenantID, SubjectID: owner.SubjectID,
		Scopes: []string{"runs:read", "runs:write"},
	}
	encoded, err := json.Marshal(identity)
	if err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		encodedTitle, storedTitle string
		status                    int
	}{
		{`\u0085`, "\u0085", 201},
		{`\uFFFD\uD83D\uDE00`, "\uFFFD😀", 201},
		{`\uFEFF标题`, "", 400},
		{`标题 `, "", 400},
		{`\uD800`, "", 400},
		{`\uDC00`, "", 400},
		{`\uD800\uD800`, "", 400},
	} {
		t.Run(tt.encodedTitle, func(t *testing.T) {
			s := newTestStore(t)
			body := strings.Replace(createBody, "上海住宿超标复核", tt.encodedTitle, 1)
			req := httptest.NewRequest("POST", "/v1/jobs", strings.NewReader(body))
			req.Header.Set("x-task-token", "internal-test")
			req.Header.Set("x-edge-context", base64.RawURLEncoding.EncodeToString(encoded))
			out := httptest.NewRecorder()
			newHandler(s, "internal-test").ServeHTTP(out, req)
			if out.Code != tt.status {
				t.Fatalf("预期 HTTP %d，实际 %d，响应 %s", tt.status, out.Code, out.Body.String())
			}
			if tt.status == 201 && s.records[jobKey{owner, "run-1"}].Plan.Title != tt.storedTitle {
				t.Fatalf("没有原样持久化已批准的标题 %q", tt.storedTitle)
			}
		})
	}
}
