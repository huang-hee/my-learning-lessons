package main

import (
	"context"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

var schedulerTestOwner = scope{TenantID: "tenant-1", SubjectID: "subject-1", WorkspaceID: "workspace-1"}

func TestRunWorkersLimitsConcurrentJobs(t *testing.T) {
	s := openSchedulerTestStore(t)
	for _, runID := range []string{"run-1", "run-2", "run-3", "run-4"} {
		createSchedulerTestJob(t, s, runID)
	}

	type start struct {
		runID  string
		active int32
	}
	var active atomic.Int32
	started := make(chan start, 4)
	release := make(chan struct{}, 4)
	launchSchedulerForTest(t, s, func(ctx context.Context, work Work) Outcome {
		count := active.Add(1)
		defer active.Add(-1)
		started <- start{runID: work.RunID, active: count}
		select {
		case <-ctx.Done():
			return interruptedAttempt(ctx.Err())
		case <-release:
			return Outcome{Status: attemptSucceeded, Message: "completed"}
		}
	}, 2)

	seen := make(map[string]bool, 4)
	for i := 0; i < 4; i++ {
		select {
		case got := <-started:
			if got.active > 2 {
				t.Fatalf("want at most two active workers, got %d", got.active)
			}
			if seen[got.runID] {
				t.Fatalf("run %q started twice", got.runID)
			}
			seen[got.runID] = true
		case <-time.After(3 * time.Second):
			t.Fatalf("expected four starts with two concurrent workers, observed %d", i)
		}
		if i > 0 {
			release <- struct{}{}
		}
	}
	release <- struct{}{}
}

func TestRunWorkersKeepsCancelledSlotUntilWorkerReturns(t *testing.T) {
	s := openSchedulerTestStore(t)
	createSchedulerTestJob(t, s, "run-cancel")
	started := make(chan string, 2)
	observedCancel := make(chan error, 1)
	returnFirst := make(chan struct{}, 1)
	abort := make(chan struct{})
	defer close(abort)
	launchSchedulerForTest(t, s, func(ctx context.Context, work Work) Outcome {
		started <- work.RunID
		if work.RunID == "run-cancel" {
			<-ctx.Done()
			observedCancel <- ctx.Err()
			select {
			case <-returnFirst:
			case <-abort:
			}
		}
		return Outcome{Status: attemptSucceeded, Message: "completed"}
	}, 1)

	if got := nextSchedulerTestStart(t, started); got != "run-cancel" {
		t.Fatalf("want run-cancel first, got %q", got)
	}
	createSchedulerTestJob(t, s, "run-next")
	cancelled, err := s.cancel(schedulerTestOwner, "run-cancel", false)
	if err != nil || cancelled.Status != statusCancelled {
		t.Fatalf("cancel running job: got status %q, error %v", cancelled.Status, err)
	}
	select {
	case err := <-observedCancel:
		if err != context.Canceled {
			t.Fatalf("want worker cancellation, got %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("worker context did not observe cancellation")
	}
	select {
	case got := <-started:
		t.Fatalf("run %q started while the only worker slot was occupied", got)
	case <-time.After(2 * schedulerInterval):
	}

	returnFirst <- struct{}{}
	if got := nextSchedulerTestStart(t, started); got != "run-next" {
		t.Fatalf("want run-next after the slot was released, got %q", got)
	}
	completed, err := s.get(schedulerTestOwner, "run-cancel")
	if err != nil {
		t.Fatal(err)
	}
	if completed.Status != statusCancelled || completed.TicketID != nil || len(completed.Events) != len(cancelled.Events) {
		t.Fatalf("late worker changed the cancelled job: status %q, ticket %v, %d events (was %d)",
			completed.Status, completed.TicketID, len(completed.Events), len(cancelled.Events))
	}
}

func openSchedulerTestStore(t *testing.T) *store {
	t.Helper()
	s, err := openStore(filepath.Join(t.TempDir(), "tasks.json"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.close(); err != nil {
			t.Error(err)
		}
	})
	return s
}

func createSchedulerTestJob(t *testing.T, s *store, runID string) {
	t.Helper()
	_, created, err := s.create(schedulerTestOwner, runID, plan{
		TraceID: "0123456789abcdef0123456789abcdef", Title: "Test ticket",
		Description: "Test ticket description", Scenario: scenarioSlow,
	})
	if err != nil || !created {
		t.Fatalf("create run %q: created %t, error %v", runID, created, err)
	}
}

func launchSchedulerForTest(t *testing.T, s *store, worker Worker, limit int) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		runWorkers(ctx, s, worker, limit)
	}()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Error("scheduler did not stop after cancellation")
		}
	})
}

