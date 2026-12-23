// Shutdown 会等什么，不会等什么。
package main

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"time"
)

var begin time.Time

func say(format string, args ...any) {
	fmt.Printf("  [%.1fs] %s\n", time.Since(begin).Seconds(), fmt.Sprintf(format, args...))
}

// region stop
// stopAfter 起一个服务，发一个请求，0.1 秒后关闭，最多等 1 秒。
func stopAfter(handler http.HandlerFunc) {
	begin = time.Now()
	server := &http.Server{Handler: handler}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		panic(err)
	}
	go func() { say("Serve 返回：%v", server.Serve(ln)) }()
	go func() { say("客户端：%s", get("http://"+ln.Addr().String())) }()
	time.Sleep(100 * time.Millisecond)

	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	say("开始关闭")
	say("Shutdown 返回：%v", server.Shutdown(ctx))
	server.Close()
	time.Sleep(50 * time.Millisecond)
}

// endregion stop

func get(url string) string {
	resp, err := http.Get(url)
	if err != nil {
		return "连接断了"
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	return "收到 " + string(body)
}

func main() {
	fmt.Println("① 请求要 0.5 秒")
	// region handlers
	stopAfter(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(500 * time.Millisecond)
		fmt.Fprint(w, "结果")
	})
	fmt.Println("② 流一直不结束")
	stopAfter(func(w http.ResponseWriter, r *http.Request) {
		<-r.Context().Done()
		say("处理函数：%v", r.Context().Err())
	})
	// endregion handlers
}
