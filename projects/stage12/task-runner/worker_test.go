package main

import (
	"context"
	"testing"
	"time"
)

func TestDemoWorkerScenarios(t *testing.T) {
	cases := []struct {
		name string
		work Work
		want AttemptStatus
	}{
		{"normal", Work{Scenario: scenarioNormal, Execution: 1, Attempt: 1}, attemptSucceeded},
		{"first deadline", Work{Scenario: scenarioTimeoutOnce, Execution: 1, Attempt: 1}, attemptTimedOut},
		{"automatic retry", Work{Scenario: scenarioTimeoutOnce, Execution: 1, Attempt: 2}, attemptSucceeded},
		{"persistent failure", Work{Scenario: scenarioAlwaysFail, Execution: 1, Attempt: 3}, attemptFailed},
		{"manual recovery", Work{Scenario: scenarioAlwaysFail, Execution: 2, Attempt: 1}, attemptSucceeded},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			outcome := executeAttempt(context.Background(), DemoWorker, test.work)
			if outcome.Status != test.want || outcome.Message == "" {
				t.Fatalf("want %s with a message, got %+v", test.want, outcome)
			}
		})
	}
}

func TestDemoWorkerStopsWhenCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started := make(chan struct{})
	result := make(chan Outcome, 1)
	go func() {
		result <- executeAttempt(ctx, func(attemptCtx context.Context, work Work) Outcome {
			close(started)
			return DemoWorker(attemptCtx, work)
		}, Work{Scenario: scenarioSlow, Execution: 1, Attempt: 1})
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("slow attempt did not start")
	}
	cancel()

	select {
	case outcome := <-result:
		if outcome.Status != attemptCancelled {
			t.Fatalf("want cancelled, got %+v", outcome)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("slow attempt did not return after cancellation")
	}
}

func TestExecuteAttemptRejectsSuccessAfterDeadline(t *testing.T) {
	t.Parallel()
	work := Work{Scenario: scenarioTimeoutOnce, Execution: 1, Attempt: 1}
	outcome := executeAttempt(context.Background(), func(ctx context.Context, _ Work) Outcome {
		if _, ok := ctx.Deadline(); !ok {
			t.Fatal("worker did not receive a deadline")
		}
		<-ctx.Done()
		if ctx.Err() != context.DeadlineExceeded {
			t.Fatalf("want deadline exceeded, got %v", ctx.Err())
		}
		return Outcome{Status: attemptSucceeded, Message: "late success"}
	}, work)
	if outcome.Status != attemptTimedOut {
		t.Fatalf("want timed out, got %+v", outcome)
	}
}

func TestExecuteAttemptSkipsCancelledParent(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	outcome := executeAttempt(ctx, func(context.Context, Work) Outcome {
		t.Fatal("worker started after cancellation")
		return Outcome{}
	}, Work{Scenario: scenarioNormal, Execution: 1, Attempt: 1})
	if outcome.Status != attemptCancelled {
		t.Fatalf("want cancelled, got %+v", outcome)
	}
}

func TestWorkerRetryBackoff(t *testing.T) {
	first, second := RetryBackoff(1), RetryBackoff(2)
	if first <= 0 || second != 2*first {
		t.Fatalf("want positive backoff that doubles for the second retry, got %v then %v", first, second)
	}
}
