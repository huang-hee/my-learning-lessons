package runner

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// region http-helpers
const maxBody = 16 << 10

var validID = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	// 响应头已经发出，写到一半失败时只能放弃，客户端会看到不完整的正文
	_ = json.NewEncoder(w).Encode(body)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]apiError{"error": {Code: code, Message: message}})
}

type requestIDKey struct{}

// RequestID 取出这次请求的 ID。
func RequestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

// withRequestID 给每个请求一个 ID：放进 ctx，也写进响应头。和 10.6 的一样。
func withRequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		id := req.Header.Get("X-Request-ID")
		if !validID.MatchString(id) {
			var raw [16]byte
			_, _ = rand.Read(raw[:]) // 系统的随机数源坏了才会出错
			id = hex.EncodeToString(raw[:])
		}
		w.Header().Set("X-Request-ID", id)
		next.ServeHTTP(w, req.WithContext(context.WithValue(req.Context(), requestIDKey{}, id)))
	})
}

// endregion http-helpers

// region http-errors

// writeRunnerError 把执行器的错误翻译成状态码。
func writeRunnerError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", err.Error())
	case errors.Is(err, ErrFinished):
		writeError(w, http.StatusConflict, "invalid_request", err.Error())
	case errors.Is(err, ErrQueueFull):
		w.Header().Set("Retry-After", "1") // 告诉对方多久之后再来
		writeError(w, http.StatusTooManyRequests, "rate_limited", err.Error())
	case errors.Is(err, ErrClosed):
		writeError(w, http.StatusServiceUnavailable, "service_unavailable", err.Error())
	default:
		writeError(w, http.StatusInternalServerError, "internal_error", "服务内部出错了")
	}
}

// endregion http-errors

// region http-handler

// NewHandler 把执行器包成 HTTP 接口。
func NewHandler(r *Runner) http.Handler {
	mux := http.NewServeMux()
	reply := func(w http.ResponseWriter, status int, job Job, err error) {
		if err != nil {
			writeRunnerError(w, err)
			return
		}
		writeJSON(w, status, map[string]Job{"job": job})
	}
	mux.HandleFunc("POST /v1/jobs", func(w http.ResponseWriter, req *http.Request) {
		plan, err := readPlan(w, req)
		if err != nil {
			r.log.add(time.Now(), slog.LevelWarn, "请求体不合格",
				slog.String("request_id", RequestID(req.Context())), slog.String("error", err.Error()))
			writePlanError(w, err)
			return
		}
		plan.RequestID = RequestID(req.Context())
		job, err := r.Submit(plan)
		reply(w, http.StatusCreated, job, err)
	})
	mux.HandleFunc("GET /v1/jobs/{id}", func(w http.ResponseWriter, req *http.Request) {
		job, err := r.Get(req.PathValue("id"))
		reply(w, http.StatusOK, job, err)
	})
	mux.HandleFunc("POST /v1/jobs/{id}/cancel", func(w http.ResponseWriter, req *http.Request) {
		job, err := r.Cancel(req.PathValue("id"))
		reply(w, http.StatusOK, job, err)
	})
	mux.HandleFunc("GET /v1/jobs/{id}/events", func(w http.ResponseWriter, req *http.Request) {
		streamEvents(w, req, r)
	})
	return withRequestID(mux)
}

// endregion http-handler

// region http-plan

// planError 是客户端的错，内容直接告诉对方。
type planError string

func (e planError) Error() string { return string(e) }

func readPlan(w http.ResponseWriter, req *http.Request) (Plan, error) {
	var plan Plan
	decoder := json.NewDecoder(http.MaxBytesReader(w, req.Body, maxBody))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&plan); err != nil {
		return Plan{}, err
	}
	// 再读一次应当正好读到结尾
	if err := decoder.Decode(new(json.RawMessage)); err == nil {
		return Plan{}, planError("请求体里只能有一个 JSON 对象")
	} else if err != io.EOF {
		return Plan{}, err
	}
	plan.Title = strings.TrimSpace(plan.Title)
	if plan.Title == "" {
		return Plan{}, planError("title 不能为空")
	}
	if !ValidScenario(plan.Scenario) {
		return Plan{}, planError(fmt.Sprintf("没有这种任务：%q", plan.Scenario))
	}
	return plan, nil
}

// writePlanError 用自己的话告诉客户端错在哪里。Go 的错误原文只写进日志，规则和 10.6 一样。
func writePlanError(w http.ResponseWriter, err error) {
	message := "请求体不是规定的格式：只能有 title 和 scenario"
	var invalid planError
	var tooLarge *http.MaxBytesError
	var syntax *json.SyntaxError
	var wrongType *json.UnmarshalTypeError
	switch {
	case errors.As(err, &tooLarge):
		message = fmt.Sprintf("请求体不能超过 %d 字节", tooLarge.Limit)
		writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", message)
		return
	case errors.Is(err, os.ErrDeadlineExceeded): // 超过了 ReadTimeout
		writeError(w, http.StatusRequestTimeout, "request_timeout", "请求体发得太慢")
		return
	case errors.As(err, &invalid):
		message = invalid.Error()
	case errors.As(err, &syntax), err == io.EOF, err == io.ErrUnexpectedEOF:
		message = "请求体不是合法的 JSON"
	case errors.As(err, &wrongType) && wrongType.Field != "": // Field 是空的，说明最外层就不是对象
		message = wrongType.Field + " 的类型不对"
	}
	writeError(w, http.StatusBadRequest, "invalid_request", message)
}

// endregion http-plan

// region http-events
const writeTimeout = 10 * time.Second

// streamEvents 用 SSE 推送一个任务的事件，任务结束或客户端离开时返回。
func streamEvents(w http.ResponseWriter, req *http.Request, r *Runner) {
	job, err := r.Get(req.PathValue("id"))
	if err != nil {
		writeRunnerError(w, err)
		return
	}
	after, _ := strconv.Atoi(req.Header.Get("Last-Event-ID")) // 没有或写错时是 0，从头开始
	if job.Status.Finished() && after >= len(job.Events) {
		w.WriteHeader(http.StatusNoContent) // 全都收过了，204 让 EventSource 不再重连
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	stream := http.NewResponseController(w)
	for {
		if err := stream.Flush(); err != nil {
			return
		}
		events, err := r.NextEvents(req.Context(), job.ID, after)
		if err != nil {
			return // io.EOF：任务结束；其他：客户端离开了
		}
		// 客户端一直不收时，不能永远卡在写上。限的是写这一批，等事件的时间不算
		deadline := time.Now().Add(writeTimeout)
		if err := stream.SetWriteDeadline(deadline); err != nil && !errors.Is(err, http.ErrNotSupported) {
			return
		}
		for _, event := range events {
			data, err := json.Marshal(event)
			if err != nil {
				return
			}
			if _, err := fmt.Fprintf(w, "id: %d\ndata: %s\n\n", event.Seq, data); err != nil {
				return
			}
			after = event.Seq
		}
	}
}

// endregion http-events
