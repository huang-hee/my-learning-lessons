package chatapi

import (
	"errors"
	"net/http"
)

var errTODO = errors.New("还没有实现")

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

// readChat 读出请求体里的对话历史。请求体不合格时返回 *badRequest。
func readChat(w http.ResponseWriter, r *http.Request, limit int64) ([]Message, error) {
	return nil, errTODO
}
