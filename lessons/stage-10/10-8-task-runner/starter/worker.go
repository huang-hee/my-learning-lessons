package runner

import (
	"context"
	"time"
)

// region attempt

// executeAttempt 让 worker 做一次尝试，最多做 timeout 这么久。
//
//   - 超过 timeout 或 parent 被取消时，worker 收到的 ctx 要结束。
//   - ctx 已经结束的，不管 worker 返回什么，都按 AttemptTimedOut 或 AttemptCancelled 算。
//   - worker panic 时，返回 AttemptFailed。Message 是固定的说明，panic 的原文和调用栈放进 Cause。
//   - Message 最多留 MaxMessage 字节，不切坏汉字。
//   - 等 worker 返回之后才返回。
//
// 起始代码直接调用 worker，第 2 步来改。
func executeAttempt(parent context.Context, timeout time.Duration, worker Worker, work Work) Outcome {
	return worker(parent, work)
}

// endregion attempt

// region backoff

// RetryBackoff 返回第 attempt 次失败后等多久：0.5 秒起，每次翻倍，最多 8 秒。
func RetryBackoff(attempt int) time.Duration {
	return 0 // 第 3 步来写
}

// endregion backoff
