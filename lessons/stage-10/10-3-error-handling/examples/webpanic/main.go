package main

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
)

func main() {
	log.SetFlags(0)
	log.SetOutput(os.Stdout)
	// region code
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/bad" {
			var tags map[string]int
			tags["制度"]++ // 往 nil map 里写
		}
		fmt.Fprint(w, "正常响应")
	}))
	defer server.Close()

	for _, path := range []string{"/bad", "/ok"} {
		response, err := http.Get(server.URL + path)
		if err != nil {
			fmt.Println(path, "失败：连接被断开")
			continue
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		fmt.Println(path, response.StatusCode, string(body), err)
	}
	// endregion code
}
