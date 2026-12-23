package runner

import (
	"context"
	"log/slog"
	"sync"
	"time"
)

// maxPendingLogs 是最多攒几行还没写出去的日志。
const maxPendingLogs = 1024

// region log

// eventLog 在自己的 goroutine 里写日志。写日志可能很慢，甚至卡住，不能让拿着锁的人等它。
// 攒满之后，新的日志直接丢掉，能写了再补一行说明丢了几行。
type eventLog struct {
	logger *slog.Logger

	mu      sync.Mutex
	pending []slog.Record
	dropped int
	done    chan struct{} // 正在写的那一轮结束时关闭，nil 表示没有在写
}

// newEventLog 的 logger 可以是 nil，表示不记日志。
func newEventLog(logger *slog.Logger) *eventLog { return &eventLog{logger: logger} }

// add 只把日志放进队列，马上返回。
func (l *eventLog) add(at time.Time, level slog.Level, message string, attrs ...slog.Attr) {
	if l == nil || l.logger == nil || !l.logger.Enabled(context.Background(), level) {
		return
	}
	line := slog.NewRecord(at, level, message, 0)
	line.AddAttrs(attrs...)
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.pending) >= maxPendingLogs {
		l.dropped++
		return
	}
	l.pending = append(l.pending, line)
	if l.done == nil {
		l.done = make(chan struct{})
		go l.write(l.done)
	}
}

// endregion log

// region write

// write 一批一批地写，写完就退出，不会一直留着一个 goroutine。
func (l *eventLog) write(done chan struct{}) {
	defer close(done)
	for {
		l.mu.Lock()
		lines, dropped := l.pending, l.dropped
		l.pending, l.dropped = nil, 0
		if len(lines) == 0 && dropped == 0 {
			l.done = nil
			l.mu.Unlock()
			return
		}
		l.mu.Unlock()

		for _, line := range lines {
			// 日志写不出去时没有别的地方可以报告，只能放弃这一行
			_ = l.logger.Handler().Handle(context.Background(), line)
		}
		if dropped > 0 {
			l.logger.Warn("日志写得太慢，丢了一部分", "dropped", dropped)
		}
	}
}

// flush 等攒着的日志写完，最多等 limit。
func (l *eventLog) flush(limit time.Duration) {
	if l == nil {
		return
	}
	l.mu.Lock()
	done := l.done
	l.mu.Unlock()
	if done == nil {
		return
	}
	select {
	case <-done:
	case <-time.After(limit):
	}
}

// endregion write
