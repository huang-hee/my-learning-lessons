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

type turn struct {
	execution Execution
	number    int
	reply     chan Attempt
}

// Run 只启动 Limit 个 worker，每项执行把「轮到第几次」交给它们。名额就是 worker 的数量。
func (r Runner) Run(ctx context.Context, executions []Execution, work Work) []Result {
	turns := make(chan turn)
	var workers sync.WaitGroup
	for range r.Limit {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for next := range turns {
				next.reply <- r.attempt(ctx, next, work)
			}
		}()
	}
	results := make([]Result, len(executions))
	var group sync.WaitGroup
	group.Add(len(executions))
	for i := range executions {
		go func() {
			defer group.Done()
			results[i] = r.follow(ctx, turns, Result{Execution: executions[i], Status: Cancelled})
		}()
	}
	group.Wait()
	close(turns)
	workers.Wait()
	return results
}

// follow 做完一次尝试后决定下一步，还要再试时调用自己。
func (r Runner) follow(ctx context.Context, turns chan<- turn, result Result) Result {
	next := turn{result.Execution, len(result.Attempts) + 1, make(chan Attempt, 1)}
	select {
	case turns <- next:
	case <-ctx.Done():
		return result
	}
	attempt := <-next.reply
	if attempt.Status == "" {
		return result
	}
	result.Attempts = append(result.Attempts, attempt)
	if attempt.Status == Succeeded || attempt.Status == Cancelled {
		result.Status = attempt.Status
		return result
	}
	if len(result.Attempts) >= r.MaxAttempts || errors.Is(attempt.Err, ErrPermanent) {
		r.log(result.Execution, attempt.Number, DeadLetter, attempt.Err)
		result.Status = DeadLetter
		return result
	}
	r.log(result.Execution, attempt.Number, "retry_wait", attempt.Err)
	if r.pause(ctx, attempt.Number) != nil {
		return result
	}
	return r.follow(ctx, turns, result)
}

func (r Runner) attempt(parent context.Context, t turn, work Work) (result Attempt) {
	if parent.Err() != nil {
		return Attempt{}
	}
	ctx, cancel := context.WithDeadline(parent, time.Now().Add(r.AttemptTimeout))
	defer cancel()
	r.log(t.execution, t.number, "running", nil)
	result.Number = t.number
	defer func() {
		if caught := recover(); caught != nil {
			result.Status, result.Err = Failed, fmt.Errorf("panic: %v\n%s", caught, debug.Stack())
		}
		r.log(t.execution, t.number, result.Status, result.Err)
	}()
	err := work(ctx, t.execution, t.number)
	result.Status, result.Err = Succeeded, err
	if err != nil {
		result.Status = Failed
	}
	if ctx.Err() != nil {
		result.Status, result.Err = TimedOut, context.Cause(ctx)
		if parent.Err() != nil {
			result.Status, result.Err = Cancelled, parent.Err()
		}
	}
	return result
}

func (r Runner) pause(ctx context.Context, failures int) error {
	delay := r.BaseDelay
	for range failures - 1 {
		if delay >= r.MaxDelay-delay {
			delay = r.MaxDelay
			break
		}
		delay += delay
	}
	delay = min(delay, r.MaxDelay)
	if r.Wait != nil {
		return r.Wait(ctx, delay)
	}
	waiting, cancel := context.WithTimeout(ctx, delay)
	defer cancel()
	<-waiting.Done()
	return ctx.Err()
}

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
