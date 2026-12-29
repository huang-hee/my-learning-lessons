package worker

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"sync"
	"time"
)

const (
	Succeeded  = "succeeded"
	Failed     = "failed"
	TimedOut   = "timed_out"
	Cancelled  = "cancelled"
	DeadLetter = "dead_letter"
)

// ErrPermanent 表示再试多少次都一样，比如参数错误、没有权限。
// 回调用 fmt.Errorf("缺少说明：%w", ErrPermanent) 标出这类失败。
var ErrPermanent = errors.New("重试也不会成功")

type Execution struct {
	RunID       string
	JobID       string
	ExecutionID string
	TraceID     string
}

type Attempt struct {
	Number int
	Status string
	Err    error
}

type Result struct {
	Execution Execution
	Status    string
	Attempts  []Attempt
}

type Work func(context.Context, Execution, int) error
type Wait func(context.Context, time.Duration) error

type Runner struct {
	Limit          int
	AttemptTimeout time.Duration
	MaxAttempts    int
	BaseDelay      time.Duration
	MaxDelay       time.Duration
	Wait           Wait
	Logger         *slog.Logger
}

// #region run
func (r Runner) Run(ctx context.Context, executions []Execution, work Work) []Result {
	results := make([]Result, len(executions))
	slots := make(chan struct{}, r.Limit)
	var group sync.WaitGroup
	for i, execution := range executions {
		group.Add(1)
		go func(i int, execution Execution) {
			defer group.Done()
			results[i] = r.runExecution(ctx, slots, execution, work)
		}(i, execution)
	}
	group.Wait()
	return results
}

// #endregion run

// #region execution
func (r Runner) runExecution(ctx context.Context, slots chan struct{}, execution Execution, work Work) Result {
	result := Result{Execution: execution, Status: Cancelled}
	wait := r.Wait
	if wait == nil {
		wait = waitForRetry
	}
	delay := min(r.BaseDelay, r.MaxDelay)

	for number := 1; number <= r.MaxAttempts; number++ {
		attempt := r.runAttempt(ctx, slots, execution, number, work)
		if attempt.Number == 0 {
			return result
		}
		result.Attempts = append(result.Attempts, attempt)
		switch attempt.Status {
		case Succeeded, Cancelled:
			result.Status = attempt.Status
			return result
		}
		if number == r.MaxAttempts || errors.Is(attempt.Err, ErrPermanent) {
			r.log(execution, number, DeadLetter, attempt.Err)
			result.Status = DeadLetter
			return result
		}
		r.log(execution, number, "retry_wait", attempt.Err)
		if wait(ctx, delay) != nil {
			return result
		}
		delay = nextDelay(delay, r.MaxDelay)
	}
	return result
}

// #endregion execution

// #region attempt
func (r Runner) runAttempt(ctx context.Context, slots chan struct{}, execution Execution, number int, work Work) Attempt {
	select {
	case slots <- struct{}{}:
	case <-ctx.Done():
		return Attempt{}
	}
	defer func() { <-slots }()
	if ctx.Err() != nil {
		return Attempt{}
	}

	attemptCtx, cancel := context.WithTimeout(ctx, r.AttemptTimeout)
	defer cancel()

	r.log(execution, number, "running", nil)
	err := callWork(attemptCtx, execution, number, work)
	attempt := attemptResult(ctx, attemptCtx, number, err)
	r.log(execution, number, attempt.Status, attempt.Err)
	return attempt
}

// #endregion attempt

// #region attempt-result
func attemptResult(ctx, attemptCtx context.Context, number int, err error) Attempt {
	switch {
	case ctx.Err() != nil:
		return Attempt{Number: number, Status: Cancelled, Err: ctx.Err()}
	case attemptCtx.Err() == context.DeadlineExceeded:
		return Attempt{Number: number, Status: TimedOut, Err: attemptCtx.Err()}
	case err != nil:
		return Attempt{Number: number, Status: Failed, Err: err}
	default:
		return Attempt{Number: number, Status: Succeeded}
	}
}

// #endregion attempt-result

// #region call
// callWork 接住回调的 panic，当作这一次尝试失败。调用栈留在错误里，写进日志后能找到出错的那一行。
func callWork(ctx context.Context, execution Execution, number int, work Work) (err error) {
	defer func() {
		if caught := recover(); caught != nil {
			err = fmt.Errorf("回调 panic：%v\n%s", caught, debug.Stack())
		}
	}()
	return work(ctx, execution, number)
}

// #endregion call

// #region delay
func nextDelay(delay, maxDelay time.Duration) time.Duration {
	if delay > maxDelay/2 {
		return maxDelay
	}
	return delay * 2
}

func waitForRetry(ctx context.Context, delay time.Duration) error {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return ctx.Err()
	}
}

// #endregion delay

// #region manual
func RetryDeadLetter(previous Result, executionID string) (Execution, bool) {
	if previous.Status != DeadLetter || executionID == "" || executionID == previous.Execution.ExecutionID {
		return Execution{}, false
	}
	execution := previous.Execution
	execution.ExecutionID = executionID
	return execution, true
}

// #endregion manual

// #region logs
func (r Runner) log(execution Execution, number int, status string, err error) {
	if r.Logger == nil {
		return
	}
	attrs := []any{
		"runId", execution.RunID,
		"jobId", execution.JobID,
		"executionId", execution.ExecutionID,
		"traceId", execution.TraceID,
		"attempt", number,
		"status", status,
	}
	if err != nil {
		attrs = append(attrs, "reason", err.Error())
	}
	r.Logger.Info("worker", attrs...)
}

// #endregion logs
