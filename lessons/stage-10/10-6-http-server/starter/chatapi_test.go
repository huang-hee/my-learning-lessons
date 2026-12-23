package chatapi

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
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
