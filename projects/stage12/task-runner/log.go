package main

import (
	"context"
	"io"
	"log/slog"
)

// logTimeLayout 和 JavaScript 的 toISOString 输出相同，两边的日志合起来能直接按文本排序。
const logTimeLayout = "2006-01-02T15:04:05.000Z"

func newLogger(w io.Writer) *slog.Logger {
	return slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) == 0 && a.Key == slog.TimeKey {
				a.Value = slog.StringValue(a.Value.Time().UTC().Format(logTimeLayout))
			}
			return a
		},
	}))
}

type logLine struct {
	level slog.Level
	text  string
	attrs []any
}

// logEvents 记下快照已经写成功的状态变化，调用方持有 s.mu。日志由 unlock 写出。
func (s *store) logEvents(events []event) {
	for _, e := range events {
		level := slog.LevelInfo
		switch e.Status {
		case statusRetryWait:
			level = slog.LevelWarn
		case statusDeadLetter:
			level = slog.LevelError
		}
		attrs := []any{
			"runId", e.RunID, "jobId", e.JobID, "executionId", e.ExecutionID, "traceId", e.TraceID,
			"seq", e.Seq, "status", string(e.Status),
		}
		if e.Attempt != nil {
			attrs = append(attrs, "attempt", *e.Attempt)
		}
		s.pending = append(s.pending, logLine{level, e.Message, attrs})
	}
}

// unlock 先放开锁再写日志。收日志的一方卡住时，查询和取消不会跟着等这把锁。
func (s *store) unlock() {
	lines := s.pending
	s.pending = nil
	s.mu.Unlock()
	for _, line := range lines {
		slog.Log(context.Background(), line.level, line.text, line.attrs...)
	}
}

func (w Work) logAttrs() []any {
	return []any{
		"runId", w.RunID, "jobId", w.JobID, "executionId", w.ExecutionID, "traceId", w.TraceID,
		"attempt", w.Attempt,
	}
}
