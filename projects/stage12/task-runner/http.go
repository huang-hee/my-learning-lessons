package main

import (
	"bytes"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const maxBodyBytes = 16 * 1024

var (
	idPattern    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
	tracePattern = regexp.MustCompile(`^[a-f0-9]{32}$`)
	keyPattern   = regexp.MustCompile(`^[ -~]{1,255}$`)
)

type edgeContext struct {
	RequestID string   `json:"requestId"`
	RunID     string   `json:"runId"`
	TenantID  string   `json:"tenantId"`
	SubjectID string   `json:"subjectId"`
	Scopes    []string `json:"scopes"`
}

type apiError struct {
	status    int
	cause     error
	traceID   string
	Code      string            `json:"code"`
	Message   string            `json:"message"`
	RequestID string            `json:"requestId"`
	Retryable bool              `json:"retryable"`
	Details   map[string]string `json:"details,omitempty"`
}

func invalid(field string) *apiError {
	return &apiError{
		status: 400, Code: "invalid_request", Message: "参数 " + field + " 无效",
		Details: map[string]string{"field": field},
	}
}

func forbidden() *apiError {
	return &apiError{status: 403, Code: "forbidden", Message: "当前身份缺少操作权限"}
}

func notFound() *apiError {
	return &apiError{status: 404, Code: "not_found", Message: "资源不存在"}
}

func storeError(err error) *apiError {
	switch {
	case errors.Is(err, errNotFound):
		return notFound()
	case errors.Is(err, errKeyConflict):
		return &apiError{status: 409, Code: "idempotency_conflict", Message: err.Error()}
	case errors.Is(err, errStateConflict), errors.Is(err, errExecutionLimit), errors.Is(err, errDispatchClosed):
		return &apiError{status: 409, Code: "invalid_request", Message: err.Error()}
	case errors.Is(err, errQueueFull):
		return &apiError{status: 429, Code: "rate_limited", Message: err.Error(), Retryable: true}
	case errors.Is(err, errHistoryFull):
		return &apiError{status: 429, Code: "rate_limited", Message: err.Error()}
	default:
		return &apiError{cause: err, status: 503, Code: "upstream_unavailable", Message: "任务服务暂不可用", Retryable: true}
	}
}

// withTrace 记下任务的追踪 ID，只用于日志。
func (e *apiError) withTrace(id string) *apiError {
	e.traceID = id
	return e
}

func readContext(r *http.Request, token string) (edgeContext, bool) {
	tokens := r.Header.Values("x-task-token")
	contexts := r.Header.Values("x-edge-context")
	var identity edgeContext
	if len(tokens) != 1 || len(contexts) != 1 ||
		subtle.ConstantTimeCompare([]byte(tokens[0]), []byte(token)) != 1 {
		return identity, false
	}
	encoded := contexts[0]
	raw, err := base64.RawURLEncoding.Strict().DecodeString(encoded)
	if err != nil || !utf8.Valid(raw) || base64.RawURLEncoding.EncodeToString(raw) != encoded ||
		json.Unmarshal(raw, &identity) != nil || identity.Scopes == nil ||
		!validContextValue(identity.RequestID) || !validContextValue(identity.TenantID) ||
		!validContextValue(identity.SubjectID) {
		return edgeContext{}, false
	}
	for _, value := range identity.Scopes {
		if !validContextValue(value) {
			return edgeContext{}, false
		}
	}
	return identity, true
}

func validContextValue(s string) bool {
	return strings.TrimFunc(s, jsSpace) != ""
}

func jsSpace(r rune) bool {
	return unicode.Is(unicode.Zs, r) || r >= '\t' && r <= '\r' ||
		r == '\u2028' || r == '\u2029' || r == '\uFEFF'
}

// encoding/json 会替换孤立代理项。JSON 已通过语法检查，此处核对转义对。
func pairedSurrogates(raw []byte) bool {
	for i := 1; i < len(raw)-1; i++ {
		if raw[i] != '\\' {
			continue
		}
		i++
		if raw[i] != 'u' {
			continue
		}
		unit, _ := strconv.ParseUint(string(raw[i+1:i+5]), 16, 16)
		i += 4
		if unit >= 0xDC00 && unit <= 0xDFFF {
			return false
		}
		if unit >= 0xD800 && unit <= 0xDBFF {
			if i+6 >= len(raw)-1 || raw[i+1] != '\\' || raw[i+2] != 'u' {
				return false
			}
			low, _ := strconv.ParseUint(string(raw[i+3:i+7]), 16, 16)
			if low < 0xDC00 || low > 0xDFFF {
				return false
			}
			i += 6
		}
	}
	return true
}

func readFields(w http.ResponseWriter, r *http.Request, fields ...string) (map[string]string, *apiError) {
	body := http.MaxBytesReader(w, r.Body, maxBodyBytes)
	defer body.Close()
	raw, err := io.ReadAll(body)
	var sizeErr *http.MaxBytesError
	if errors.As(err, &sizeErr) {
		return nil, &apiError{status: 413, Code: "invalid_request", Message: "请求体超过大小限制"}
	}
	if err != nil || !utf8.Valid(raw) {
		return nil, invalid("body")
	}

	decoder := json.NewDecoder(bytes.NewReader(raw))
	start, err := decoder.Token()
	if err != nil || start != json.Delim('{') {
		return nil, invalid("body")
	}
	result := make(map[string]string, len(fields))
	for decoder.More() {
		field, err := decoder.Token()
		name, ok := field.(string)
		if err != nil || !ok || !slices.Contains(fields, name) {
			return nil, invalid("body")
		}
		if _, exists := result[name]; exists {
			return nil, invalid("body")
		}
		var rawValue json.RawMessage
		var value string
		if decoder.Decode(&rawValue) != nil || rawValue[0] != '"' || json.Unmarshal(rawValue, &value) != nil ||
			(strings.ContainsRune(value, utf8.RuneError) && !pairedSurrogates(rawValue)) {
			return nil, invalid(name)
		}
		result[name] = value
	}
	if _, err := decoder.Token(); err != nil {
		return nil, invalid("body")
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) || len(result) != len(fields) {
		return nil, invalid("body")
	}
	return result, nil
}

func validatePlan(fields map[string]string) (plan, *apiError) {
	request := plan{
		TraceID: fields["traceId"], Title: fields["title"],
		Description: fields["description"], Scenario: Scenario(fields["scenario"]),
	}
	if !tracePattern.MatchString(request.TraceID) || request.TraceID == strings.Repeat("0", 32) {
		return plan{}, invalid("traceId")
	}
	if count := utf8.RuneCountInString(request.Title); count < 1 || count > 80 || strings.TrimFunc(request.Title, jsSpace) != request.Title {
		return plan{}, invalid("title")
	}
	if count := utf8.RuneCountInString(request.Description); count < 1 || count > 500 || strings.TrimFunc(request.Description, jsSpace) != request.Description {
		return plan{}, invalid("description")
	}
	switch request.Scenario {
	case scenarioNormal, scenarioTimeoutOnce, scenarioAlwaysFail, scenarioSlow:
		return request, nil
	}
	return plan{}, invalid("scenario")
}

func validateWorkspace(r *http.Request) (string, *apiError) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query) != 1 {
		return "", invalid("query")
	}
	ids := query["workspaceId"]
	if len(ids) != 1 || !idPattern.MatchString(ids[0]) {
		return "", invalid("workspaceId")
	}
	return ids[0], nil
}