func nextSchedulerTestStart(t *testing.T, started <-chan string) string {
	t.Helper()
	select {
	case runID := <-started:
		return runID
	case <-time.After(3 * time.Second):
		t.Fatal("no worker started")
		return ""
	}
}

// runUntilInterrupted 打开任务库，等 worker 领到任务后正常停机，再关闭任务库。
func runUntilInterrupted(t *testing.T, path string) {
	t.Helper()
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	started, done := make(chan string, 1), make(chan struct{})
	go func() {
		defer close(done)
		runWorkers(ctx, s, func(ctx context.Context, work Work) Outcome {
			started <- work.RunID
			<-ctx.Done()
			return interruptedAttempt(ctx.Err())
		}, 1)
	}()
	nextSchedulerTestStart(t, started)
	stop()
	<-done
	if err := s.close(); err != nil {
		t.Fatal(err)
	}
}

func TestGracefulRestartsDoNotCountAsFailures(t *testing.T) {
	path := filepath.Join(t.TempDir(), "tasks.json")
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	createSchedulerTestJob(t, s, "run-1")
	if err := s.close(); err != nil {
		t.Fatal(err)
	}
	const restarts = maxAttempts + 1
	for i := 0; i < restarts; i++ {
		runUntilInterrupted(t, path)
	}

	s, err = openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.close() })
	waiting, _ := s.get(schedulerTestOwner, "run-1")
	if waiting.Status != statusQueued || len(waiting.Executions[0].Attempts) != restarts {
		t.Fatalf("正常重启后任务应回到队列并保留尝试记录，实际 %+v", waiting)
	}
	now := time.Now().UTC().Add(time.Second)
	s.now = func() time.Time { return now }
	for i := 1; i <= maxAttempts; i++ {
		c := mustClaim(t, s)
		if c.work.Attempt != restarts+i {
			t.Fatalf("尝试编号应继续递增到 %d，实际 %d", restarts+i, c.work.Attempt)
		}
		if err := s.finish(c, Outcome{Status: attemptFailed, Message: "下游暂不可用"}); err != nil {
			t.Fatal(err)
		}
		want := statusRetryWait
		if i == maxAttempts {
			want = statusDeadLetter
		}
		if got, _ := s.get(schedulerTestOwner, "run-1"); got.Status != want {
			t.Fatalf("第 %d 次失败后应为 %s，实际 %s", i, want, got.Status)
		}
		now = now.Add(RetryBackoff(i))
	}
}

func TestPanickingWorkerOnlyFailsItsOwnAttempt(t *testing.T) {
	s := openSchedulerTestStore(t)
	createSchedulerTestJob(t, s, "run-panic")
	createSchedulerTestJob(t, s, "run-healthy")
	panicked := make(chan struct{})
	launchSchedulerForTest(t, s, func(_ context.Context, work Work) Outcome {
		if work.RunID == "run-panic" {
			if work.Attempt == 1 {
				defer close(panicked)
			}
			panic("测试用的异常")
		}
		<-panicked
		return success
	}, 2)

	deadline := time.Now().Add(5 * time.Second)
	for {
		healthy, _ := s.get(schedulerTestOwner, "run-healthy")
		broken, _ := s.get(schedulerTestOwner, "run-panic")
		if healthy.Status == statusSucceeded && broken.Status == statusDeadLetter {
			for _, attempt := range broken.Executions[0].Attempts {
				if attempt.Status != attemptFailed {
					t.Fatalf("异常应记为这次尝试失败，实际 %+v", attempt)
				}
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("异常任务应进入死信，另一个任务应成功，实际 %s 和 %s", broken.Status, healthy.Status)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
