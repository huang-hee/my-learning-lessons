// 写进去的内容什么时候才到客户端。
package main

import (
	"bufio"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"
)

// region handler
// say 每 0.2 秒写一个事件，一共三个。
func say(flush bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		rc := http.NewResponseController(w)
		for _, word := range []string{"差旅", "报销", "流程"} {
			time.Sleep(200 * time.Millisecond)
			fmt.Fprintf(w, "data: %s\n\n", word)
			if flush {
				if err := rc.Flush(); err != nil {
					fmt.Println("  Flush 失败：", err)
				}
			}
		}
	}
}

// endregion handler

// region recorder
// recorder 是一个记状态码的中间件里常见的写法，它没有 Flush 方法。
type recorder struct {
	http.ResponseWriter
	status int
}

func logged(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(&recorder{ResponseWriter: w}, r)
	})
}

// endregion recorder

func watch(name string, handler http.Handler) {
	server := httptest.NewServer(handler)
	defer server.Close()
	fmt.Println(name)
	begin := time.Now()
	resp, err := http.Get(server.URL)
	if err != nil {
		fmt.Println(err)
		return
	}
	defer resp.Body.Close()
	for lines := bufio.NewScanner(resp.Body); lines.Scan(); {
		if text := lines.Text(); strings.HasPrefix(text, "data") {
			fmt.Printf("  [%.1fs] 收到 %s\n", time.Since(begin).Seconds(), text)
		}
	}
}

func main() {
	watch("① 不 Flush", say(false))
	watch("② 每次 Flush", say(true))
	watch("③ 每次 Flush，外面包了一层 recorder", logged(say(true)))
}
