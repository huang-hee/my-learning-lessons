package runner

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestRunAllTasks(t *testing.T) {
	var mu sync.Mutex
	count := 0
	r := Runner{Limit: 2}
	errs := r.Run(context.Background(), []Task{
		func(context.Context) error { mu.Lock(); count++; mu.Unlock(); return nil },
		func(context.Context) error { mu.Lock(); count++; mu.Unlock(); return nil },
		func(context.Context) error { mu.Lock(); count++; mu.Unlock(); return nil },
	})
	if len(errs) != 3 || count != 3 {
		t.Fatalf("期望三个任务全部执行，实际 count=%d errors=%d", count, len(errs))
	}
	for _, err := range errs {
		if err != nil {
			t.Fatalf("期望任务成功，实际 %v", err)
		}
	}
}

func TestFailureIsReported(t *testing.T) {
	want := errors.New("database unavailable")
	errs := (Runner{Limit: 1}).Run(context.Background(), []Task{func(context.Context) error { return want }})
	if len(errs) != 1 || !errors.Is(errs[0], want) {
		t.Fatalf("期望保留任务错误，实际 %v", errs)
	}
}

func TestConcurrencyLimit(t *testing.T) {
	var mu sync.Mutex
	active, maximum := 0, 0
	tasks := make([]Task, 4)
	for i := range tasks {
		tasks[i] = func(context.Context) error {
			mu.Lock()
			active++
			if active > maximum {
				maximum = active
			}
			mu.Unlock()
			time.Sleep(20 * time.Millisecond)
			mu.Lock()
			active--
			mu.Unlock()
			return nil
		}
	}
	errs := (Runner{Limit: 2}).Run(context.Background(), tasks)
	if maximum != 2 {
		t.Fatalf("期望并发上限为 2，实际最高并发 %d", maximum)
	}
	for _, err := range errs {
		if err != nil {
			t.Fatalf("期望任务成功，实际 %v", err)
		}
	}
}

func TestTimeoutCancelsTask(t *testing.T) {
	done := make(chan []error, 1)
	go func() {
		done <- (Runner{Limit: 1, Timeout: 10 * time.Millisecond}).Run(context.Background(), []Task{func(ctx context.Context) error { <-ctx.Done(); return ctx.Err() }})
	}()
	select {
	case errs := <-done:
		if len(errs) != 1 || !errors.Is(errs[0], context.DeadlineExceeded) {
			t.Fatalf("期望超时错误，实际 %v", errs)
		}
	case <-time.After(100 * time.Millisecond):
		t.Fatal("任务超时后没有被取消")
	}
}

func TestContextCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	errs := (Runner{Limit: 1}).Run(ctx, []Task{func(ctx context.Context) error { return ctx.Err() }})
	if len(errs) != 1 || !errors.Is(errs[0], context.Canceled) {
		t.Fatalf("期望传播取消，实际 %v", errs)
	}
}

func TestLogsTaskOutcome(t *testing.T) {
	var mu sync.Mutex
	var logs []string
	r := Runner{Limit: 1, Logf: func(line string) { mu.Lock(); logs = append(logs, line); mu.Unlock() }}
	errs := r.Run(context.Background(), []Task{func(context.Context) error { return nil }})
	if len(errs) != 1 || errs[0] != nil {
		t.Fatalf("期望任务成功，实际 %v", errs)
	}
	joined := strings.Join(logs, "\n")
	if !strings.Contains(joined, "started") || !strings.Contains(joined, "completed") {
		t.Fatalf("期望记录开始和完成日志，实际 %q", joined)
	}
}
