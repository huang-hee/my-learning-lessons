package runner

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"regexp"
)

// region http-helpers
const maxBody = 16 << 10

var validID = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	// 响应头已经发出，写到一半失败时只能放弃，客户端会看到不完整的正文
	_ = json.NewEncoder(w).Encode(body)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]apiError{"error": {Code: code, Message: message}})
}

type requestIDKey struct{}

// RequestID 取出这次请求的 ID。
func RequestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

// withRequestID 给每个请求一个 ID：放进 ctx，也写进响应头。和 10.6 的一样。
func withRequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		id := req.Header.Get("X-Request-ID")
		if !validID.MatchString(id) {
			var raw [16]byte
			_, _ = rand.Read(raw[:]) // 系统的随机数源坏了才会出错
			id = hex.EncodeToString(raw[:])
		}
		w.Header().Set("X-Request-ID", id)
		next.ServeHTTP(w, req.WithContext(context.WithValue(req.Context(), requestIDKey{}, id)))
	})
}

// endregion http-helpers

// region http-handler

// NewHandler 把执行器包成 HTTP 接口，路径和状态码见课文的「规格」。第 7、8 步来写。
func NewHandler(r *Runner) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotImplemented, "not_implemented", errTODO.Error())
	})
}

// endregion http-handler
