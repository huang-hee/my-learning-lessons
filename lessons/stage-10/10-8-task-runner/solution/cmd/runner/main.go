// 任务执行器服务：go run ./cmd/runner，按 Ctrl+C 优雅关闭。
package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	runner "lesson/10-8-task-runner"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:9914", "监听地址")
	flag.Parse()
	logger := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	if err := serve(*addr, logger); err != nil {
		logger.Error("服务退出", "error", err)
		os.Exit(1)
	}
}

// region serve
func serve(addr string, logger *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	r, err := runner.New(runner.Config{
		Workers: 2, QueueLimit: 64, MaxAttempts: 3, AttemptTimeout: 5 * time.Second, Logger: logger,
	}, runner.DemoWorker)
	if err != nil {
		return err
	}
	server := &http.Server{
		Addr: addr, Handler: runner.NewHandler(r),
		ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second,
	}
	serving := make(chan error, 1)
	go func() { serving <- server.ListenAndServe() }()
	logger.Info("开始监听", "addr", addr)

	select {
	case err := <-serving: // 端口被占用等，还没开始服务就失败了
		return errors.Join(err, r.Shutdown(ctx))
	case <-ctx.Done():
	}

	logger.Info("收到退出信号，等执行中的任务做完，最多 5 秒")
	deadline, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// 先关执行器：任务都有了终态，事件流才会结束，server.Shutdown 才等得到连接空闲
	err = r.Shutdown(deadline)
	// 比 ReadTimeout 长：只收到一半的请求，要等它超时才算做完
	closing, cancelClosing := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelClosing()
	return errors.Join(err, server.Shutdown(closing))
}

// endregion serve
