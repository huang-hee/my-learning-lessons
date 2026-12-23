package fetcher

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func TestGetReadsBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("差旅制度"))
	}))
	defer server.Close()

	body, err := Get(context.Background(), server.URL)
	if err != nil || body != "差旅制度" {
		t.Errorf("得到 %q, %v", body, err)
	}
}

// region test-get
func TestGetStops(t *testing.T) {
	left := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done(): // 调用方断开了
			close(left)
		case <-time.After(3 * time.Second):
		}
	}))
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(50*time.Millisecond, cancel)
	if _, err := Get(ctx, server.URL); !errors.Is(err, context.Canceled) {
		t.Errorf("取消后返回 %v", err)
	}
	select {
	case <-left:
	case <-time.After(time.Second):
		t.Error("过了 1 秒，服务端还在处理")
	}
}

// endregion test-get

// region test-limit
// untilDone 一直等到 ctx 取消。
func untilDone(ctx context.Context, _ string) (string, error) {
	<-ctx.Done()
	return "", ctx.Err()
}

func TestLimitEachTellsWhoStopped(t *testing.T) {
	_, err := LimitEach(untilDone, 10*time.Millisecond)(context.Background(), "/a")
	if !errors.Is(err, ErrTooSlow) {
		t.Errorf("自己的限时先到，返回 %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()
	_, err = LimitEach(untilDone, time.Minute)(ctx, "/a")
	if errors.Is(err, ErrTooSlow) || !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("外层先到期，返回 %v", err)
	}
}

// endregion test-limit

// region test-all
func TestFetchAllStopsTheOthers(t *testing.T) {
	broken := errors.New("连接被重置")
	fetch := func(ctx context.Context, url string) (string, error) {
		if url == "/bad" {
			return "", broken
		}
		return untilDone(ctx, url)
	}

	// 5 秒只是保险：没有取消其余抓取时，测试不会一直卡着
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := FetchAll(ctx, []string{"/a", "/b", "/bad"}, 3, fetch); !errors.Is(err, broken) {
		t.Errorf("得到 %v，期望 %v", err, broken)
	}
}

// endregion test-all

// region test-record
func TestFetchAndRecordAfterCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(WithRequestID(context.Background(), "r1"))
	cancel()
	saved := false
	save := func(ctx context.Context, record Record) error {
		saved = true
		_, limited := ctx.Deadline()
		if ctx.Err() != nil || !limited || RequestID(ctx) != "r1" {
			t.Errorf("保存用的 ctx：错误 %v，有时限 %v，请求 ID %q", ctx.Err(), limited, RequestID(ctx))
		}
		return ctx.Err()
	}
	if _, err := FetchAndRecord(ctx, []string{"/a"}, 1, untilDone, save); !errors.Is(err, context.Canceled) {
		t.Errorf("得到 %v，期望 %v", err, context.Canceled)
	}
	if !saved {
		t.Error("没有保存记录")
	}
}

// endregion test-record
