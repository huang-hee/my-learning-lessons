// 最直接的写法：能跑，但流式回复不流式，用户走了也不知道。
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

var begin time.Time

func say(format string, args ...any) {
	fmt.Printf("  [%.1fs] %s\n", time.Since(begin).Seconds(), fmt.Sprintf(format, args...))
}

// region naive
// chat 每 0.2 秒生成一段，生成一段就写一段。
func chat(w http.ResponseWriter, r *http.Request) {
	for _, word := range []string{"先提交申请", "，再上传发票", "，等主管审批"} {
		time.Sleep(200 * time.Millisecond)
		say("服务端：生成了「%s」", word)
		fmt.Fprint(w, word)
	}
}

// endregion naive

// read 边收边打印。ctx 取消后客户端就断开。
func read(ctx context.Context, url string) {
	req, err := http.NewRequestWithContext(ctx, "POST", url, strings.NewReader(`{"question":"怎么报销？"}`))
	if err != nil {
		fmt.Println(err)
		return
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		say("客户端：关掉了页面")
		return
	}
	defer resp.Body.Close()
	for buf := make([]byte, 1024); ; {
		n, err := resp.Body.Read(buf)
		if n > 0 {
			say("客户端：收到「%s」", buf[:n])
		}
		if err == io.EOF {
			return
		}
	}
}

func main() {
	server := httptest.NewServer(http.HandlerFunc(chat))
	begin = time.Now()
	fmt.Println("① 等它回答完")
	read(context.Background(), server.URL)

	begin = time.Now()
	fmt.Println("② 0.3 秒时关掉页面")
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	read(ctx, server.URL)
	server.Close() // 等处理函数全部返回
}
