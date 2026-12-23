package runner

import (
	"context"
	"errors"
	"fmt"
	"runtime/debug"
	"time"
	"unicode/utf8"
)

// region attempt

// executeAttempt 让 worker 做一次尝试，最多做 timeout 这么久。
// worker 返回之后才返回：Go 不能从外面停掉一个 goroutine，它没返回，名额就还占着。
func executeAttempt(parent context.Context, timeout time.Duration, worker Worker, work Work) (outcome Outcome) {
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	defer func() {
		if problem := recover(); problem != nil {
			outcome = Outcome{
				Status:  AttemptFailed,
				Message: fmt.Sprintf("任务执行时出错（查日志用 %s）", work.JobID),
				Cause:   fmt.Errorf("panic：%s\n%s", clip(fmt.Sprint(problem)), debug.Stack()),
			}
		}
		outcome.Message = clip(outcome.Message)
	}()

	if err := ctx.Err(); err != nil {
		return interruptedAttempt(err) // 还没开始就被取消了
	}
	outcome = worker(ctx, work)
	if err := ctx.Err(); err != nil {
		return interruptedAttempt(err)
	}
	return outcome
}

// clip 最多留 MaxMessage 字节。每个事件都带着消息，不限制的话，几个话多的任务就能占满内存。
func clip(text string) string {
	if len(text) <= MaxMessage {
		return text
	}
	end := MaxMessage
	for end > 0 && !utf8.RuneStart(text[end]) {
		end-- // 落在一个汉字中间，往前退到它的开头
	}
	return text[:end]
}

// interruptedAttempt 区分是自己到时间了，还是外面取消的。
func interruptedAttempt(err error) Outcome {
	if errors.Is(err, context.DeadlineExceeded) {
		return Outcome{Status: AttemptTimedOut, Message: "本次尝试超时"}
	}
	return Outcome{Status: AttemptCancelled, Message: "本次尝试已取消"}
}

// endregion attempt

// region backoff
const (
	firstBackoff = 500 * time.Millisecond
	maxBackoff   = 8 * time.Second
)

// RetryBackoff 返回第 attempt 次失败后等多久：0.5 秒起，每次翻倍，最多 8 秒。
func RetryBackoff(attempt int) time.Duration {
	wait := firstBackoff
	for i := 1; i < attempt && wait < maxBackoff; i++ {
		wait *= 2
	}
	return min(wait, maxBackoff)
}

// endregion backoff
