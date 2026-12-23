package httpx

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// region recorder
func TestHealth(t *testing.T) {
	rec := httptest.NewRecorder()
	Health(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))

	if rec.Code != http.StatusOK || rec.Body.String() != `{"status":"ok"}` {
		t.Errorf("得到 %d %s", rec.Code, rec.Body)
	}
}

// endregion recorder

// region newserver
func TestFetchTitleTimesOut(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done(): // 客户端走了
		case <-time.After(5 * time.Second):
			fmt.Fprint(w, `{"title":"差旅报销"}`)
		}
	}))
	t.Cleanup(server.Close)

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	_, err := FetchTitle(ctx, server.Client(), server.URL, "n1")
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("得到 %v，期望超时", err)
	}
}

// endregion newserver
