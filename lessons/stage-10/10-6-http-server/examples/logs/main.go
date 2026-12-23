// slog：日志由一句话加若干「名字、值」组成。
package main

import (
	"log/slog"
	"os"
)

func main() {
	// region logs
	text := slog.New(slog.NewTextHandler(os.Stdout, nil))
	text.Info("处理完一个请求", "path", "/api/chat", "status", 200)

	json := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	log := json.With("request_id", "web-42") // 之后每一行都带着它
	log.Warn("没有生成完", "reason", "context canceled")
	log.Debug("默认级别是 Info，这一行不会出现")
	// endregion logs
}
