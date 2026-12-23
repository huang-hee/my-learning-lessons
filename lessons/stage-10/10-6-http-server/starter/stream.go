package chatapi

import (
	"errors"
	"net/http"
)

// region chat
func (a *api) chat(w http.ResponseWriter, r *http.Request) {
	_, err := readChat(w, r, a.cfg.MaxBody)
	var bad *badRequest
	if errors.As(err, &bad) {
		a.cfg.Logger.Warn("请求体不合格", "request_id", RequestID(r.Context()), "reason", bad)
		writeError(w, bad.Status, bad.Code, bad.Message)
		return
	}
	writeError(w, http.StatusNotImplemented, "not_implemented", "还没有实现")
}

// endregion chat
