// 处理函数是什么，以及同时来几个请求时怎样执行。
package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"time"
)

// region handler
// greeting 有 ServeHTTP 方法，就满足 http.Handler。
type greeting struct{ name string }

func (g greeting) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	fmt.Fprintf(w, "%s 收到 %s %s", g.name, r.Method, r.URL.Path)
}

// 普通函数没有方法，用 http.HandlerFunc 转换一下就有了。
func ping(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "pong") }

var handlers = []http.Handler{greeting{"前台"}, http.HandlerFunc(ping)}

// endregion handler

// region slow
// slow 直接睡 0.2 秒，代替一次数据库查询。
func slow(w http.ResponseWriter, r *http.Request) {
	time.Sleep(200 * time.Millisecond)
	io.WriteString(w, "查完了")
}

func threeAtOnce(url string) time.Duration {
	begin := time.Now()
	var wg sync.WaitGroup
	for range 3 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			fmt.Println("  " + get(url))
		}()
	}
	wg.Wait()
	return time.Since(begin)
}

// endregion slow

func get(url string) string {
	resp, err := http.Get(url)
	if err != nil {
		return err.Error()
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	return string(body)
}

func main() {
	fmt.Println("① 两种写法")
	for _, h := range handlers {
		server := httptest.NewServer(h)
		fmt.Println("  " + get(server.URL+"/docs"))
		server.Close()
	}
	fmt.Println("② 三个请求同时到，每个要 0.2 秒")
	server := httptest.NewServer(http.HandlerFunc(slow))
	defer server.Close()
	fmt.Printf("  一共用了 %.1f 秒\n", threeAtOnce(server.URL).Seconds())
}
