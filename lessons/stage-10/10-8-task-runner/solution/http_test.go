package runner

import (
	"bufio"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// region test-events

// openEvents 打开事件流，返回收到的 id。流关闭或者超过 1 秒，channel 就关闭。
func openEvents(t *testing.T, server *httptest.Server, id, lastEventID string) (int, <-chan string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	t.Cleanup(cancel)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/v1/jobs/"+id+"/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	if lastEventID != "" {
		req.Header.Set("Last-Event-ID", lastEventID)
	}
	res, err := server.Client().Do(req)
	if err != nil {
		t.Fatalf("打开事件流失败：%v", err)
	}
	t.Cleanup(func() { _ = res.Body.Close() })
	ids := make(chan string, 16)
	go func() {
		defer close(ids)
		for lines := bufio.NewScanner(res.Body); lines.Scan(); {
			if id, ok := strings.CutPrefix(lines.Text(), "id: "); ok {
				ids <- id
			}
		}
	}()
	return res.StatusCode, ids
}

// endregion test-events

func TestEvents(t *testing.T) {
	release := make(chan struct{})
	r := newTestRunner(t, 1, func(context.Context, Work) Outcome {
		<-release
		return Outcome{Status: AttemptSucceeded}
	})
	server := httptest.NewServer(NewHandler(r))
	t.Cleanup(server.Close)
	job := submit(t, r, "周报")
	waitStatus(t, r, job.ID, StatusRunning)

	for _, tc := range []struct {
		name, id, lastEventID string
		status                int
		first                 string // 任务还在执行时，第一个收到的事件
	}{
		{"从头开始", job.ID, "", http.StatusOK, "1"},
		{"断线重连", job.ID, "1", http.StatusOK, "2"},
		{"没有这个任务", "none", "", http.StatusNotFound, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			status, ids := openEvents(t, server, tc.id, tc.lastEventID)
			if status != tc.status {
				t.Errorf("状态码是 %d，期望 %d", status, tc.status)
			}
			if first := <-ids; first != tc.first {
				t.Errorf("先收到事件 %q，期望 %q", first, tc.first)
			}
		})
	}

	if t.Failed() {
		close(release)
		return
	}
	_, ids := openEvents(t, server, job.ID, "2")
	close(release)
	var got []string
	for id := range ids {
		got = append(got, id)
	}
	if len(got) != 1 || got[0] != "3" {
		t.Errorf("任务结束时收到 %v，期望只有 3，然后流关闭", got)
	}
}
