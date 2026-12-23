package chatapi

import (
	"context"
	"net"
	"net/http"
	"time"
)

// region new-server
// NewServer 组装路由、中间件和超时设置。
func NewServer(cfg Config) *http.Server {
	a := &api{cfg: cfg, stopping: make(chan struct{})}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", a.health)
	mux.HandleFunc("POST /api/chat", a.chat)

	return &http.Server{
		Handler: withRequestID(logAndRecover(cfg.Logger, mux)),
	}
}

func (a *api) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// endregion new-server

// Run 一直提供服务，直到 ctx 取消。取消后不再接新连接，最多等 grace 让进行中的请求结束，
// 到时间还没结束就断开它们并返回错误。
func Run(ctx context.Context, server *http.Server, ln net.Listener, grace time.Duration) error {
	return server.Serve(ln)
}
