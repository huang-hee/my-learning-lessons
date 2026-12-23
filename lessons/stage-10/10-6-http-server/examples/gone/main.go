// 客户端断开之后，处理函数能不能知道。
package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"
)

// region handler
// work 要做 1 秒，客户端走了就提前停下。
func work(readBody bool, done chan<- string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if readBody {
			io.Copy(io.Discard, r.Body)
		}
		begin := time.Now()
		select {
		case <-time.After(time.Second):
			done <- "做完了 1 秒的活，不知道客户端早就走了"
		case <-r.Context().Done():
			done <- fmt.Sprintf("%.1f 秒时停下：%v", time.Since(begin).Seconds(), r.Context().Err())
		}
	}
}

// endregion handler

func try(name string, readBody bool) {
	done := make(chan string, 1)
	server := httptest.NewServer(work(readBody, done))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond) // 客户端 0.2 秒后就走
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", server.URL, strings.NewReader(`{"question":"报销"}`))
	if err != nil {
		fmt.Println(err)
		return
	}
	if resp, err := http.DefaultClient.Do(req); err == nil {
		resp.Body.Close()
	}
	fmt.Println(name, <-done)
}

func main() {
	try("① 没有读请求体：", false)
	try("② 读完了请求体：", true)
}
