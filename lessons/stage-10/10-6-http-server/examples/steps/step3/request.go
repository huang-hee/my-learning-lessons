package chatapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
)

// region bad-request
// badRequest 是客户端的错。Status、Code 和 Message 告诉对方，Cause 是错误原文，只写进日志。
type badRequest struct {
	Status  int
	Code    string
	Message string
	Cause   error
}

// Error 是给日志看的，带着原文。
func (e *badRequest) Error() string {
	if e.Cause == nil {
		return e.Message
	}
	return e.Message + "：" + e.Cause.Error()
}

// endregion bad-request

// region read-chat
// readChat 读出请求体里的对话历史。请求体不合格时返回 *badRequest。
func readChat(w http.ResponseWriter, r *http.Request, limit int64) ([]Message, error) {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	decoder.DisallowUnknownFields()

	var body struct {
		Messages []Message `json:"messages"`
	}
	if err := decoder.Decode(&body); err != nil {
		return nil, explain(err)
	}
	// 再读一次应当正好读到结尾
	if err := decoder.Decode(new(json.RawMessage)); err != io.EOF {
		return nil, explain(err)
	}

	if len(body.Messages) == 0 {
		return nil, invalid("messages 不能为空")
	}
	for i, m := range body.Messages {
		if m.Role != "user" && m.Role != "assistant" {
			return nil, invalid(fmt.Sprintf("第 %d 条消息的 role 要写 user 或 assistant", i+1))
		}
		if m.Content == "" {
			return nil, invalid(fmt.Sprintf("第 %d 条消息没有内容", i+1))
		}
	}
	return body.Messages, nil
}

// endregion read-chat

// region explain
// explain 用自己的话说明请求体错在哪一类，错误原文放在 Cause 里。
func explain(err error) error {
	message := "请求体不是规定的格式：只能有 messages，每条消息只能有 role 和 content"
	var tooLarge *http.MaxBytesError
	var syntax *json.SyntaxError
	var wrongType *json.UnmarshalTypeError
	switch {
	case errors.As(err, &tooLarge):
		message = fmt.Sprintf("请求体不能超过 %d 字节", tooLarge.Limit)
		return &badRequest{http.StatusRequestEntityTooLarge, "payload_too_large", message, err}
	case errors.Is(err, os.ErrDeadlineExceeded): // 超过了 ReadTimeout
		return &badRequest{http.StatusRequestTimeout, "request_timeout", "请求体发得太慢", err}
	case err == nil:
		message = "请求体里只能有一个 JSON 对象"
	case errors.As(err, &syntax), err == io.EOF, err == io.ErrUnexpectedEOF:
		message = "请求体不是合法的 JSON"
	case errors.As(err, &wrongType) && wrongType.Field != "": // Field 是空的，说明最外层就不是对象
		message = wrongType.Field + " 的类型不对"
	}
	return &badRequest{http.StatusBadRequest, "invalid_request", message, err}
}

func invalid(message string) error {
	return &badRequest{http.StatusBadRequest, "invalid_request", message, nil}
}

// endregion explain
