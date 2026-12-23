package redact_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	redact "lesson/10-7-testing-pprof"
)

// region test-redact
func TestRedact(t *testing.T) {
	tests := []struct {
		name string
		text string
		want string
	}{
		{"没有敏感内容，原样返回", "命中 12 条，耗时 38ms", "命中 12 条，耗时 38ms"},
		{"空字符串", "", ""},
		{"密钥整段换掉", "key=sk-live_9f8e7d6c5b ok", "key=[密钥] ok"},
		{"一行里有两个密钥", "旧 sk-aaaaaaaa1，新 sk-bbbbbbbb2", "旧 [密钥]，新 [密钥]"},
		{"刚好 8 位，算密钥", "sk-12345678", "[密钥]"},
		{"只有 7 位，不算", "sk-1234567", "sk-1234567"},
		{"单词里的 sk- 不算", "open task-list-overview", "open task-list-overview"},
		{"手机号留头尾", "联系人 13812345678", "联系人 138****5678"},
		{"12 位的单号不是手机号", "单号 138123456789", "单号 138123456789"},
		{"多行，保留最后的换行", "a sk-12345678\n\nb\n", "a [密钥]\n\nb\n"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := redact.Redact(tt.text); got != tt.want {
				t.Errorf("Redact(%q)\n得到 %q\n期望 %q", tt.text, got, tt.want)
			}
		})
	}
}

// endregion test-redact

// region fake-store

// fakeStore 是测试用的 Store：记下存了什么，err 不为空时假装保存失败。
type fakeStore struct {
	saved map[string]string
	err   error
}

func (s *fakeStore) Save(_ context.Context, id, text string) error {
	if s.err != nil {
		return s.err
	}
	if s.saved == nil {
		s.saved = map[string]string{}
	}
	s.saved[id] = text
	return nil
}

// endregion fake-store

// region post

// post 把一段日志交给处理函数，返回它写出的响应。
func post(t *testing.T, store redact.Store, id, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/logs/"+id, strings.NewReader(body))
	rec := httptest.NewRecorder()
	redact.NewHandler(store).ServeHTTP(rec, req)
	return rec
}

// endregion post

// region test-handler
func TestHandlerSavesRedactedText(t *testing.T) {
	store := &fakeStore{}
	rec := post(t, store, "run-1", "key=sk-live_9f8e7d6c5b")

	if rec.Code != http.StatusCreated {
		t.Fatalf("状态码 %d，期望 201，响应 %q", rec.Code, rec.Body)
	}
	want := "key=[密钥]"
	if got := store.saved["run-1"]; got != want {
		t.Errorf("存进去的是 %q，期望 %q", got, want)
	}
	if got := rec.Body.String(); got != want {
		t.Errorf("响应是 %q，期望 %q", got, want)
	}
}

func TestHandlerReportsFailures(t *testing.T) {
	tests := []struct {
		name  string
		store *fakeStore
		body  string
		want  int
	}{
		{"正文为空", &fakeStore{}, "", http.StatusBadRequest},
		{"保存失败", &fakeStore{err: errors.New("磁盘满了")}, "ok", http.StatusInternalServerError},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if rec := post(t, tt.store, "run-1", tt.body); rec.Code != tt.want {
				t.Errorf("状态码 %d，期望 %d", rec.Code, tt.want)
			}
		})
	}
}

// endregion test-handler

// region bench
const benchLine = "2025-11-11 10:00:00 INFO tool=search 命中 12 条，联系人 13812345678，key=sk-live_9f8e7d6c5b\n"

func BenchmarkRedact(b *testing.B) {
	for _, lines := range []int{50, 2000} {
		b.Run(fmt.Sprintf("lines=%d", lines), func(b *testing.B) {
			text := strings.Repeat(benchLine, lines)
			b.SetBytes(int64(len(text)))
			b.ReportAllocs()
			b.ResetTimer()
			for range b.N {
				redact.Redact(text)
			}
		})
	}
}

// endregion bench
