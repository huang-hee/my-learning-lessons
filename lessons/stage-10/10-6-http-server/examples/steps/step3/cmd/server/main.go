// 命令 server 用一个假模型运行对话服务，按 Ctrl+C 停止。
package main

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"syscall"
	"time"

	chatapi "lesson/10-6-http-server"
)

// region model
// typist 是假模型：把回答一段一段吐出来，每段之间停一会儿。
type typist struct{}

func (typist) Stream(ctx context.Context, messages []chatapi.Message) <-chan chatapi.Piece {
	question := messages[len(messages)-1].Content
	answer := []string{"你问的是", "「" + question + "」。", "\n\n", "差旅报销", "先提交申请，", "再上传发票。"}
	out := make(chan chatapi.Piece)
	go func() {
		defer close(out)
		for i, text := range answer {
			select {
			case <-time.After(300 * time.Millisecond):
			case <-ctx.Done():
				fmt.Printf("模型：对方走了，停在第 %d 段\n", i+1)
				return
			}
			select {
			case out <- chatapi.Piece{Text: text}:
			case <-ctx.Done():
				return
			}
		}
	}()
	return out
}

// endregion model

// region main
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "服务异常退出：", err)
		os.Exit(1)
	}
	fmt.Println("服务已停止")
}

func run() error {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ln, err := net.Listen("tcp", "127.0.0.1:"+port)
	if err != nil {
		return err
	}
	server := chatapi.NewServer(chatapi.Config{
		Model:         typist{},
		Logger:        slog.New(slog.NewTextHandler(os.Stdout, nil)),
		MaxBody:       64 << 10,
		Heartbeat:     15 * time.Second,
		HeaderTimeout: 3 * time.Second,
		ReadTimeout:   5 * time.Second,
		EventTimeout:  10 * time.Second,
	})
	fmt.Println("服务地址 http://" + ln.Addr().String())
	return chatapi.Run(ctx, server, ln, 10*time.Second)
}

// endregion main