func dispatch(s *store, identity edgeContext, w http.ResponseWriter, r *http.Request) (int, job, *apiError) {
	if !slices.Contains(identity.Scopes, "runs:read") ||
		(r.Method == http.MethodPost && !slices.Contains(identity.Scopes, "runs:write")) {
		return 0, job{}, forbidden()
	}
	owner := scope{TenantID: identity.TenantID, SubjectID: identity.SubjectID}
	path := r.URL.EscapedPath()
	if path == "/v1/jobs" && r.Method == http.MethodPost {
		if r.URL.RawQuery != "" {
			return 0, job{}, invalid("query")
		}
		fields, err := readFields(w, r, "workspaceId", "runId", "traceId", "title", "description", "scenario")
		if err != nil {
			return 0, job{}, err
		}
		for _, name := range []string{"workspaceId", "runId"} {
			if !idPattern.MatchString(fields[name]) {
				return 0, job{}, invalid(name)
			}
		}
		owner.WorkspaceID = fields["workspaceId"]
		request, err := validatePlan(fields)
		if err != nil {
			return 0, job{}, err
		}
		result, created, storeErr := s.create(owner, fields["runId"], request)
		if storeErr != nil {
			return 0, job{}, storeError(storeErr).withTrace(request.TraceID)
		}
		if created {
			return 201, result, nil
		}
		return 200, result, nil
	}

	rest, found := strings.CutPrefix(path, "/v1/jobs/")
	runID, action, actionFound := strings.Cut(rest, "/")
	if !found || !idPattern.MatchString(runID) {
		return 0, job{}, notFound()
	}
	if r.Method == http.MethodGet && !actionFound {
		workspace, err := validateWorkspace(r)
		if err != nil {
			return 0, job{}, err
		}
		owner.WorkspaceID = workspace
		result, storeErr := s.get(owner, runID)
		if storeErr != nil {
			return 0, job{}, storeError(storeErr)
		}
		return 200, result, nil
	}
	if r.Method != http.MethodPost || (action != "cancel" && action != "cancel-dispatch" && action != "retry") {
		return 0, job{}, notFound()
	}
	if r.URL.RawQuery != "" {
		return 0, job{}, invalid("query")
	}
	names := []string{"workspaceId"}
	if action == "retry" {
		names = append(names, "executionId")
	}
	fields, err := readFields(w, r, names...)
	if err != nil {
		return 0, job{}, err
	}
	for _, name := range names {
		if !idPattern.MatchString(fields[name]) {
			return 0, job{}, invalid(name)
		}
	}
	owner.WorkspaceID = fields["workspaceId"]
	var result job
	var storeErr error
	if action == "cancel" || action == "cancel-dispatch" {
		result, storeErr = s.cancel(owner, runID, action == "cancel-dispatch")
	} else {
		keys := r.Header.Values("Idempotency-Key")
		if len(keys) != 1 || !keyPattern.MatchString(keys[0]) || strings.TrimSpace(keys[0]) == "" {
			return 0, job{}, invalid("Idempotency-Key")
		}
		result, storeErr = s.retry(owner, runID, fields["executionId"], keys[0])
	}
	if storeErr != nil {
		// 没有保存成功时原任务不变，追踪 ID 从它读。Go 还没收到的派发没有任务，也就没有追踪 ID。
		current, _ := s.get(owner, runID)
		return 0, job{}, storeError(storeErr).withTrace(current.TraceID)
	}
	if result.ID == "" {
		return http.StatusNoContent, job{}, nil
	}
	return 200, result, nil
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func newHandler(s *store, token string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.EscapedPath() == "/healthz" && r.URL.RawQuery == "" {
			writeJSON(w, 200, map[string]bool{"ok": true})
			return
		}
		identity, authorized := readContext(r, token)
		if !authorized {
			writeJSON(w, 401, map[string]*apiError{"error": {
				Code: "unauthorized", Message: "缺少有效的任务服务凭据或 Edge 上下文", RequestID: "unknown",
			}})
			return
		}
		status, result, err := dispatch(s, identity, w, r)
		if err != nil {
			err.RequestID = identity.RequestID
			if err.cause != nil {
				attrs := []any{"requestId", identity.RequestID, "runId", identity.RunID, "reason", err.cause.Error()}
				if err.traceID != "" {
					attrs = append(attrs, "traceId", err.traceID)
				}
				slog.Error("任务库操作失败", attrs...)
			}
			writeJSON(w, err.status, map[string]*apiError{"error": err})
			return
		}
		if status == http.StatusNoContent {
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(status)
			return
		}
		writeJSON(w, status, map[string]job{"job": result})
	})
}
