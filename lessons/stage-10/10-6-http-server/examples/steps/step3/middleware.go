package chatapi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"net/http"
	"regexp"
	"runtime/debug"
	"time"
)

// region request-id
type requestIDKey struct{}

// RequestID 取出这次请求的 ID。
func RequestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

var validID = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

// withRequestID 给每个请求一个 ID：放进 ctx，也写进响应头。
func withRequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-ID")
		if !validID.MatchString(id) {
			id = newID()
		}
		w.Header().Set("X-Request-ID", id)
		ctx := context.WithValue(r.Context(), requestIDKey{}, id)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func newID() string {
	var raw [16]byte
	_, _ = rand.Read(raw[:]) // 系统的随机数源坏了才会出错
	return hex.EncodeToString(raw[:])
}

// endregion request-id

// region recorder
// statusRecorder 记下发出去的状态码，0 表示响应还没开始。
type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	if r.status == 0 {
		r.status = status
	}
	r.ResponseWriter.WriteHeader(status)
}

func (r *statusRecorder) Write(p []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	return r.ResponseWriter.Write(p)
}

// Unwrap 让 http.ResponseController 找得到里面那个能 Flush 的 ResponseWriter。
func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

// endregion recorder

// region log
// logAndRecover 每个请求记一行日志，并接住处理函数的 panic。
func logAndRecover(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		begin := time.Now()
		rec := &statusRecorder{ResponseWriter: w}
		log := logger.With("request_id", RequestID(r.Context()), "method", r.Method, "path", r.URL.Path)
		defer func() {
			reason := recover()
			if reason != nil {
				log.Error("处理函数崩溃", "reason", reason, "stack", string(debug.Stack()))
			}
			started := rec.status != 0
			if reason != nil && !started {
				writeError(rec, http.StatusInternalServerError, "internal_error", "服务内部出错了")
			}
			log.Info("处理完一个请求", "status", rec.status, "duration", time.Since(begin))
			if reason != nil && started {
				panic(http.ErrAbortHandler) // 已经发出一半，只能断开连接
			}
		}()
		next.ServeHTTP(rec, r)
	})
}

// endregion log
