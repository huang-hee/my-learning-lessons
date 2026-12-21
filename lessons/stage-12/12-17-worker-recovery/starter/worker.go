package worker

import (
	"context"
	"log/slog"
	"time"
)

const (
	Succeeded  = "succeeded"
	Failed     = "failed"
	TimedOut   = "timed_out"
	Cancelled  = "cancelled"
	DeadLetter = "dead_letter"
)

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
	for i, execution := range executions {
		results[i] = r.runExecution(ctx, slots, execution, work)
	}
	return results
}

// #endregion run

// #region execution
func (r Runner) runExecution(ctx context.Context, slots chan struct{}, execution Execution, work Work) Result {
	result := Result{Execution: execution, Status: Cancelled}
	attempt := r.runAttempt(ctx, slots, execution, 1, work)
	if attempt.Number != 0 {
		result.Attempts = append(result.Attempts, attempt)
		result.Status = attempt.Status
	}
	return result
}

// #endregion execution

// #region attempt
func (r Runner) runAttempt(ctx context.Context, slots chan struct{}, execution Execution, number int, work Work) Attempt {
	attempt := Attempt{Number: number, Err: work(ctx, execution, number)}
	if attempt.Err != nil {
		attempt.Status = Failed
	} else {
		attempt.Status = Succeeded
	}
	return attempt
}

// #endregion attempt

// #region manual
func RetryDeadLetter(previous Result, executionID string) (Execution, bool) {
	return Execution{}, false
}

// #endregion manual
