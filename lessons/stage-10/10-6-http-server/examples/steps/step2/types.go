// Package chatapi 是一个流式对话服务：收下对话历史，把模型的回复一片一片发给浏览器。
package chatapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"
)

// region model
// Message 是一轮对话。
type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// Piece 是模型给出的一片回复。Err 不是 nil 时表示模型出错，后面不会再有内容。
type Piece struct {
	Text string
	Err  error
}

// Model 生成回复。
type Model interface {
	// Stream 返回的 channel 按顺序给出每一片，说完就关闭。
	// ctx 取消后，它会停止生成并关闭 channel。
	Stream(ctx context.Context, messages []Message) <-chan Piece
}

// endregion model

// region config
// Config 是服务的设置。
type Config struct {
	Model         Model
	Logger        *slog.Logger
	MaxBody       int64         // 请求体最多多少字节
	Heartbeat     time.Duration // 多久没有新内容就发一次心跳
	HeaderTimeout time.Duration // 请求头最多收多久
	ReadTimeout   time.Duration // 整个请求最多收多久，请求头和请求体加起来
	EventTimeout  time.Duration // 一个事件最多写多久，客户端一直不收就当它走了
}

// api 是各个处理函数共用的东西。
type api struct {
	cfg      Config
	stopping chan struct{} // 服务开始关闭时关闭它
}

// endregion config

// region write
type errorBody struct {
	Error errorDetail `json:"error"`
}

type errorDetail struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body) // 状态码已经发出，写不出去说明客户端走了
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, errorBody{errorDetail{Code: code, Message: message}})
}

// endregion write
