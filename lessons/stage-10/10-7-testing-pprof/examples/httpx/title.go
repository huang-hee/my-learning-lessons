// Package httpx 演示 httptest 的两种用法：测自己的接口，和测调用别人接口的客户端。
package httpx

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
)

// region server
func Health(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	fmt.Fprint(w, `{"status":"ok"}`)
}

// endregion server

// region client

// FetchTitle 向笔记服务要一条笔记的标题。
func FetchTitle(ctx context.Context, client *http.Client, baseURL, id string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/notes/"+id, nil)
	if err != nil {
		return "", err
	}
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("笔记服务返回 %s", res.Status)
	}
	var note struct{ Title string }
	if err := json.NewDecoder(res.Body).Decode(&note); err != nil {
		return "", fmt.Errorf("解析响应：%w", err)
	}
	return note.Title, nil
}

// endregion client
