package runner

import (
	"context"
	"errors"
)

var errTODO = errors.New("还没有实现")

// region runner

// Runner 接收任务，最多同时执行 Workers 个。方法可以被多个 goroutine 同时调用。
type Runner struct {
	// 第 1 步：需要哪些字段，由你决定
}

// New 检查配置并创建执行器。Workers、QueueLimit、MaxAttempts、AttemptTimeout 不是正数，
// 或 worker 为 nil 时，返回能用 errors.Is 认出 ErrConfig 的错误。
// Backoff 是 nil 时用 RetryBackoff，日志交给 newEventLog(config.Logger)。
func New(config Config, worker Worker) (*Runner, error) {
	return nil, errTODO
}

// endregion runner

// region submit

// Submit 收下一个任务，马上返回，不等它执行。
// 未完成的任务达到 QueueLimit 时返回 ErrQueueFull，Shutdown 之后返回 ErrClosed。
func (r *Runner) Submit(plan Plan) (Job, error) {
	return Job{}, errTODO
}

// Get 返回任务现在的快照，没有这个任务时返回 ErrNotFound。
func (r *Runner) Get(id string) (Job, error) {
	return Job{}, errTODO
}

// endregion submit

// region cancel

// Cancel 取消一个没有结束的任务。它返回之后，这个任务不会再启动新的尝试。
// 没有这个任务时返回 ErrNotFound；已经成功或进入死信时返回 ErrFinished；重复取消不算错误。
func (r *Runner) Cancel(id string) (Job, error) {
	return Job{}, errTODO
}

// endregion cancel

// region shutdown

// Shutdown 停止接收，放弃还没开始的任务，等执行中的做完，再等日志写完（日志最多等 1 秒）。
// ctx 先结束时，取消执行中的任务，等它们返回，再返回 ctx 的错误。
func (r *Runner) Shutdown(ctx context.Context) error {
	return errTODO
}

// endregion shutdown

// region events

// NextEvents 返回序号大于 after 的事件。还没有就一直等，直到有新事件或 ctx 结束。
// 任务已经结束、也没有更多事件时，返回 io.EOF。
func (r *Runner) NextEvents(ctx context.Context, id string, after int) ([]Event, error) {
	return nil, errTODO
}

// endregion events
