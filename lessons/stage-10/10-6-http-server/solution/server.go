package chatapi

import (
	"context"
	"fmt"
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

	server := &http.Server{
		Handler:           withRequestID(logAndRecover(cfg.Logger, mux)),
		ReadHeaderTimeout: cfg.HeaderTimeout,
		ReadTimeout:       cfg.ReadTimeout,
		IdleTimeout:       time.Minute,
	}
	server.RegisterOnShutdown(func() { close(a.stopping) })
	return server
}

func (a *api) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// endregion new-server

// region run
// Run 一直提供服务，直到 ctx 取消。取消后不再接新连接，最多等 grace 让进行中的请求结束，
// 到时间还没结束就断开它们并返回错误。
func Run(ctx context.Context, server *http.Server, ln net.Listener, grace time.Duration) error {
	served := make(chan error, 1)
	go func() { served <- server.Serve(ln) }()
	select {
	case err := <-served: // 还没让它停就返回了，说明出了问题
		return err
	case <-ctx.Done():
	}

	stopCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), grace)
	defer cancel()
	if err := server.Shutdown(stopCtx); err != nil {
		_ = server.Close() // 断开剩下的连接，处理函数会收到取消
		return fmt.Errorf("%v 内没有全部结束：%w", grace, err)
	}
	return nil
}

// endregion run
