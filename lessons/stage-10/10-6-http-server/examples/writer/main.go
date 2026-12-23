// 写响应的顺序：头、状态码、内容。
package main

import (
	"encoding/json"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
)

// region order
func right(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode("好了")
}

func wrong(w http.ResponseWriter, r *http.Request) {
	json.NewEncoder(w).Encode("好了")                    // 第一次写内容，头和 200 就定下来了
	w.Header().Set("Content-Type", "application/json") // 晚了，不起作用
	w.WriteHeader(http.StatusCreated)                  // 晚了，只留下一行日志
}

// endregion order

func main() {
	out := log.New(os.Stdout, "", 0)
	for _, scene := range []struct {
		name    string
		handler http.HandlerFunc
	}{{"right", right}, {"wrong", wrong}} {
		server := httptest.NewUnstartedServer(scene.handler)
		server.Config.ErrorLog = log.New(os.Stdout, "  服务端日志：", 0)
		server.Start()
		resp, err := http.Get(server.URL)
		if err != nil {
			log.Fatal(err)
		}
		out.Printf("%s：%d，%s", scene.name, resp.StatusCode, resp.Header.Get("Content-Type"))
		resp.Body.Close()
		server.Close()
	}
}
