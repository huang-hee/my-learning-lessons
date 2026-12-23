// 处理函数里的 panic，和处理函数自己启动的 goroutine 里的 panic。
package main

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"time"
)

func main() {
	mux := http.NewServeMux()
	// region crash
	mux.HandleFunc("GET /inside", func(w http.ResponseWriter, r *http.Request) {
		panic("数组越界")
	})
	mux.HandleFunc("GET /outside", func(w http.ResponseWriter, r *http.Request) {
		go func() { panic("数组越界") }()
		time.Sleep(time.Second)
	})
	// endregion crash
	mux.HandleFunc("GET /ok", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "正常") })
	server := httptest.NewUnstartedServer(mux)
	server.Config.ErrorLog = log.New(io.Discard, "", 0) // 省去一大段堆栈
	server.Start()
	for _, path := range []string{"/inside", "/ok", "/outside", "/ok"} {
		resp, err := http.Get(server.URL + path)
		if err != nil {
			fmt.Println(path, "没有响应，连接断了")
			continue
		}
		fmt.Println(path, resp.StatusCode)
		resp.Body.Close()
	}
}
