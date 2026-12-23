package redact

import (
	"context"
	"errors"
	"io"
	"log"
	"net/http"
)

// region store

// Store 保存脱敏后的日志。线上是数据库，测试里换成几行的替身。
type Store interface {
	Save(ctx context.Context, id, text string) error
}

// endregion store

const maxBody = 1 << 20

// region handler

// NewHandler 返回接收工具日志的接口：POST /logs/{id}，正文是日志原文。
// 脱敏后存进 store，成功时返回 201 和脱敏后的内容；正文为空返回 400；保存失败返回 500。
func NewHandler(store Store) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /logs/{id}", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
		var tooLarge *http.MaxBytesError
		switch {
		case errors.As(err, &tooLarge):
			http.Error(w, "日志不能超过 1 MB", http.StatusRequestEntityTooLarge)
			return
		case err != nil:
			http.Error(w, "读取正文失败", http.StatusBadRequest)
			return
		case len(body) == 0:
			http.Error(w, "日志不能为空", http.StatusBadRequest)
			return
		}
		text := Redact(string(body))
		if err := store.Save(r.Context(), r.PathValue("id"), text); err != nil {
			log.Printf("保存日志 %s 失败：%v", r.PathValue("id"), err)
			http.Error(w, "保存失败，请稍后重试", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusCreated)
		if _, err := io.WriteString(w, text); err != nil {
			log.Printf("写响应失败：%v", err)
		}
	})
	return mux
}

// endregion handler
