// ReadTimeout 分不清「停住了」和「一直在发，只是慢」，用 SetReadDeadline 给单个接口放宽。
package main

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"time"
)

// region receive
// receive 读完请求体，超时回 408。
func receive(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if errors.Is(err, os.ErrDeadlineExceeded) {
		http.Error(w, "发得太慢", http.StatusRequestTimeout)
		return
	}
	fmt.Fprintf(w, "收到 %d 字节", len(body))
}

// receiveLarge 处理大文件：从现在起再给 2 秒，盖掉 ReadTimeout 定下的期限。
func receiveLarge(w http.ResponseWriter, r *http.Request) {
	if err := http.NewResponseController(w).SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		http.Error(w, "服务出错了", http.StatusInternalServerError)
		return
	}
	receive(w, r)
}

// endregion receive

// upload 每 0.1 秒发 1 字节，一共 n 字节。finish 为 false 时发完就停住，不告诉对方发完了。
func upload(url string, n int, finish bool) string {
	reader, writer := io.Pipe()
	go func() {
		for range n {
			time.Sleep(100 * time.Millisecond)
			if _, err := io.WriteString(writer, "a"); err != nil {
				return // 服务端已经不收了
			}
		}
		if finish {
			writer.Close()
		}
	}()
	begin := time.Now()
	resp, err := http.Post(url, "application/octet-stream", reader)
	if err != nil {
		return err.Error()
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	return fmt.Sprintf("%.1f 秒时得到 %d %s", time.Since(begin).Seconds(), resp.StatusCode, strings.TrimSpace(string(body)))
}

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /files", receive)
	mux.HandleFunc("POST /large-files", receiveLarge)
	server := httptest.NewUnstartedServer(mux)
	server.Config.ReadTimeout = 500 * time.Millisecond
	server.Start()
	defer server.Close()

	for _, path := range []string{"/files", "/large-files"} {
		fmt.Println(path)
		fmt.Println("  一直在发，要 1 秒：", upload(server.URL+path, 10, true))
		fmt.Println("  发 0.3 秒就停住：", upload(server.URL+path, 3, false))
	}
}
