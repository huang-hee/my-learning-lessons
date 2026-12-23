package fetcher

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func TestGetReadsBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("差旅制度"))
	}))
	defer server.Close()

	body, err := Get(context.Background(), server.URL)
	if err != nil || body != "差旅制度" {
		t.Errorf("得到 %q, %v", body, err)
	}
}
