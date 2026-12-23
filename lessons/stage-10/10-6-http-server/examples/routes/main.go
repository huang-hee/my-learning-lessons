// ServeMux 怎样按方法和路径选处理函数。
package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
)

// region routes
func routes() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", say("首页"))
	mux.HandleFunc("GET /docs/{id}", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "文档 "+r.PathValue("id"))
	})
	mux.HandleFunc("GET /docs/latest", say("最新的文档"))
	mux.HandleFunc("GET /files/{path...}", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "文件 "+r.PathValue("path"))
	})
	return mux
}

// endregion routes

func say(text string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, text) }
}

func main() {
	mux := routes()
	for _, line := range []string{
		"GET /", "GET /about", "GET /docs/7", "GET /docs/latest", "GET /docs/7/edit",
		"GET /files/a/b.txt", "HEAD /docs/7", "POST /docs/7",
	} {
		method, path, _ := strings.Cut(line, " ")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, path, nil))
		allow := ""
		if a := w.Header().Get("Allow"); a != "" {
			allow = "，Allow: " + a
		}
		fmt.Printf("%-20s %d %s%s\n", line, w.Code, strings.TrimSpace(w.Body.String()), allow)
	}

	defer func() { fmt.Println("注册时崩溃：", recover()) }()
	// region conflict
	mux.HandleFunc("GET /docs/{name}", say("和 {id} 冲突"))
	// endregion conflict
}
