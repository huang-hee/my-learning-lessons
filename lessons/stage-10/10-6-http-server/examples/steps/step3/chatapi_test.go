package chatapi

import (
	"bufio"
	"context"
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

// region script
// script 是测试用的模型：测试往 channel 里放什么，它就给出什么。
type script chan Piece

func (s script) Stream(context.Context, []Message) <-chan Piece { return s }

// endregion script

// region test-stream
func TestChatSendsEachPieceAtOnce(t *testing.T) {
	model := make(script)
	server := httptest.NewServer(newTestServer(model).Handler)
	defer server.Close()

	go func() { model <- Piece{Text: "你好"} }() // 只给一片，先不关闭
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", server.URL+"/api/chat", strings.NewReader(question))
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	lines := bufio.NewScanner(resp.Body)
	for _, want := range []string{"event: delta", `data: {"text":"你好"}`} {
		if !lines.Scan() || lines.Text() != want {
			t.Fatalf("读到 %q（%v），期望 %q", lines.Text(), lines.Err(), want)
		}
	}
	close(model)
	rest, err := io.ReadAll(resp.Body)
	if err != nil || !strings.Contains(string(rest), "event: done") {
		t.Errorf("剩下的是 %q（%v），期望有 done", rest, err)
	}
}

// endregion test-stream
