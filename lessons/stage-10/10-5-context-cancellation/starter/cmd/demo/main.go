// 命令 demo 在本机起一个资料服务，用五种情况运行你写的抓取器。
package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"

	fetcher "lesson/10-5-context-cancellation"
)

var start time.Time

// logf 打印一行，前面是这一幕开始了多久。
func logf(format string, args ...any) {
	fmt.Printf("  [%.1fs] %s\n", time.Since(start).Seconds(), fmt.Sprintf(format, args...))
}

// region source
// source 是假的资料服务：/policy/300ms 表示要算 300 毫秒才有结果。
func source(w http.ResponseWriter, r *http.Request) {
	_, cost, _ := strings.Cut(r.URL.Path[1:], "/")
	delay, err := time.ParseDuration(cost)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	select {
	case <-time.After(delay):
		fmt.Fprintf(w, "%s 的内容", r.URL.Path)
	case <-r.Context().Done():
		logf("服务端：%s 的调用方走了，不算了", r.URL.Path)
	}
}

// endregion source

// region save
// save 假装要花一点时间写数据库。ctx 已经取消时，真实的数据库驱动同样会直接返回错误。
func save(ctx context.Context, record fetcher.Record) error {
	select {
	case <-time.After(20 * time.Millisecond):
	case <-ctx.Done():
		return ctx.Err()
	}
	logf("记录：请求 %s，抓到 %d 个，错误：%v", fetcher.RequestID(ctx), record.Pages, record.Err)
	return nil
}

// endregion save

func main() {
	server := httptest.NewServer(http.HandlerFunc(source))
	defer server.Close()
	fetch := func(ctx context.Context, path string) (string, error) {
		return fetcher.Get(ctx, server.URL+path)
	}

	// region scenes
	run := func(title, id string, timeout, stopAt time.Duration, paths ...string) {
		fmt.Println(title)
		start = time.Now()
		ctx, cancel := context.WithTimeout(fetcher.WithRequestID(context.Background(), id), timeout)
		defer cancel()
		if stopAt > 0 {
			time.AfterFunc(stopAt, cancel)
		}
		each := fetcher.LimitEach(fetch, 800*time.Millisecond)
		pages, err := fetcher.FetchAndRecord(ctx, paths, 3, each, save)
		switch {
		case err == nil:
			logf("得到 %d 份资料", len(pages))
		case errors.Is(err, fetcher.ErrTooSlow):
			logf("有一个资料源太慢：%v", err)
		case errors.Is(err, context.DeadlineExceeded):
			logf("整批到时间了：%v", err)
		case errors.Is(err, context.Canceled):
			logf("用户停止了：%v", err)
		default:
			logf("失败：%v", err)
		}
	}

	run("① 都正常", "r1", 2*time.Second, 0, "/policy/300ms", "/notes/100ms", "/web/200ms")
	run("② 有一个太慢", "r2", 2*time.Second, 0, "/policy/5s", "/notes/100ms", "/web/200ms")
	run("③ 有一个出错，其余的不用等了", "r3", 2*time.Second, 0, "/policy/700ms", "/notes/坏了", "/web/600ms")
	run("④ 整批只给 0.5 秒", "r4", 500*time.Millisecond, 0, "/policy/700ms", "/notes/600ms")
	run("⑤ 0.2 秒时用户点了停止", "r5", 2*time.Second, 200*time.Millisecond, "/policy/700ms", "/notes/600ms")
	// endregion scenes
}
