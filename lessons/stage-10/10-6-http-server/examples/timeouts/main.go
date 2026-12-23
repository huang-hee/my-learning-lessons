// http.Server 的超时：默认不限时，以及 WriteTimeout 对流的影响。
package main

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"time"
)

// region half
const (
	halfHeader = "POST / HTTP/1.1\r\nHost: localhost\r\n" // 还差一个空行
	halfBody   = halfHeader + "Content-Length: 500\r\n\r\n只有这几个字"
)

// sendHalf 连上之后只发 text，看服务端多久断开，最多看 2 秒。
func sendHalf(addr, text string) string {
	conn, err := net.Dial("tcp", addr)
	if err != nil {
		return err.Error()
	}
	defer conn.Close()
	fmt.Fprint(conn, text)

	begin := time.Now()
	conn.SetReadDeadline(begin.Add(2 * time.Second))
	if _, err := io.ReadAll(conn); err != nil {
		return "过了 2 秒还连着"
	}
	return fmt.Sprintf("%.1f 秒时被断开", time.Since(begin).Seconds())
}

// endregion half

// region stream
// clock 读完请求体，再每 0.2 秒发一个数，一共 5 个。
func clock(w http.ResponseWriter, r *http.Request) {
	if _, err := io.ReadAll(r.Body); err != nil {
		return
	}
	rc := http.NewResponseController(w)
	for i := range 5 {
		fmt.Fprint(w, i+1, " ")
		if err := rc.Flush(); err != nil {
			fmt.Println("  服务端：第", i+1, "次发不出去：", err)
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
}

// endregion stream

func start(handler http.HandlerFunc, set func(*http.Server)) *httptest.Server {
	server := httptest.NewUnstartedServer(handler)
	set(server.Config)
	server.Start()
	return server
}

func read(url string) string {
	resp, err := http.Get(url)
	if err != nil {
		return err.Error()
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	return fmt.Sprintf("收到 %q，错误：%v", body, err)
}

func main() {
	half := 500 * time.Millisecond
	for _, scene := range []struct {
		name string
		set  func(*http.Server)
	}{
		{"什么都不设", func(*http.Server) {}},
		{"ReadHeaderTimeout 0.5 秒", func(s *http.Server) { s.ReadHeaderTimeout = half }},
		{"ReadTimeout 0.5 秒", func(s *http.Server) { s.ReadTimeout = half }},
		{"WriteTimeout 0.5 秒", func(s *http.Server) { s.WriteTimeout = half }},
	} {
		server := start(clock, scene.set)
		addr := server.Listener.Addr().String()
		fmt.Println(scene.name)
		fmt.Println("  请求头发一半：", sendHalf(addr, halfHeader))
		fmt.Println("  请求体发一半：", sendHalf(addr, halfBody))
		fmt.Println("  要发 1 秒的流：", read(server.URL))
		server.CloseClientConnections()
		server.Close()
	}
}
