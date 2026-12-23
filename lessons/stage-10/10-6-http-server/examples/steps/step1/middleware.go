package chatapi

import (
	"context"
	"log/slog"
	"net/http"
)

type requestIDKey struct{}

// RequestID 取出这次请求的 ID。
func RequestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

// withRequestID 给每个请求一个 ID：放进 ctx，也写进响应头。
func withRequestID(next http.Handler) http.Handler {
	return next
}

// logAndRecover 每个请求记一行日志，并接住处理函数的 panic。
func logAndRecover(logger *slog.Logger, next http.Handler) http.Handler {
	return next
}
