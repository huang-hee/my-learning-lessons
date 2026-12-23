// why 对照两种叫停的办法：只通知自己这一层，和一直通知到对方。
package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"time"
)

var start = time.Now()

func logf(format string, args ...any) {
	fmt.Printf("  [%.2fs] %s\n", time.Since(start).Seconds(), fmt.Sprintf(format, args...))
}

// region server
// search 分五步检索，每步 100 毫秒，每步之前看一眼调用方还在不在。
func search(w http.ResponseWriter, r *http.Request) {
	for step := 1; step <= 5; step++ {
		select {
		case <-time.After(100 * time.Millisecond):
		case <-r.Context().Done():
			logf("服务端：调用方走了，停在第 %d 步", step)
			return
		}
	}
	logf("服务端：五步都做完了")
	fmt.Fprint(w, "检索结果")
}

// endregion server

// region stop
// 10.4 的办法：开始之前看一眼 stop，已经发出去的请求不管。
func fetchWithStop(url string, stop <-chan struct{}) error {
	select {
	case <-stop:
		return fmt.Errorf("被叫停")
	default:
	}
	resp, err := http.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, err = io.ReadAll(resp.Body)
	return err
}

// endregion stop

// region context
// 这一节的办法：把 ctx 交给请求本身。
func fetchWithContext(ctx context.Context, url string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, err = io.ReadAll(resp.Body)
	return err
}

// endregion context

func main() {
	server := httptest.NewServer(http.HandlerFunc(search))
	defer server.Close()

	fmt.Println("① 用 stop channel，0.15 秒时叫停")
	stop := make(chan struct{})
	time.AfterFunc(150*time.Millisecond, func() { close(stop) })
	start = time.Now()
	err := fetchWithStop(server.URL, stop)
	logf("调用方：返回了，错误 %v", err)

	fmt.Println("② 用 ctx，0.15 秒时叫停")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	time.AfterFunc(150*time.Millisecond, cancel)
	start = time.Now()
	err = fetchWithContext(ctx, server.URL)
	logf("调用方：返回了，被取消：%v", err != nil)
	time.Sleep(50 * time.Millisecond) // 等服务端打印完
}
