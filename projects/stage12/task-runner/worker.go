package main

import (
	"context"
	"log"
	"runtime/debug"
	"time"
)

// Worker runs one attempt. Only the runner may commit the outcome and create a ticket.
type Worker func(context.Context, Work) Outcome

func executeAttempt(parent context.Context, worker Worker, work Work) Outcome {
	ctx, cancel := context.WithTimeout(parent, AttemptTimeout(work))
	defer cancel()
	if err := ctx.Err(); err != nil {
		return interruptedAttempt(err)
	}

	// Keep the slot occupied until the worker returns, even if the context ends first.
	outcome := runWorker(ctx, worker, work)
	if err := ctx.Err(); err != nil {
		return interruptedAttempt(err)
	}
	return outcome
}

// runWorker 把 worker 的 panic 记为这次尝试失败，不影响接口和其他任务。
// worker 自己另开的 goroutine 发生 panic 时，这里恢复不了。
func runWorker(ctx context.Context, worker Worker, work Work) (outcome Outcome) {
	defer func() {
		if caught := recover(); caught != nil {
			log.Printf("执行函数异常 runId=%s jobId=%s executionId=%s attempt=%d: %v\n%s",
				work.RunID, work.JobID, work.ExecutionID, work.Attempt, caught, debug.Stack())
			outcome = Outcome{Status: attemptFailed, Message: "执行函数异常，本次尝试失败"}
		}
	}()
	return worker(ctx, work)
}

func AttemptTimeout(work Work) time.Duration {
	switch {
	case work.Scenario == scenarioSlow:
		return 15 * time.Second
	case work.Scenario == scenarioTimeoutOnce && work.Execution == 1 && work.Attempt == 1:
		return 750 * time.Millisecond
	default:
		return 3 * time.Second
	}
}

func RetryBackoff(attempt int) time.Duration {
	if attempt == 1 {
		return 500 * time.Millisecond
	}
	return time.Second
}

func DemoWorker(ctx context.Context, work Work) Outcome {
	duration := 1500 * time.Millisecond
	if work.Scenario == scenarioSlow {
		duration = 12 * time.Second
	}

	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return interruptedAttempt(ctx.Err())
	case <-timer.C:
		if err := ctx.Err(); err != nil {
			return interruptedAttempt(err)
		}
	}

	if work.Scenario == scenarioAlwaysFail && work.Execution == 1 {
		return Outcome{Status: attemptFailed, Message: "模拟工单服务暂时不可用"}
	}
	return Outcome{Status: attemptSucceeded, Message: "复核工单已创建"}
}

func interruptedAttempt(err error) Outcome {
	if err == context.DeadlineExceeded {
		return Outcome{Status: attemptTimedOut, Message: "本次尝试超时"}
	}
	return Outcome{Status: attemptCancelled, Message: "本次尝试已取消"}
}
