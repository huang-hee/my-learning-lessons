package chatapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"
)

// region event-writer
// eventWriter 按 SSE 的格式写事件，每写一个就马上发出去。
type eventWriter struct {
	w       http.ResponseWriter
	rc      *http.ResponseController
	timeout time.Duration // 写一个事件最多多久
}

func startEvents(w http.ResponseWriter, timeout time.Duration) *eventWriter {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	return &eventWriter{w: w, rc: http.NewResponseController(w), timeout: timeout}
}

func (e *eventWriter) send(event string, data any) error {
	body, err := json.Marshal(data)
	if err != nil {
		return err
	}
	return e.write("event: " + event + "\ndata: " + string(body) + "\n\n")
}

// ping 发一行注释，客户端会忽略它。
func (e *eventWriter) ping() error { return e.write(": ping\n\n") }

func (e *eventWriter) write(text string) error {
	deadline := time.Now().Add(e.timeout)
	if err := e.rc.SetWriteDeadline(deadline); err != nil && !errors.Is(err, http.ErrNotSupported) {
		return err
	}
	if _, err := io.WriteString(e.w, text); err != nil {
		return err
	}
	return e.rc.Flush()
}

// endregion event-writer

// region next
var errStopping = errors.New("服务正在重启，请稍后重试")

// next 等模型的下一片，说完了 ok 是 false。每隔一个心跳的时间还没等到，就调用一次 idle。
func (a *api) next(ctx context.Context, pieces <-chan Piece, idle func() error) (piece Piece, ok bool, err error) {
	ticker := time.NewTicker(a.cfg.Heartbeat)
	defer ticker.Stop()
	for {
		select {
		case piece, ok = <-pieces:
			return piece, ok, piece.Err
		case <-ticker.C:
			if err := idle(); err != nil {
				return Piece{}, false, err
			}
		case <-ctx.Done():
			return Piece{}, false, ctx.Err()
		case <-a.stopping:
			return Piece{}, false, errStopping
		}
	}
}

// endregion next

// region chat
func (a *api) chat(w http.ResponseWriter, r *http.Request) {
	messages, err := readChat(w, r, a.cfg.MaxBody)
	var bad *badRequest
	if errors.As(err, &bad) {
		a.cfg.Logger.Warn("请求体不合格", "request_id", RequestID(r.Context()), "reason", bad)
		writeError(w, bad.Status, bad.Code, bad.Message)
		return
	}

	ctx := r.Context() // 客户端断开，或者这个函数返回，它就取消
	pieces := a.cfg.Model.Stream(ctx, messages)

	// 第一片来了才发响应头，在这之前出错还来得及换状态码
	piece, ok, err := a.next(ctx, pieces, func() error { return nil })
	if err != nil {
		status, detail := a.describe(r, err)
		writeError(w, status, detail.Code, detail.Message)
		return
	}

	events := startEvents(w, a.cfg.EventTimeout)
	for ok {
		if err := events.send("delta", map[string]string{"text": piece.Text}); err != nil {
			return
		}
		if piece, ok, err = a.next(ctx, pieces, events.ping); err != nil {
			_, detail := a.describe(r, err)
			_ = events.send("error", errorBody{detail}) // 之后就结束，发不出去也没有别的办法
			return
		}
	}
	_ = events.send("done", struct{}{}) // 同上
}

// endregion chat

// region describe
// describe 决定出错时告诉客户端什么。模型的错误只写进日志，里面可能有内部地址。
func (a *api) describe(r *http.Request, err error) (int, errorDetail) {
	if errors.Is(err, errStopping) {
		return http.StatusServiceUnavailable, errorDetail{"service_unavailable", err.Error()}
	}
	a.cfg.Logger.Warn("没有生成完", "request_id", RequestID(r.Context()), "reason", err)
	return http.StatusInternalServerError, errorDetail{"internal_error", "生成回复时出错"}
}

// endregion describe
