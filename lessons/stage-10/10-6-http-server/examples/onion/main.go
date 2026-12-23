// 中间件：收一个 Handler，返回一个包了一层的 Handler。
package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
)

// region wrap
func layer(name string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Println(name, "进")
		next.ServeHTTP(w, r)
		fmt.Println(name, "出")
	})
}

func deny(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "" {
			http.Error(w, "请先登录", http.StatusUnauthorized)
			return // 不调用 next，里面的都不会执行
		}
		next.ServeHTTP(w, r)
	})
}

// endregion wrap

func main() {
	hello := http.HandlerFunc(func(http.ResponseWriter, *http.Request) { fmt.Println("处理函数") })
	// region use
	handler := layer("请求 ID", layer("日志", deny(hello)))
	// endregion use
	r := httptest.NewRequest("GET", "/", nil)
	fmt.Println("① 没有登录")
	handler.ServeHTTP(httptest.NewRecorder(), r)
	fmt.Println("② 登录了")
	r.Header.Set("Authorization", "Bearer x")
	handler.ServeHTTP(httptest.NewRecorder(), r)
}
