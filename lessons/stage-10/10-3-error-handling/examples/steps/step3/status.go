package notes

import (
	"errors"
	"net/http"
)

// region status
// StatusFor 把错误换成 HTTP 状态码：参数错误 400，笔记不存在 404，其他 500。
func StatusFor(err error) int {
	var field *FieldError
	switch {
	case err == nil:
		return http.StatusOK
	case errors.As(err, &field):
		return http.StatusBadRequest
	case errors.Is(err, ErrNotFound):
		return http.StatusNotFound
	default:
		return http.StatusInternalServerError
	}
}

// endregion status
