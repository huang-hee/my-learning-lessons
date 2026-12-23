package chatapi

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func newTestServer(model Model) *http.Server {
	return NewServer(Config{
		Model:         model,
		Logger:        slog.New(slog.NewTextHandler(io.Discard, nil)),
		MaxBody:       1000,
		Heartbeat:     time.Minute,
		HeaderTimeout: time.Second,
		ReadTimeout:   time.Second,
		EventTimeout:  time.Second,
	})
}

func TestHealthz(t *testing.T) {
	w := httptest.NewRecorder()
	newTestServer(nil).Handler.ServeHTTP(w, httptest.NewRequest("GET", "/healthz", nil))
	if w.Code != 200 {
		t.Errorf("状态码是 %d", w.Code)
	}
}

// region test-body
const question = `{"messages":[{"role":"user","content":"报销"}]}`

func TestChatRejectsBadBody(t *testing.T) {
	handler := newTestServer(nil).Handler
	for body, want := range map[string]int{
		`{"messages":`:      400,
		`{"message":[]}`:    400, // 少写了 s
		`{"messages":[]}`:   400,
		question + question: 400,
		`{"messages":"` + strings.Repeat("长", 1000) + `"}`: 413,
	} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("POST", "/api/chat", strings.NewReader(body)))
		if w.Code != want {
			t.Errorf("%.40s 得到 %d，期望 %d", body, w.Code, want)
		}
		if answer := w.Body.String(); strings.Contains(answer, "json:") {
			t.Errorf("%.40s 的响应里有解码器的错误原文：%s", body, answer)
		}
	}
}

// endregion test-body

// region test-middleware
func TestRequestIDReachesHandler(t *testing.T) {
	var seen string
	handler := withRequestID(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { seen = RequestID(r.Context()) }))
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("X-Request-ID", "web-42")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if got := w.Header().Get("X-Request-ID"); got != "web-42" || seen != "web-42" {
		t.Errorf("响应头是 %q，处理函数看到 %q", got, seen)
	}
}

func TestPanicBecomes500(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := logAndRecover(logger, http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic("数组越界") }))
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest("GET", "/", nil))
	if w.Code != 500 || !strings.Contains(w.Body.String(), "internal_error") {
		t.Errorf("得到 %d %s", w.Code, w.Body)
	}
}

// endregion test-middleware
