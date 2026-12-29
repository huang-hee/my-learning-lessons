package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func main() {
	slog.SetDefault(newLogger(os.Stderr))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := serve(ctx); err != nil {
		slog.Error("任务服务退出", "reason", err.Error())
		os.Exit(1)
	}
}

func serve(ctx context.Context) error {
	host := os.Getenv("HOST")
	if host == "" {
		host = "127.0.0.1"
	}
	if ip := net.ParseIP(host); ip == nil || ip.To4() == nil || !ip.IsLoopback() || strings.Contains(host, ":") {
		return errors.New("HOST 必须是 IPv4 回环地址")
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "9914"
	}
	number, err := strconv.Atoi(port)
	if err != nil || number < 1 || number > 65535 {
		return errors.New("PORT 必须在 1 到 65535 之间")
	}
	token, path := os.Getenv("TASK_INTERNAL_TOKEN"), os.Getenv("DB_PATH")
	if token == "" || strings.TrimSpace(token) != token {
		return errors.New("必须设置有效的 TASK_INTERNAL_TOKEN")
	}
	if strings.TrimSpace(path) == "" {
		return errors.New("必须设置 DB_PATH")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return fmt.Errorf("无法创建任务库目录: %w", err)
	}
	s, err := openStore(path)
	if err != nil {
		return fmt.Errorf("无法打开任务库: %w", err)
	}
	defer s.close()

	listener, err := net.Listen("tcp4", net.JoinHostPort(host, port))
	if err != nil {
		return err
	}
	server := &http.Server{
		Handler: newHandler(s, token), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16 * 1024,
	}
	workerCtx, stopWorkers := context.WithCancel(ctx)
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		runWorkers(workerCtx, s, DemoWorker, workerLimit)
	}()
	serving := make(chan error, 1)
	go func() { serving <- server.Serve(listener) }()
	defer func() {
		stopWorkers()
		<-finished
	}()

	select {
	case err := <-serving:
		return err
	case <-ctx.Done():
		timeout, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return errors.Join(server.Shutdown(timeout), server.Close())
	}
}
